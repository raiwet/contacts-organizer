// ═════════════════════════════════════════════
// Reading and writing vCards (.vcf), the file every phone and address book uses. Nothing here touches the page.
//
// Reads versions 2.1, 3.0 and 4.0, from iPhones, iCloud, Google and Android. Writes 3.0, which they
// all read. Anything in a card this doesn't have a box for is kept as it was, in `extras`, and written
// back out, so nothing is lost by coming through here. The exception is pictures, which are counted.
// ═════════════════════════════════════════════
const VCard = (function () {
	const HANDLED = new Set(['BEGIN', 'END', 'VERSION', 'PRODID', 'REV', 'UID', 'N', 'FN', 'ORG', 'TITLE', 'TEL', 'EMAIL', 'ADR', 'URL', 'BDAY', 'NOTE', 'CATEGORIES', 'KIND', 'X-ADDRESSBOOKSERVER-KIND', 'X-ADDRESSBOOKSERVER-MEMBER', 'MEMBER', 'X-RAIWET-GROUPS', 'X-ABSHOWAS']);
	const PICTURES = new Set(['PHOTO', 'LOGO', 'SOUND', 'KEY']);
	const LONGEST_EXTRA = 2000;  // longer than this is a file tucked into the card, not a detail

	// ── Reading ──────────────────────────────────

	// Long lines are folded: a line starting with a space carries on from the one before. The old
	// version's "quoted-printable" lines end in = instead.
	function linesOf(text) {
		const lines = [];
		for (const line of text.replace(/^\ufeff/, '').split(/\r\n|\n|\r/)) {
			const before = lines.length - 1;
			if (before >= 0 && /^[ \t]/.test(line)) lines[before] += line.slice(1);
			else if (before >= 0 && /;(ENCODING=)?QUOTED-PRINTABLE[;:]/i.test(lines[before]) && lines[before].endsWith('=')) lines[before] = lines[before].slice(0, -1) + line;
			else lines.push(line);
		}
		return lines.filter(Boolean);
	}

	// Split at a mark, but not where it's escaped (\;)
	function split(text, mark) {
		const parts = [''];
		for (let i = 0; i < text.length; i++) {
			if (text[i] === '\\' && i + 1 < text.length) parts[parts.length - 1] += text[i] + text[++i];
			else if (text[i] === mark) parts.push('');
			else parts[parts.length - 1] += text[i];
		}
		return parts;
	}
	const unescape = text => text.replace(/\\([\s\S])/g, (all, character) => /n/i.test(character) ? '\n' : character).trim();

	function quotedPrintable(text, charset) {
		const bytes = [];
		for (let i = 0; i < text.length; i++) {
			if (text[i] === '=' && /^[0-9A-F]{2}$/i.test(text.slice(i + 1, i + 3))) { bytes.push(parseInt(text.slice(i + 1, i + 3), 16)); i += 2; } else bytes.push(...new TextEncoder().encode(text[i]));
		}
		try { return new TextDecoder(charset || 'utf-8').decode(new Uint8Array(bytes)); } catch (e) { return new TextDecoder().decode(new Uint8Array(bytes)); }
	}

	// item1.TEL;TYPE=CELL,VOICE;PREF=1:+1 306 555 0100
	function property(line) {
		const found = line.match(/^(?:([\w-]+)\.)?([\w-]+)((?:;(?:"[^"]*"|[^":])*)*):([\s\S]*)$/);
		if (!found) return null;
		const types = [], settings = {};
		for (const part of (found[3].match(/;(?:"[^"]*"|[^;"])*/g) || [])) {
			const [, name, value] = part.slice(1).match(/^([^=]*)=?([\s\S]*)$/), plain = value.replace(/"/g, '');
			if (!part.includes('=')) types.push(name.toLowerCase());  // version 2.1 leaves out TYPE=
			else if (name.toUpperCase() === 'TYPE') types.push(...plain.toLowerCase().split(','));
			else settings[name.toUpperCase()] = plain;
		}
		let value = found[4];
		if (/quoted-printable/i.test(settings.ENCODING || '') || types.includes('quoted-printable')) value = quotedPrintable(value, settings.CHARSET).replace(/\r?\n/g, '\\n');
		return { item: found[1] || '', name: found[2].toUpperCase(), types, settings, value };
	}

	// What a phone or email is: the card's own words for it if it has some, or worked out from its types
	function labelOf(line, labels) {
		const own = labels[line.item];
		if (own) return own;
		const has = type => line.types.includes(type), place = has('work') ? 'Work' : has('home') ? 'Home' : '';
		if (has('fax')) return `${place || 'Other'} fax`;
		if (has('iphone')) return 'iPhone';
		if (has('cell')) return 'Mobile';
		return has('main') ? 'Main' : has('pager') ? 'Pager' : place || (has('other') ? 'Other' : '');
	}

	// yyyy-mm-dd, or --mm-dd when the year isn't known
	function dateOf(line) {
		const text = line.value.trim(), full = text.match(/^(\d{4})-?(\d{2})-?(\d{2})/), short = text.match(/^--(\d{2})-?(\d{2})/);
		if (full) return line.settings['X-APPLE-OMIT-YEAR'] === full[1] ? `--${full[2]}-${full[3]}` : `${full[1]}-${full[2]}-${full[3]}`;
		return short ? `--${short[1]}-${short[2]}` : '';
	}

	const plainId = id => id.trim().replace(/^urn:uuid:/i, '');

	// Everything in a file: { contacts, pictures: how many had one, unread: how many cards couldn't be read }
	function read(text) {
		const contacts = [], groupCards = [];
		let pictures = 0, unread = 0, card = null;
		for (const line of linesOf(text)) {
			if (/^BEGIN:VCARD\s*$/i.test(line)) card = [];
			else if (/^END:VCARD\s*$/i.test(line)) {
				if (card) {
					const made = readCard(card);
					if (made.members) groupCards.push(made);
					else if (made.contact) { contacts.push(made.contact); if (made.picture) pictures++; }
					else unread++;
				}
				card = null;
			} else if (card) card.push(line);
		}
		if (card) unread++;  // cut off partway
		// Apple's groups are cards of their own, listing who's in them
		for (const { name, members } of groupCards) for (const contact of contacts) if (name && contact.uid && members.has(contact.uid) && !contact.groups.includes(name)) contact.groups.push(name);
		return { contacts, pictures, unread };
	}

	function readCard(card) {
		const lines = card.map(raw => ({ raw, ...property(raw) })).filter(line => line.name), labels = {};
		for (const line of lines) if (line.name === 'X-ABLABEL') labels[line.item] = unescape(line.value).replace(/^_\$!<(.*)>!\$_$/, '$1').replace(/:/g, '');
		const first = name => lines.find(line => line.name === name), all = name => lines.filter(line => line.name === name);
		const text = name => first(name) ? unescape(first(name).value) : '';
		const listName = value => value.replace(/[,\n]+/g, ' ').replace(/\s+/g, ' ').trim();

		const kind = text('X-ADDRESSBOOKSERVER-KIND') || text('KIND');
		if (/^group$/i.test(kind)) return { name: listName(text('FN') || text('N')), members: new Set([...all('X-ADDRESSBOOKSERVER-MEMBER'), ...all('MEMBER')].map(line => plainId(line.value))) };

		const [last = '', given = '', middle = '', prefix = '', suffix = ''] = first('N') ? split(first('N').value, ';').map(unescape) : [];
		const [organization = '', department = ''] = first('ORG') ? split(first('ORG').value, ';').map(unescape) : [];
		const preferred = line => line.types.includes('pref') || line.settings.PREF === '1';
		const labelled = name => all(name).sort((a, b) => preferred(b) - preferred(a)).map(line => ({ line, label: labelOf(line, labels) }));

		const contact = {
			// An organization if the card says so, or if it has no person's name
			type: /^company$/i.test(text('X-ABSHOWAS')) || /^org$/i.test(kind) || (organization && !given && !last && (!text('FN') || text('FN') === organization)) ? 'organization' : 'person',
			uid: plainId(text('UID')), prefix, first: given, middle, last, suffix, organization, department, title: text('TITLE'),
			phones: labelled('TEL').map(({ line, label }) => ({ label, value: unescape(line.value).replace(/^tel:/i, '') })).filter(phone => phone.value),
			emails: labelled('EMAIL').map(({ line, label }) => ({ label, value: unescape(line.value).replace(/^mailto:/i, '') })).filter(email => email.value),
			addresses: labelled('ADR').map(({ line, label }) => {
				const [box = '', extended = '', street = '', city = '', region = '', postal = '', country = ''] = split(line.value, ';').map(unescape);
				return { label, street: [box, extended, street].filter(Boolean).join(', ').replace(/\n+/g, ', '), city, region, postal, country };
			}).filter(address => ['street', 'city', 'region', 'postal', 'country'].some(part => address[part])),
			sites: labelled('URL').map(({ line, label }) => ({ label: label === 'HomePage' ? '' : label, value: unescape(line.value) })).filter(site => site.value),
			birthday: first('BDAY') ? dateOf(first('BDAY')) : '',
			notes: all('NOTE').map(line => unescape(line.value)).filter(Boolean).join('\n'),
			groups: [], tags: [], extras: [],
		};
		// Only a full name: the last word is the last name
		const full = text('FN').replace(/\s+/g, ' ');
		if (!contact.first && !contact.last && full && full !== organization) {
			const words = full.split(' ');
			contact.last = words.length > 1 ? words.pop() : '';
			contact.first = words.join(' ');
		}

		// Groups and tags are both categories in a card. One written here says which are groups; otherwise they all are.
		const categories = all('CATEGORIES').flatMap(line => split(line.value, ',').map(unescape)).map(listName).filter(name => name && !/^(myContacts|starred)$/i.test(name));
		const own = first('X-RAIWET-GROUPS');
		contact.groups = own ? split(own.value, ',').map(unescape).map(listName).filter(Boolean) : [...new Set(categories)];
		contact.tags = own ? [...new Set(categories)].filter(name => !contact.groups.includes(name)) : [];

		// The rest, as it is. Labels and address formats go with their line, so only keep them with one that's kept.
		const kept = lines.filter(line => !HANDLED.has(line.name) && !PICTURES.has(line.name) && !/^X-AB(LABEL|ADR)$/.test(line.name) && line.value.trim() && line.raw.length <= LONGEST_EXTRA);
		for (const line of kept) {
			contact.extras.push(/QUOTED-PRINTABLE/i.test(line.raw) ? `${line.name}:${line.value}` : line.raw);
			if (line.item) contact.extras.push(...lines.filter(other => other.item === line.item && other.name === 'X-ABLABEL').map(other => other.raw));
		}
		const anything = contact.first || contact.last || organization || contact.phones.length || contact.emails.length;
		return { contact: anything ? contact : null, picture: !!first('PHOTO') };
	}

	// ── Writing ──────────────────────────────────

	const escape = text => String(text).replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
	// 75 bytes a line at most, never splitting a character
	function fold(line) {
		const encoder = new TextEncoder(), lines = [];
		let part = '', size = 0;
		for (const character of line) {
			const bytes = encoder.encode(character).length;
			if (size + bytes > 74) { lines.push(part); part = ' '; size = 1; }
			part += character;
			size += bytes;
		}
		return [...lines, part].join('\r\n');
	}
	const TYPES = { mobile: 'CELL', iphone: 'IPHONE,CELL', home: 'HOME', work: 'WORK', main: 'MAIN', 'home fax': 'HOME,FAX', 'work fax': 'WORK,FAX', 'other fax': 'OTHER,FAX', pager: 'PAGER', other: 'OTHER' };

	function writeCard(c, displayName) {
		const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'PRODID:-//raiwet.ca//Contacts Organizer//EN', `UID:${c.uid || c.id}`];
		const taken = c.extras.map(line => (line.match(/^item(\d+)\./i) || [])[1]).filter(Boolean).map(Number);
		let item = Math.max(0, ...taken);  // numbers for labels of your own, clear of any already in the card
		const labelled = (name, base, label, value) => {
			const type = TYPES[label.toLowerCase()], types = [base, type].filter(Boolean).join(',');
			const start = name + (types ? `;TYPE=${types}` : '');
			if (type || !label) return lines.push(`${start}:${value}`);
			lines.push(`item${++item}.${start}:${value}`, `item${item}.X-ABLabel:${escape(label)}`);
		};
		lines.push(`N:${[c.last, c.first, c.middle, c.prefix, c.suffix].map(escape).join(';')}`, `FN:${escape(displayName)}`);
		if (c.organization || c.department) lines.push(`ORG:${[c.organization, c.department].filter((part, i) => part || !i).map(escape).join(';')}`);
		if (c.type === 'organization') lines.push('X-ABShowAs:COMPANY');
		if (c.title) lines.push(`TITLE:${escape(c.title)}`);
		for (const phone of c.phones) labelled('TEL', '', phone.label, escape(phone.value));
		for (const email of c.emails) labelled('EMAIL', 'INTERNET', email.label, escape(email.value));
		for (const a of c.addresses) labelled('ADR', '', a.label, ['', '', a.street, a.city, a.region, a.postal, a.country].map(escape).join(';'));
		for (const site of c.sites) labelled('URL', '', site.label, site.value.replace(/[\r\n]/g, ''));
		if (c.birthday) lines.push(c.birthday.startsWith('--') ? `BDAY;X-APPLE-OMIT-YEAR=1604;VALUE=date:1604-${c.birthday.slice(2)}` : `BDAY;VALUE=date:${c.birthday}`);
		if (c.notes) lines.push(`NOTE:${escape(c.notes)}`);
		const categories = [...c.groups, ...c.tags];
		if (categories.length) lines.push(`CATEGORIES:${categories.map(escape).join(',')}`, `X-RAIWET-GROUPS:${c.groups.map(escape).join(',')}`);
		lines.push(...c.extras, 'END:VCARD');
		return lines.map(fold).join('\r\n') + '\r\n';
	}

	return { read, writeCard };
})();
