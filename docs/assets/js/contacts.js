// ═════════════════════════════════════════════
// Contacts as data: Sheet rows, names, matching and merging. Nothing here touches the page.
// ═════════════════════════════════════════════
const Contacts = (function () {
	const TABLE = 'Contacts';
	const COLUMNS = ['Contact ID', 'Type', 'Prefix', 'First name', 'Middle name', 'Last name', 'Suffix', 'Organization', 'Department', 'Job title', 'Phones', 'Emails', 'Addresses', 'Websites', 'Birthday', 'Groups', 'Tags', 'Notes', 'Other details', 'Card ID', 'Not the same as', 'Logged', 'Updated'].map(name => [name, '@']);
	const TEXTS = { prefix: 'Prefix', first: 'First name', middle: 'Middle name', last: 'Last name', suffix: 'Suffix', organization: 'Organization', department: 'Department', title: 'Job title', birthday: 'Birthday', notes: 'Notes', uid: 'Card ID', logged: 'Logged', updated: 'Updated' };
	const ADDRESS_PARTS = ['street', 'city', 'region', 'postal', 'country'];

	const blank = () => ({ type: 'person', prefix: '', first: '', middle: '', last: '', suffix: '', organization: '', department: '', title: '', phones: [], emails: [], addresses: [], sites: [], birthday: '', groups: [], tags: [], notes: '', extras: [], uid: '', distinct: [], logged: '', updated: '' });

	// ── To and from the Sheet ────────────────────
	// Easy to read there: one phone or address a line, like "Mobile: 306 555 0100"

	const oneLine = text => String(text).replace(/\s*[\r\n]+\s*/g, ', ').trim();
	const labelled = (label, value) => label ? `${oneLine(label).replace(/:/g, '')}: ${oneLine(value)}` : oneLine(value);
	const listCell = list => list.map(one => labelled(one.label, one.value)).join('\n');
	const addressCell = list => list.map(address => labelled(address.label, ADDRESS_PARTS.map(part => oneLine(address[part]).replace(/;/g, ',')).join('; '))).join('\n');

	const linesIn = text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
	function unlabel(line) {
		const found = line.match(/^([^:]{1,60}): +(.*)$/);
		return found ? { label: found[1], value: found[2] } : { label: '', value: line };
	}
	const readList = text => linesIn(text).map(unlabel);
	const readAddresses = text => linesIn(text).map(line => {
		const { label, value } = unlabel(line), parts = value.split(';').map(part => part.trim());
		return { label, ...Object.fromEntries(ADDRESS_PARTS.map((part, i) => [part, parts[i] || ''])) };
	});
	const names = text => [...new Set(text.split(',').map(name => name.trim()).filter(Boolean))];

	const row = c => [c.id, c.type === 'organization' ? 'Organization' : 'Person', c.prefix, c.first, c.middle, c.last, c.suffix, c.organization, c.department, c.title, listCell(c.phones), listCell(c.emails), addressCell(c.addresses), listCell(c.sites), c.birthday, c.groups.join(', '), c.tags.join(', '), c.notes, c.extras.join('\n'), c.uid, c.distinct.join(', '), c.logged, c.updated];

	function fromTable(table) {
		const contacts = {};
		if (!table || !table.rows) return contacts;
		const at = {};
		table.headers.forEach((name, i) => { at[name] = i; });
		for (const r of table.rows) {
			const get = name => at[name] === undefined || r[at[name]] === null || r[at[name]] === undefined ? '' : String(r[at[name]]);
			const id = get('Contact ID').trim();
			if (!id) continue;
			const contact = { ...blank(), id };
			for (const [key, name] of Object.entries(TEXTS)) contact[key] = get(name);
			const type = get('Type').trim().toLowerCase();  // blank for a row added by hand in the Sheet: go by whether it has a person's name
			contacts[id] = Object.assign(contact, {
				type: /^(company|organi[sz]ation)$/.test(type) || (!type && contact.organization && !contact.first && !contact.last) ? 'organization' : 'person',
				phones: readList(get('Phones')), emails: readList(get('Emails')), addresses: readAddresses(get('Addresses')), sites: readList(get('Websites')),
				groups: names(get('Groups')), tags: names(get('Tags')), extras: linesIn(get('Other details')), distinct: names(get('Not the same as')),
			});
		}
		return contacts;
	}

	// ── Names ────────────────────────────────────

	const personName = c => [c.prefix, c.first, c.middle, c.last, c.suffix].filter(Boolean).join(' ');
	const displayName = c => (c.type === 'organization' && c.organization) || personName(c) || c.organization || (c.emails[0] || c.phones[0] || { value: 'No name' }).value;
	const sortName = c => c.type === 'organization' ? displayName(c) : [c.last || c.first || c.organization || displayName(c), c.first].join(' ');
	const sorted = contacts => { const order = new Intl.Collator('en', { sensitivity: 'base', numeric: true }); return Object.values(contacts).map(c => [sortName(c), c]).sort((a, b) => order.compare(a[0], b[0])).map(pair => pair[1]); };
	const simple = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

	// ── Finding ──────────────────────────────────

	const digits = text => text.replace(/\D/g, '');
	function matches(c, search) {
		const words = search.toLowerCase().split(/\s+/).filter(Boolean);
		if (!words.length) return true;
		const text = [personName(c), c.organization, c.department, c.title, c.notes, ...c.groups, ...c.tags, ...c.extras, ...[...c.phones, ...c.emails, ...c.sites].map(one => one.value), ...c.addresses.flatMap(a => ADDRESS_PARTS.map(part => a[part]))].join(' ').toLowerCase();
		const plain = simple(text), number = digits(search);
		// A number is found however it's spaced
		return words.every(word => text.includes(word) || (simple(word) && plain.includes(simple(word)))) || (number.length >= 4 && !/[a-z]/i.test(search) && c.phones.some(phone => digits(phone.value).includes(number)));
	}

	// ── The same person? ─────────────────────────

	// The last 10 digits, so +1 306 555 0100 and (306) 555-0100 are the same number
	const phoneKey = phone => { const number = digits(phone.value); return number.length >= 7 ? number.slice(-10) : ''; };
	const emailKey = email => email.value.trim().toLowerCase();
	const nameKey = c => simple(c.type === 'organization' && c.organization ? c.organization : [c.first, c.last].filter(Boolean).join(' ') || c.organization);
	const share = (a, b, list, key) => { const have = new Set(a[list].map(key).filter(Boolean)); return b[list].some(one => have.has(key(one))); };
	const unreachable = c => !c.phones.length && !c.emails.length;

	// The contact an imported card belongs to: the same card, or the same name with a phone or email in
	// common (or with neither to compare). The same name and nothing in common is left for Organize.
	function finder(contacts) {
		const byCard = new Map(), byName = new Map();
		const add = c => {
			if (c.uid) byCard.set(c.uid, c.id);
			byCard.set(c.id, c.id);
			const name = nameKey(c);
			if (name) byName.set(name, [...new Set([...(byName.get(name) || []), c.id])]);
		};
		Object.values(contacts).forEach(add);
		const find = card => {
			if (card.uid && contacts[byCard.get(card.uid)]) return contacts[byCard.get(card.uid)];
			return (byName.get(nameKey(card)) || []).map(id => contacts[id]).find(c => c && c.type === card.type && (share(c, card, 'phones', phoneKey) || share(c, card, 'emails', emailKey) || unreachable(c) || unreachable(card)));
		};
		return { add, find };
	}

	// Possible duplicates, in sets: the same name, the same email, or the same phone where the names
	// don't disagree (so a couple's home phone, or an office's main line, isn't a match)
	function duplicates(contacts) {
		const all = Object.values(contacts), parent = {}, root = id => parent[id] === id ? id : (parent[id] = root(parent[id]));
		all.forEach(c => { parent[c.id] = c.id; });
		const sets = {}, note = (key, c) => { if (key) (sets[key] = sets[key] || []).push(c); };
		for (const c of all) {
			note(nameKey(c) && 'name ' + nameKey(c), c);
			new Set(c.emails.map(emailKey).filter(Boolean)).forEach(key => note('email ' + key, c));
			new Set(c.phones.map(phoneKey).filter(Boolean)).forEach(key => note('phone ' + key, c));
		}
		const agree = (a, b) => { const [x, y] = [a, b].map(c => ({ first: simple(c.first), last: simple(c.last) })); return !nameKey(a) || !nameKey(b) || (x.first === y.first && (!x.last || !y.last)) || (x.last === y.last && (!x.first || !y.first)); };
		for (const [key, list] of Object.entries(sets)) {
			if (list.length > 50) continue;  // a shared switchboard, not one person
			for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
				const [a, b] = [list[i], list[j]];
				if (a.type !== b.type) continue;  // someone at an organization, and the organization
				if (a.distinct.includes(b.id) || b.distinct.includes(a.id) || (key.startsWith('phone') && !agree(a, b))) continue;
				parent[root(a.id)] = root(b.id);
			}
		}
		const found = {};
		for (const c of all) (found[root(c.id)] = found[root(c.id)] || []).push(c);
		const size = c => JSON.stringify(row(c)).length;
		return Object.values(found).filter(set => set.length > 1).map(set => set.sort((a, b) => size(b) - size(a))).sort((a, b) => sortName(a[0]).localeCompare(sortName(b[0]), 'en'));
	}

	// ── Merging ──────────────────────────────────
	// Fills in what `into` doesn't have. What it does have is never replaced. With keepOther, anything
	// that differs goes in the notes, so merging two contacts loses nothing.

	const siteKey = site => site.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
	const addressKey = address => simple(ADDRESS_PARTS.map(part => address[part]).join(' '));
	function merge(into, from, keepOther) {
		const c = structuredClone(into), other = [];
		for (const [list, key] of [['phones', phone => phoneKey(phone) || digits(phone.value)], ['emails', emailKey], ['sites', siteKey], ['addresses', addressKey]]) {
			const have = new Set(c[list].map(key));
			for (const one of from[list]) if (!have.has(key(one))) { have.add(key(one)); c[list].push({ ...one }); }
		}
		for (const list of ['groups', 'tags', 'extras']) c[list] = [...new Set([...c[list], ...from[list]])];
		for (const [key, name] of Object.entries(TEXTS)) {
			if (['notes', 'uid', 'logged', 'updated'].includes(key) || !from[key]) continue;
			if (!c[key]) c[key] = from[key];
			else if (keepOther && simple(c[key]) !== simple(from[key])) other.push(`${name}: ${from[key]}`);
		}
		if (!c.uid) c.uid = from.uid;
		const notes = [from.notes, other.length && `Also had ${other.join('; ')}`].filter(Boolean);
		for (const note of notes) if (!c.notes.includes(note)) c.notes = [c.notes, note].filter(Boolean).join('\n');
		return c;
	}
	const same = (a, b) => JSON.stringify(row({ ...a, updated: '' })) === JSON.stringify(row({ ...b, updated: '' }));

	// ── Birthdays ────────────────────────────────

	// "1985-04-12", or "04-12" (or --04-12) without the year. null if it isn't a day.
	function toBirthday(text) {
		const found = text.trim().match(/^(?:(\d{4})-|--)?(\d{1,2})-(\d{1,2})$/);
		if (!text.trim()) return '';
		if (!found) return null;
		const [, year, month, day] = found, date = new Date(Date.UTC(Number(year || 2000), month - 1, day));
		if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(day)) return null;
		return `${year ? year + '-' : '--'}${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
	}

	// ── A vCard file ─────────────────────────────
	const toVCard = list => list.map(c => VCard.writeCard(c, displayName(c))).join('');

	return { TABLE, COLUMNS, ADDRESS_PARTS, blank, row, fromTable, displayName, personName, sorted, matches, finder, duplicates, merge, same, toBirthday, toVCard };
})();
