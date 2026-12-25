Tracker.start(function () {
	const { $, el, newId, today, growToFit, pencilButton, binButton, saved, savedConnection, saveRows, deleteRows, view, say, ask, askDelete, formProblem, connectionSettings, download, downloadCsv, fileName, importer, keepSyncing } = Tracker;  // the parts every tracker shares
	const STORAGE_KEY = 'contacts-organizer', CONNECTION_KEY = 'contacts-sheet';  // its own Sheet, apart from the trackers
	const PAGE = 100;  // contacts shown at a time
	const PHONE_LABELS = ['Mobile', 'Home', 'Work', 'Main', 'iPhone', 'Home fax', 'Work fax', 'Other'], PLACE_LABELS = ['Home', 'Work', 'Other'];
	const KINDS = { groups: { one: 'group', title: 'Group' }, tags: { one: 'tag', title: 'Tag' } };
	const count = n => n === 1 ? '1 contact' : `${n.toLocaleString('en-CA')} contacts`;
	const byName = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });

	// ── What's kept on this device ───────────────

	const { data, keep } = saved(STORAGE_KEY, { contacts: {}, queue: [], lastSync: 0 });
	const connection = savedConnection(CONNECTION_KEY);

	// ── Syncing with the Sheet ───────────────────

	function changeToRows(op) {
		if (op.type === 'save') return data.contacts[op.id] && saveRows(Contacts.TABLE, Contacts.COLUMNS, [Contacts.row(data.contacts[op.id])]);
		if (op.type === 'delete') return deleteRows(Contacts.TABLE, 'Contact ID', [op.id]);
	}

	const syncer = ToolSync({
		tool: 'contacts-organizer', name: 'Contacts Organizer',
		data: () => data, keep,
		conn: connection,
		toOps: changeToRows,
		pull: () => [Contacts.TABLE],
		apply(tables) {
			data.contacts = syncer.merge(Contacts.fromTable(tables[Contacts.TABLE]), data.contacts);
		},
		everything: () => Object.keys(data.contacts).map(id => ({ type: 'save', id })),
		render: () => { renderAll(); },
		shown: () => connectionPart.showNudge(),
	});
	const { queue, run: sync, show: showSync } = syncer;

	// Every change comes through here: contacts to keep, and IDs to remove. Gives back a way to undo it.
	// false if the device is out of room (it says so), with everything as it was.
	function change(keeping, removing = []) {
		const now = new Date().toISOString(), before = {};
		for (const c of keeping) { before[c.id] = data.contacts[c.id]; data.contacts[c.id] = { ...c, logged: c.logged || now, updated: now }; queue({ type: 'save', id: c.id }, true); }
		for (const id of removing) { before[id] = data.contacts[id]; delete data.contacts[id]; selected.delete(id); queue({ type: 'delete', id }, true); }
		const undo = () => {
			const back = Object.entries(before);
			change(back.filter(([, c]) => c).map(([, c]) => c), back.filter(([, c]) => !c).map(([id]) => id));
		};
		if (!keep()) {
			for (const [id, c] of Object.entries(before)) { if (c) data.contacts[id] = c; else { delete data.contacts[id]; data.queue = data.queue.filter(op => op.id !== id); } }
			keep();
			renderAll();
			return false;
		}
		renderAll();
		sync();
		return undo;
	}

	// ── Views ────────────────────────────────────

	function showView() {
		for (const name of ['list', 'add', 'organize']) $('view-' + name).hidden = view() !== name;
		renderAll();
		if (view() === 'add') growToFit($('notes'));
	}
	function showTab(name) {
		document.querySelector(`[name=view][value=${name}]`).checked = true;
		showView();
	}
	document.querySelectorAll('[name=view]').forEach(tab => tab.addEventListener('change', showView));

	// How many contacts are in each group or tag, by name
	function tally(kind) {
		const counts = {};
		for (const c of Object.values(data.contacts)) for (const name of c[kind]) counts[name] = (counts[name] || 0) + 1;
		return Object.entries(counts).sort((a, b) => byName(a[0], b[0]));
	}

	// ── Contacts ─────────────────────────────────

	let shownCount = PAGE, selecting = false;
	const selected = new Set();
	// People, organizations, or everyone ('') when neither is picked
	const typeShown = () => (document.querySelector('[name=filter-type]:checked') || { value: '' }).value;
	function shown() {
		const group = $('filter-group').value, tag = $('filter-tag').value, search = $('search').value;
		return Contacts.sorted(data.contacts).filter(c => (!typeShown() || c.type === typeShown()) && (!group || (group === 'none' ? !c.groups.length : c.groups.includes(group.slice(1)))) && (!tag || c.tags.includes(tag.slice(1))) && Contacts.matches(c, search));
	}
	function fillFilter(id, kind, all, none) {
		const box = $(id), was = box.value, names = tally(kind);
		box.replaceChildren(el('option', { value: '', textContent: all }), ...(none && names.length ? [el('option', { value: 'none', textContent: none })] : []),
			...names.map(([name, n]) => el('option', { value: '=' + name, textContent: `${name} (${n})` })));  // = so a group called "none" is still itself
		box.value = was;
		if (box.selectedIndex < 0) box.value = '';
		box.disabled = !names.length;
	}

	const TYPE_ICONS = {
		person: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg>',
		organization: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20.5v-16h9v16M14 9.5h5v11M3 20.5h18M8.2 8.5h2.6M8.2 12.5h2.6M8.2 16.5h2.6"/></svg>',
	};
	function typeIcon(c) {
		const icon = el('span', { className: 'type-icon', innerHTML: TYPE_ICONS[c.type] });
		icon.setAttribute('role', 'img');
		icon.setAttribute('aria-label', c.type === 'person' ? 'Person' : 'Organization');
		return icon;
	}
	function contactRow(c) {
		const name = Contacts.displayName(c), about = [name !== c.organization ? c.organization : c.type === 'organization' && Contacts.personName(c), c.title].filter(Boolean).join(' · '), labels = [...c.groups, ...c.tags].join(', ');
		const words = el('div', {},
			el('button', { type: 'button', className: 'link contact-name', textContent: name, onclick: () => openCard(c.id) }),
			about && el('span', { className: 'muted', textContent: about }),
			labels && el('span', { className: 'muted', textContent: labels }));
		if (!selecting) return el('article', { className: 'entry contact' }, typeIcon(c), words, pencilButton(`Edit ${name}`, () => leaveForm(() => openForm(c))));
		const box = el('input', { type: 'checkbox', checked: selected.has(c.id), onchange: () => { selected[box.checked ? 'add' : 'delete'](c.id); renderSelection(); } });
		return el('label', { className: 'entry contact check' }, box, typeIcon(c), el('div', {}, el('b', { textContent: name }), ...[...words.children].slice(1)));
	}

	function renderList() {
		fillFilter('filter-group', 'groups', 'All groups', 'Not in a group');
		fillFilter('filter-tag', 'tags', 'All tags');
		const list = shown(), all = Object.keys(data.contacts).length;
		$('found').textContent = !all ? '' : list.length === all ? count(all) : `${list.length.toLocaleString('en-CA')} of ${count(all)}`;
		for (const type of ['person', 'organization']) $(`${type}-count`).textContent = Object.values(data.contacts).filter(c => c.type === type).length.toLocaleString('en-CA');
		$('filter-type').hidden = !all;
		$('contacts').replaceChildren(...(list.length ? list.slice(0, shownCount).map(contactRow) : [el('p', { className: 'muted' }, ...(all ? ['Nobody matches.'] : ['No contacts yet. Tap Add, or ', el('button', { type: 'button', className: 'link', textContent: 'import a vCard file', onclick: () => $('import-pick').click() }), '.']))]));
		$('more-contacts').hidden = list.length <= shownCount;
		$('list-actions').hidden = !all || selecting;
		$('download-shown').disabled = !list.length;
		$('download-shown').textContent = list.length && list.length < all ? `Download ${list.length.toLocaleString('en-CA')} as vCard` : 'Download all as vCard';
		renderSelection();
	}
	function renderSelection() {
		$('selection').hidden = !selecting;
		$('selected-count').textContent = `${selected.size.toLocaleString('en-CA')} selected`;
		document.querySelectorAll('#selection [data-needs]').forEach(button => { button.disabled = !selected.size; });
	}
	let searchTimer;
	$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { shownCount = PAGE; renderList(); }, 150); });
	for (const id of ['filter-type', 'filter-group', 'filter-tag']) $(id).addEventListener('change', () => { shownCount = PAGE; renderList(); });
	$('more-contacts').addEventListener('click', () => { shownCount += PAGE; renderList(); });

	function downloadCards(list, name) {
		if (!list.length) return;
		download(Contacts.toVCard(list), 'text/vcard', `${fileName(name) || 'contacts'}.vcf`);
		say(`Downloaded ${count(list.length)}.`);
	}
	$('download-shown').addEventListener('click', () => {
		const filter = [{ person: 'people', organization: 'organizations' }[typeShown()] || '', $('filter-group').value, $('filter-tag').value].map(value => value.replace(/^=/, '')).filter(value => value && value !== 'none').join(' ');
		downloadCards(shown(), filter || `contacts-${today()}`);
	});

	// ── Selecting many ───────────────────────────

	const picked = () => [...selected].map(id => data.contacts[id]).filter(Boolean);
	function select(on) { selecting = on; selected.clear(); renderList(); }
	$('select-start').addEventListener('click', () => select(true));
	$('select-done').addEventListener('click', () => select(false));
	$('select-all').addEventListener('click', () => { shown().forEach(c => selected.add(c.id)); renderList(); });
	$('selected-download').addEventListener('click', () => downloadCards(picked(), `contacts-${today()}`));
	$('selected-group').addEventListener('click', () => openLabel('groups'));
	$('selected-tag').addEventListener('click', () => openLabel('tags'));
	$('selected-delete').addEventListener('click', () => {
		const list = picked();
		ask(`Delete ${count(list.length)}?`, () => {
			const undo = change([], list.map(c => c.id));
			if (undo) say(`Deleted ${count(list.length)}.`, () => { undo(); say(list.length === 1 ? 'It\u2019s back.' : 'They\u2019re back.'); });
		}, { text: 'They\u2019re removed from this device, and from your Google Sheet or file if you use one. You can undo it for a few seconds afterwards.' });
	});

	// ── A group or tag, for those selected; or renaming one ──

	const labelProblem = formProblem('label');
	const cleanName = text => text.replace(/[,\s]+/g, ' ').trim();  // commas are what's between them in the Sheet
	let labelJob = null;
	function openLabel(kind, renaming) {
		const { one, title } = KINDS[kind];
		labelJob = { kind, renaming };
		$('label-title').textContent = renaming ? `Rename ${renaming}` : `${title} for ${count(picked().length)}`;
		$('label-name').value = renaming || '';
		$('label-names').replaceChildren(...(renaming ? [] : tally(kind).map(([name]) => el('option', { value: name }))));
		$('label-save').textContent = renaming ? 'Rename' : `Add ${one}`;
		$('label-remove').hidden = !!renaming || !picked().some(c => c[kind].length);
		labelProblem('');
		$('label-popup').showModal();
		$('label-name').focus();
	}
	// A name you've used before, whatever its capitals
	const usedName = (kind, name) => (tally(kind).find(([used]) => used.toLowerCase() === name.toLowerCase()) || [name])[0];
	function labelled(list, words) {
		$('label-popup').close();
		if (!list.length) return say('Nothing to change.');
		const undo = change(list);
		if (undo) say(words, () => { undo(); say('Undone.'); });
	}
	$('label-form').addEventListener('submit', e => {
		e.preventDefault();
		const { kind, renaming } = labelJob, typed = cleanName($('label-name').value);
		if (!typed) return labelProblem(`Fill in the ${KINDS[kind].one}\u2019s name.`, $('label-name'));
		if (renaming) {
			const other = usedName(kind, typed), name = other === renaming ? typed : other;  // onto one that's there: they become one
			if (name === renaming) return $('label-popup').close();
			return labelled(Object.values(data.contacts).filter(c => c[kind].includes(renaming)).map(c => ({ ...c, [kind]: [...new Set(c[kind].map(one => one === renaming ? name : one))] })), `Renamed ${renaming} to ${name}.`);
		}
		const name = usedName(kind, typed), list = picked().filter(c => !c[kind].includes(name));
		labelled(list.map(c => ({ ...c, [kind]: [...c[kind], name] })), `Added ${count(list.length)} to ${name}.`);
	});
	$('label-remove').addEventListener('click', () => {
		const { kind } = labelJob, typed = cleanName($('label-name').value), name = usedName(kind, typed);
		if (!typed) return labelProblem(`Fill in the ${KINDS[kind].one} to take them out of.`, $('label-name'));
		const list = picked().filter(c => c[kind].includes(name));
		labelled(list.map(c => ({ ...c, [kind]: c[kind].filter(one => one !== name) })), `Took ${count(list.length)} out of ${name}.`);
	});

	// ── One contact ──────────────────────────────

	const safeSite = text => { try { const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text); return /^https?:$/.test(url.protocol) ? url.href : ''; } catch (e) { return ''; } };
	const outside = (href, text) => href ? el('a', { href, target: '_blank', rel: 'noopener', textContent: text }) : text;
	const niceBirthday = date => date.startsWith('--') ? new Date(`2000-${date.slice(2)}T12:00`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' }) : date;
	function openCard(id) {
		const c = data.contacts[id];
		if (!c) return;
		const line = (label, ...value) => el('p', { className: 'card-line' }, el('span', { className: 'muted', textContent: label }), el('span', {}, ...value));
		const address = a => [a.street, [a.city, a.region].filter(Boolean).join(', '), a.postal, a.country].filter(Boolean).join('\n');
		$('card-name').textContent = Contacts.displayName(c);
		$('card-body').replaceChildren(...[
			c.organization && Contacts.displayName(c) !== c.organization && line('Organization', c.organization), c.type === 'organization' && Contacts.personName(c) && c.organization && line('Name', Contacts.personName(c)), c.department && line('Department', c.department), c.title && line('Job title', c.title),
			...c.phones.map(phone => line(phone.label || 'Phone', el('a', { href: 'tel:' + phone.value.replace(/[^\d+*#,;]/g, ''), textContent: phone.value }))),
			...c.emails.map(email => line(email.label || 'Email', el('a', { href: 'mailto:' + encodeURIComponent(email.value).replace(/%40/g, '@'), textContent: email.value }))),
			...c.addresses.map(a => line(a.label || 'Address', address(a))),
			...c.sites.map(site => line(site.label || 'Website', outside(safeSite(site.value), site.value))),
			c.birthday && line('Birthday', niceBirthday(c.birthday)),
			c.groups.length && line('Groups', c.groups.join(', ')), c.tags.length && line('Tags', c.tags.join(', ')), c.notes && line('Notes', c.notes),
			c.extras.length && el('p', { className: 'muted', textContent: `Also keeping ${c.extras.filter(extra => !/X-ABLabel/i.test(extra)).length === 1 ? '1 other detail' : `${c.extras.filter(extra => !/X-ABLabel/i.test(extra)).length} other details`} from its card.` }),
		].filter(Boolean));
		$('card-edit').onclick = () => { $('card').close(); leaveForm(() => openForm(c)); };
		$('card-download').onclick = () => downloadCards([c], Contacts.displayName(c));
		$('card').showModal();
		$('card').querySelector('.dialog-body').scrollTop = 0;
	}

	// ── Add and edit ─────────────────────────────

	const TEXT_BOXES = ['prefix', 'first', 'middle', 'last', 'suffix', 'organization', 'department', 'title', 'birthday', 'notes'];
	const ADDRESS_BOXES = { street: 'Street', city: 'City', region: 'Province', postal: 'Postal code', country: 'Country' };
	const showProblem = formProblem('contact');
	let editing = null, edited = false;

	// A phone, email, address or website: what it is, the box (or boxes), and a bin
	function detailRow(kind, one, labels, words, type) {
		const label = el('select', { className: 'detail-label' }, ...[...new Set(['', ...labels, one.label])].map(value => el('option', { value, textContent: value || 'No label' })));
		label.value = one.label;
		label.setAttribute('aria-label', `What this ${words} is`);
		const box = (part, about) => { const input = el('input', { type, value: one[part] || '', placeholder: kind === 'addresses' ? about : '', autocomplete: 'off', maxLength: 300, spellcheck: false }); input.dataset.part = part; input.setAttribute('aria-label', about); return input; };
		const boxes = kind === 'addresses' ? el('div', { className: 'address-boxes' }, ...Object.entries(ADDRESS_BOXES).map(([part, about]) => box(part, about))) : box('value', words[0].toUpperCase() + words.slice(1));
		const row = el('div', { className: 'detail-row' }, label, boxes, binButton(`Remove this ${words}`, () => { row.remove(); edited = true; }));
		$(kind).append(row);
		return row;
	}
	const DETAILS = { phones: [PHONE_LABELS, 'phone', 'tel'], emails: [PLACE_LABELS, 'email', 'email'], addresses: [PLACE_LABELS, 'address', 'text'], sites: [PLACE_LABELS, 'website', 'url'] };
	const addDetail = (kind, one) => detailRow(kind, one, ...DETAILS[kind]);
	for (const [button, kind, label] of [['add-phone', 'phones', 'Mobile'], ['add-email', 'emails', ''], ['add-address', 'addresses', ''], ['add-site', 'sites', '']]) {
		$(button).addEventListener('click', () => { edited = true; addDetail(kind, { label, value: '' }).querySelector('input').focus(); });
	}
	const readDetails = kind => [...$(kind).children].map(row => ({ label: row.querySelector('select').value, ...Object.fromEntries([...row.querySelectorAll('input')].map(input => [input.dataset.part, input.value.trim()])) })).filter(one => Object.entries(one).some(([part, value]) => part !== 'label' && value));

	// Groups and tags to tick, then a dashed box for a new one
	function drawPicks(kind, ticked) {
		const pill = (name, on) => el('label', {}, el('input', { type: 'checkbox', value: name, checked: on }), el('span', { textContent: name }));
		const names = [...new Set([...tally(kind).map(([name]) => name), ...ticked])].sort(byName);
		const box = el('input', { type: 'text', className: 'new-label', placeholder: `+ New ${KINDS[kind].one}`, maxLength: 60, autocomplete: 'off', enterKeyHint: 'done' });
		box.setAttribute('aria-label', `New ${KINDS[kind].one}`);
		const take = () => {
			const typed = cleanName(box.value);
			if (!typed) return;
			const there = [...$(kind).querySelectorAll('[type=checkbox]')].find(input => input.value.toLowerCase() === typed.toLowerCase());
			if (there) there.checked = true; else box.before(pill(typed, true));
			box.value = '';
			edited = true;
		};
		// Not on leaving the box: a new pill can push Save out from under your finger. Save reads what's typed here itself.
		box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); take(); } });
		$(kind).replaceChildren(...names.map(name => pill(name, ticked.includes(name))), box);
	}
	const readPicks = kind => {
		const waiting = cleanName($(kind).querySelector('.new-label').value);  // typed, but not entered yet
		return [...new Set([...[...$(kind).querySelectorAll('[type=checkbox]:checked')].map(input => input.value), ...(waiting ? [usedName(kind, waiting)] : [])])];
	};

	// An organization doesn't need a person's name or a job title. They stay if they're filled in, so nothing's hidden from you.
	const typePicked = () => document.querySelector('[name=type]:checked').value;
	function showType() {
		const organization = typePicked() === 'organization', filled = (...ids) => ids.some(id => $(id).value.trim());
		$('person-names').hidden = organization && !filled('first', 'last');
		$('title-box').hidden = organization && !filled('title');
	}
	document.querySelectorAll('[name=type]').forEach(choice => choice.addEventListener('change', showType));

	function fillForm(c) {
		const from = c || Contacts.blank();
		editing = c ? c.id : null;
		for (const id of TEXT_BOXES) $(id).value = id === 'birthday' ? from.birthday.replace(/^--/, '') : from[id];
		document.querySelector(`[name=type][value=${from.type}]`).checked = true;
		showType();
		for (const kind of Object.keys(DETAILS)) { $(kind).replaceChildren(); from[kind].forEach(one => addDetail(kind, one)); }
		if (!c) { addDetail('phones', { label: 'Mobile', value: '' }); addDetail('emails', { label: '', value: '' }); }
		for (const kind of ['groups', 'tags']) drawPicks(kind, from[kind]);
		$('more-details').open = !!(from.prefix || from.middle || from.suffix || from.department || from.birthday || from.sites.length);
		$('organizations').replaceChildren(...[...new Set(Object.values(data.contacts).map(one => one.organization).filter(Boolean))].sort(byName).map(value => el('option', { value })));
		$('editing').hidden = !c;
		$('editing-name').textContent = c ? `Editing ${Contacts.displayName(c)}.` : '';
		$('add-tab').textContent = c ? 'Edit' : 'Add';
		$('save').textContent = c ? 'Save changes' : 'Save';
		$('cancel-edit').hidden = $('delete-row').hidden = !c;
		showProblem('');
		edited = false;
	}
	let listAt = 0;  // where the list was scrolled to, to go back there afterwards
	function openForm(c) {
		if (view() === 'list') listAt = scrollY;
		fillForm(c);
		showTab('add');
		scrollTo({ top: 0 });
	}
	function closeForm() {
		fillForm();
		showTab('list');
		scrollTo({ top: listAt });
	}
	const leaveForm = action => edited ? ask('Discard what you\u2019ve typed?', action, { text: 'The contact you were filling in hasn\u2019t been saved.', yes: 'Discard', no: 'Keep it' }) : action();
	for (const event of ['input', 'change']) $('contact-form').addEventListener(event, () => { edited = true; });
	$('notes').addEventListener('input', () => growToFit($('notes')));

	$('save').addEventListener('click', () => {
		const before = editing && data.contacts[editing], c = { ...(before || Contacts.blank()), id: editing || newId() };
		for (const id of TEXT_BOXES) c[id] = $(id).value.trim();
		c.type = typePicked();
		c.birthday = Contacts.toBirthday(c.birthday);
		for (const kind of Object.keys(DETAILS)) c[kind] = readDetails(kind);
		for (const kind of ['groups', 'tags']) c[kind] = readPicks(kind);
		if (c.type === 'organization' && !c.organization) return showProblem('Fill in the organization\u2019s name.', $('organization'));
		if (!Contacts.personName(c) && !c.organization && !c.phones.length && !c.emails.length) return showProblem('Fill in a name, an organization, a phone or an email.', $('first'));
		if (c.birthday === null) { $('more-details').open = true; return showProblem('Write the birthday like 1985-04-12, or 04-12 without the year.', $('birthday')); }
		if (!before || !Contacts.same(before, c)) {
			if (!change([c])) return;
			say(before ? 'Changes saved.' : `Saved ${Contacts.displayName(c)}.`);
		}
		closeForm();
	});
	$('cancel-edit').addEventListener('click', () => leaveForm(closeForm));
	$('delete').addEventListener('click', () => {
		const c = data.contacts[editing];
		if (!c) return;
		let undo;
		askDelete('contact', { name: Contacts.displayName(c), details: c.organization && Contacts.displayName(c) !== c.organization ? c.organization : '', remove: () => { undo = change([], [c.id]); closeForm(); }, restore: () => undo && undo() });
	});

	// ── Organize ─────────────────────────────────────

	const SETS = 20;  // of duplicates, shown at a time
	function renderOrganize() {
		const sets = Contacts.duplicates(data.contacts);
		$('duplicate-count').textContent = sets.length || '';
		$('duplicates').replaceChildren(...(sets.length ? sets.slice(0, SETS).map(set => el('article', { className: 'duplicate' },
			...set.map(c => el('p', {}, el('button', { type: 'button', className: 'link contact-name', textContent: Contacts.displayName(c), onclick: () => openCard(c.id) }),
				el('span', { className: 'muted', textContent: [c.organization, ...c.phones.map(phone => phone.value), ...c.emails.map(email => email.value)].filter(Boolean).join(' · ') }))),
			el('div', { className: 'row' },
				el('button', { type: 'button', textContent: 'Merge', onclick: () => mergeSet(set) }),
				el('button', { type: 'button', textContent: 'Keep separate', onclick: () => separate(set) })))) : [el('p', { className: 'muted', textContent: 'None found.' })]),
		sets.length > SETS && el('p', { className: 'muted', textContent: `And ${sets.length - SETS} more, once these are done.` }) || '');
		for (const [kind, id] of [['groups', 'group-list'], ['tags', 'tag-list']]) {
			const names = tally(kind);
			$(id).replaceChildren(...(names.length ? names.map(([name, n]) => el('div', { className: 'list-item' }, el('span', {}, el('b', { textContent: name }), el('span', { className: 'muted', textContent: ` ${n.toLocaleString('en-CA')}` })),
				el('div', { className: 'item-buttons' }, pencilButton(`Rename ${name}`, () => openLabel(kind, name)), binButton(`Remove ${name}`, () => removeLabel(kind, name, n))))) : [el('p', { className: 'muted', textContent: `No ${kind} yet.` })]));
		}
	}
	function mergeSet(set) {
		if (editing && set.some(c => c.id === editing)) fillForm();  // it's open on Add, and about to change
		const undo = change([set.slice(1).reduce((into, c) => Contacts.merge(into, c, true), set[0])], set.slice(1).map(c => c.id));
		if (undo) say(`Merged ${count(set.length)} into ${Contacts.displayName(set[0])}.`, () => { undo(); say('Back as they were.'); });
	}
	function separate(set) {
		const undo = change(set.map(c => ({ ...c, distinct: [...new Set([...c.distinct, ...set.map(other => other.id).filter(id => id !== c.id)])] })));
		if (undo) say('They won\u2019t be suggested again.', () => { undo(); say('Undone.'); });
	}
	const removeLabel = (kind, name, n) => ask(`Remove the ${KINDS[kind].one} ${name}?`, () => {
		const undo = change(Object.values(data.contacts).filter(c => c[kind].includes(name)).map(c => ({ ...c, [kind]: c[kind].filter(one => one !== name) })));
		if (undo) say(`Removed ${name} from ${count(n)}. `, () => { undo(); say('It\u2019s back.'); });
	}, { text: `${count(n)} will come out of it. The contacts themselves stay.`, yes: 'Remove' });

	// ── Settings ─────────────────────────────────

	const connectionPart = connectionSettings({
		syncer,
		...connection,
		syncing: 'Your contacts are syncing', staying: 'Your contacts stay here',
	});
	$('open-settings').addEventListener('click', () => {
		connectionPart.fill();
		$('settings').showModal();
	});
	$('export').addEventListener('click', () => {
		downloadCsv([Contacts.COLUMNS.map(column => column[0]), ...Contacts.sorted(data.contacts).map(Contacts.row)], `contacts-${today()}.csv`);
	});

	// ── Importing ────────────────────────────────

	const showImport = importer(async files => {
		const cards = [];
		let pictures = 0, unread = 0;
		for (const file of files) {
			if (/\.csv$/i.test(file.name)) return showImport('That\u2019s a CSV. Export your contacts as a vCard file (.vcf) instead. The Guide shows how.');
			if (file.size > 200e6) return showImport('That file is too big to import.');
			let found;
			try { found = VCard.read(await file.text()); } catch (e) { console.error(e); return showImport(`Couldn\u2019t read ${file.name}.`); }
			cards.push(...found.contacts);
			pictures += found.pictures;
			unread += found.unread;
		}
		if (!cards.length) return showImport('No contacts found. Is it a vCard file (.vcf)?');

		// Work out what's new, what fills something in, and what's here already, before changing anything
		const all = { ...data.contacts }, { add, find } = Contacts.finder(all), added = new Set(), filled = new Set();
		for (const card of cards) {
			const here = find(card);
			if (here) {
				const merged = Contacts.merge(here, card);
				if (!Contacts.same(here, merged)) { all[here.id] = merged; add(merged); if (!added.has(here.id)) filled.add(here.id); }
			} else {
				const c = { ...Contacts.blank(), ...card, id: newId() };
				all[c.id] = c;
				add(c);
				added.add(c.id);
			}
		}
		const n = value => value.toLocaleString('en-CA'), already = cards.length - added.size - filled.size;
		const more = [filled.size && `Fills in something missing for ${n(filled.size)} you have.`, already > 0 && `${n(already)} ${already === 1 ? 'is' : 'are'} already here or repeated.`, pictures && `${n(pictures)} had a picture, which isn\u2019t kept.`, unread && `${n(unread)} couldn\u2019t be read.`].filter(Boolean).join(' ');
		if (!added.size && !filled.size) return showImport(`Nothing new. You already have ${cards.length === 1 ? 'this contact' : `all ${n(cards.length)}`}.`, { more: pictures ? 'Pictures aren\u2019t kept.' : '' });
		showImport(added.size ? `Found ${added.size === 1 ? '1 new contact' : `${n(added.size)} new contacts`}.` : 'No new contacts, but there\u2019s something to add.', { more, run() {
			if (!change([...added, ...filled].map(id => all[id]))) return showImport('This device doesn\u2019t have room for that many, so nothing was imported.');
			const sets = Contacts.duplicates(data.contacts).length;
			showImport(added.size ? `Imported ${count(added.size)}.` : 'Added what was missing.', { more: sets ? `${sets === 1 ? '1 set' : `${n(sets)} sets`} of possible duplicates to look at under Organize.` : '' });
		} });
	});

	// ── Starting up ──────────────────────────────

	function renderAll() {
		if (view() === 'list') renderList();
		if (view() === 'organize') renderOrganize();
	}

	fillForm();
	showView();
	showSync();
	sync();
	keepSyncing(syncer, () => data.lastSync);
});
