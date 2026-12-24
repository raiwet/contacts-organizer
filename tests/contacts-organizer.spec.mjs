// The Contacts Organizer's tests
import { readFile } from 'node:fs/promises';
import { test, expect, trackerTests, stored, sheet, connect, contrast } from './.site/tests/kit/common.mjs';

const all = async page => Object.values((await stored(page, 'contacts-organizer'))?.contacts || {});
const lastNames = async page => (await all(page)).map(c => c.last);
async function add(page, last, { first = '', phone = '', email = '', group = '' } = {}) {
	await page.click('label:has(input[value="add"])');
	await page.fill('#first', first);
	await page.fill('#last', last);
	if (phone) await page.fill('#phones input', phone);
	if (email) await page.fill('#emails input', email);
	if (group) await page.fill('#groups .new-label', group);
	await page.click('#save');
	await expect(page.locator('#view-list')).toBeVisible();
}
const card = (...lines) => ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD', ''].join('\r\n');
async function bringIn(page, text, said, go = true) {
	await page.click('#open-settings');
	await page.setInputFiles('#import-file', { name: 'contacts.vcf', mimeType: 'text/vcard', buffer: Buffer.from(text) });
	await expect(page.locator('#import-text')).toContainText(said);
	const more = await page.textContent('#import-more');
	if (go) { await page.click('#import-go'); await expect(page.locator('#import-text')).toContainText(/Imported|Added/); }
	await page.click('#import-dialog [data-close]');
	await page.click('#settings [data-close]');
	return more;
}
async function downloaded(page, button) {
	const [file] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
	return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') };
}
const tab = (page, name) => page.click(`label:has(input[value="${name}"])`);

trackerTests({ name: 'Contacts Organizer', store: 'contacts-organizer', backup: 'safety', add, labels: lastNames });

// An iPhone's card: its own labels, a birthday with no year, a detail with no box here, a picture, and a group card
const IPHONE = card('PRODID:-//Apple Inc.//iPhone OS 26.1//EN', 'N:Tremblay;Zoé;;;', 'FN:Zoé Tremblay', 'ORG:Acme\\, Inc.;', 'item1.TEL;type=pref:+1 306 555 0100', 'item1.X-ABLabel:Truck', 'TEL;type=CELL;type=VOICE;type=pref:(306) 555-0101',
	'item2.ADR;type=HOME;type=pref:;;12 Main St;Regina;SK;S4P 0A1;Canada', 'item2.X-ABADR:ca', 'BDAY;X-APPLE-OMIT-YEAR=1604;value=date:1604-04-12', 'NICKNAME:Zed', 'NOTE:One\\nTwo\\; three', 'PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQ', ' SkZJRg', 'UID:abc-1')
	+ card('N:Crew;;;;', 'FN:Crew', 'X-ADDRESSBOOKSERVER-KIND:group', 'X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:abc-1');

test('a vCard comes in and goes back out with nothing lost', async ({ page }) => {
	await page.goto('./');
	expect(await bringIn(page, IPHONE, 'Found 1 new contact')).toContain('1 had a picture');
	const [c] = await all(page);
	expect(c).toMatchObject({ first: 'Zoé', last: 'Tremblay', organization: 'Acme, Inc.', birthday: '--04-12', groups: ['Crew'], extras: ['NICKNAME:Zed'], notes: 'One\nTwo; three' });
	expect(c.phones).toEqual([{ label: 'Truck', value: '+1 306 555 0100' }, { label: 'Mobile', value: '(306) 555-0101' }]);
	expect(c.addresses[0]).toEqual({ label: 'Home', street: '12 Main St', city: 'Regina', region: 'SK', postal: 'S4P 0A1', country: 'Canada' });
	const { text } = await downloaded(page, '#download-shown');
	for (const line of ['UID:abc-1', 'N:Tremblay;Zoé;;;', 'ORG:Acme\\, Inc.', 'X-ABLabel:Truck', 'TEL;TYPE=CELL:(306) 555-0101', 'BDAY;X-APPLE-OMIT-YEAR=1604;VALUE=date:1604-04-12', 'NOTE:One\\nTwo\\; three', 'CATEGORIES:Crew', 'NICKNAME:Zed']) expect(text).toContain(line + '\r\n');
	expect(text).not.toContain('PHOTO');
});

test('Android\u2019s older vCards read properly', async ({ page }) => {
	await page.goto('./');
	await bringIn(page, 'BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Dub=C3=A9;Ren=C3=A9e;;;\nTEL;CELL;PREF:3065550111\nNOTE;ENCODING=QUOTED-PRINTABLE:first=0D=0Asecond goes =\non\nEND:VCARD\n', 'Found 1');
	expect((await all(page))[0]).toMatchObject({ first: 'Renée', last: 'Dubé', phones: [{ label: 'Mobile', value: '3065550111' }], notes: 'first\nsecond goes on' });
});

test('importing again adds only what\u2019s missing, and replaces nothing', async ({ page }) => {
	await page.goto('./');
	await add(page, 'Ng', { first: 'Sam', phone: '(306) 555-0100' });
	await bringIn(page, card('N:Ng;Sam;;;', 'TEL;TYPE=WORK:+1 306-555-0100', 'EMAIL:sam@example.com'), 'something to add');
	const [c] = await all(page);
	expect(c.phones).toEqual([{ label: 'Mobile', value: '(306) 555-0100' }]);
	expect(c.emails).toEqual([{ label: '', value: 'sam@example.com' }]);
	await bringIn(page, card('N:Ng;Sam;;;', 'TEL;TYPE=WORK:+1 306-555-0100', 'EMAIL:sam@example.com'), 'Nothing new', false);
	await bringIn(page, card('N:Ng;Sam;;;', 'TEL:+1 780 555 0199'), 'Found 1 new');  // same name, nothing in common: maybe someone else
	expect(await all(page)).toHaveLength(2);
});

test('finds people by name, by number however it\u2019s spaced, and by group', async ({ page }) => {
	await page.goto('./');
	await add(page, 'Dubé', { phone: '306.555.0111', group: 'Drillers' });
	await add(page, 'Smith', { group: 'drillers' });  // the same group, whatever its capitals
	await add(page, 'Jones');
	for (const [search, found] of [['dube', ['Dubé']], ['(306) 555', ['Dubé']], ['zzz', []]]) {
		await page.fill('#search', search);
		await expect(page.locator('#contacts .contact-name')).toHaveText(found);
	}
	await page.fill('#search', '');
	await page.selectOption('#filter-group', '=Drillers');
	await expect(page.locator('#contacts .contact-name')).toHaveText(['Dubé', 'Smith']);
	const { name, text } = await downloaded(page, '#download-shown');
	expect(name).toBe('drillers.vcf');
	expect(text.match(/BEGIN:VCARD/g)).toHaveLength(2);
});

test('many at once: a group, then deleted and undone', async ({ page }) => {
	await page.goto('./');
	for (const name of ['Alpha', 'Beta', 'Gamma']) await add(page, name);
	await page.click('#select-start');
	await page.click('label.contact:has-text("Alpha")');
	await page.click('label.contact:has-text("Beta")');
	await page.click('#selected-group');
	await page.fill('#label-name', 'Crew, A');  // no commas: they separate groups in the Sheet
	await page.click('#label-save');
	expect((await all(page)).filter(c => c.groups.includes('Crew A'))).toHaveLength(2);
	await page.click('#selected-delete');
	await page.click('#ask-yes');
	expect(await lastNames(page)).toEqual(['Gamma']);
	await page.click('#toast-undo');
	expect((await lastNames(page)).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
});

test('merging duplicates keeps everything, and a shared home phone isn\u2019t a duplicate', async ({ page }) => {
	await page.goto('./');
	await bringIn(page, card('N:Roy;Ann;;;', 'TITLE:Geologist', 'TEL:3065550100', 'EMAIL:ann@example.com') + card('N:Roy;Ann;;;', 'TITLE:Manager', 'TEL:7805550100') + card('N:Roy;Bill;;;', 'TEL:3065550100'), 'Found 3');
	await tab(page, 'organize');
	await expect(page.locator('.duplicate')).toHaveCount(1);
	await page.click('.duplicate button:text-is("Merge")');
	const ann = (await all(page)).find(c => c.first === 'Ann');
	expect(await all(page)).toHaveLength(2);
	expect(ann.phones).toHaveLength(2);
	expect(ann.title).toBe('Geologist');
	expect(ann.notes).toContain('Job title: Manager');
	await page.click('#toast-undo');
	expect(await all(page)).toHaveLength(3);
	await page.click('.duplicate button:text-is("Keep separate")');
	await expect(page.locator('.duplicate')).toHaveCount(0);
});

test('people and organizations are told apart, and can be shown on their own', async ({ page }) => {
	await page.goto('./');
	await bringIn(page, card('N:Roy;Ann;;;', 'ORG:Drill Co', 'EMAIL:info@example.com') + card('N:;;;;', 'FN:Drill Co', 'ORG:Drill Co', 'EMAIL:info@example.com') + card('N:Smith;Jo;;;', 'ORG:Smith Assays', 'X-ABShowAs:COMPANY'), 'Found 3');
	await expect(page.locator('#contacts .contact-name')).toHaveText(['Drill Co', 'Ann Roy', 'Smith Assays']);
	await expect(page.locator('#filter-type')).toHaveText(/People\s*1\s*Organizations\s*2/);
	await expect(page.locator('#contacts [aria-label="Organization"]')).toHaveCount(2);
	await page.click('label:has([name="filter-type"][value="organization"])');
	await expect(page.locator('#contacts .contact-name')).toHaveText(['Drill Co', 'Smith Assays']);
	const { name, text } = await downloaded(page, '#download-shown');
	expect(name).toBe('organizations.vcf');
	expect(text.match(/X-ABShowAs:COMPANY/g)).toHaveLength(2);
	await page.click('label:has([name="filter-type"][value="person"])');
	await expect(page.locator('#contacts .contact-name')).toHaveText(['Ann Roy']);
	await page.reload();  // remembered
	await expect(page.locator('#contacts .contact-name')).toHaveText(['Ann Roy']);
	await page.click('label:has([name="filter-type"][value="person"])');  // again: everyone
	await expect(page.locator('#contacts .contact-name')).toHaveCount(3);
	await page.reload();  // and that's remembered too
	await expect(page.locator('#contacts .contact-name')).toHaveCount(3);
	await tab(page, 'organize');
	await expect(page.locator('.duplicate')).toHaveCount(0);  // someone at an organization isn't the organization

	await tab(page, 'add');
	await page.click('label:has([name="type"][value="organization"])');
	await expect(page.locator('#first')).toBeHidden();
	await page.click('#save');
	await expect(page.locator('#contact-status')).toContainText('organization');
	await page.fill('#organization', 'Core Boxes');
	await page.click('#save');
	expect((await all(page)).find(c => c.organization === 'Core Boxes').type).toBe('organization');
});

test('the box for a new group can be seen', async ({ page }) => {
	await page.goto('./');
	await tab(page, 'add');
	for (const kind of ['groups', 'tags']) await expect(page.locator(`#${kind} .new-label`)).toHaveCSS('opacity', '1');
});

test('removing a group asks first, and keeps its contacts', async ({ page }) => {
	await page.goto('./');
	await add(page, 'One', { group: 'Crew' });
	await tab(page, 'organize');
	await page.click('[aria-label="Remove Crew"]');
	await page.click('#ask-yes');
	expect((await all(page)).map(c => [c.last, c.groups])).toEqual([['One', []]]);
	await page.click('#toast-undo');
	expect((await all(page))[0].groups).toEqual(['Crew']);
});

test('renaming a group onto another joins them', async ({ page }) => {
	await page.goto('./');
	await add(page, 'One', { group: 'Crew' });
	await add(page, 'Two', { group: 'Team' });
	await tab(page, 'organize');
	await page.click('[aria-label="Rename Team"]');
	await page.fill('#label-name', 'crew');
	await page.click('#label-save');
	expect((await all(page)).map(c => c.groups)).toEqual([['Crew'], ['Crew']]);
});

test('everything survives the Sheet, and a big import and delete are one request each', async ({ page, device }) => {
	await sheet.reset();
	const key = await sheet.key(), sent = [];
	page.on('request', request => { if (request.method() === 'POST') sent.push(JSON.parse(request.postData()).ops); });
	await page.goto('./');
	await connect(page, key);
	const many = Array.from({ length: 1500 }, (_, i) => card(`N:Person ${i};Test;;;`, `TEL;TYPE=CELL:+1 306 ${String(5550000 + i)}`)).join('');
	await bringIn(page, IPHONE + many, 'Found 1,501');
	await expect.poll(async () => (await stored(page, 'contacts-organizer')).queue.length, { timeout: 20000 }).toBe(0);
	expect(sent.filter(ops => ops.length).map(ops => ops.map(op => op.rows.length))).toEqual([[1501]]);
	const other = await device();
	await other.goto('./');
	await connect(other, key);
	const plain = list => list.map(({ updated, logged, ...c }) => c).sort((a, b) => a.id.localeCompare(b.id));
	expect(plain(await all(other))).toEqual(plain(await all(page)));

	sent.length = 0;
	await page.fill('#search', 'Person');
	await page.click('#select-start');
	await page.click('#select-all');
	await expect(page.locator('#selected-count')).toHaveText('1,500 selected');
	await page.click('#selected-delete');
	await page.click('#ask-yes');
	await expect.poll(async () => (await stored(page, 'contacts-organizer')).queue.length, { timeout: 20000 }).toBe(0);
	expect(sent.filter(ops => ops.length).map(ops => ops.map(op => op.ids.length))).toEqual([[1500]]);
	expect((await sheet.dump()).Contacts).toHaveLength(2);  // the headings, and Zoé
});

test('a website that isn\u2019t one is never a link', async ({ page }) => {
	await page.goto('./');
	await bringIn(page, card('N:Link;;;;', 'URL:javascript:alert(1)'), 'Found 1');
	await page.click('.contact-name');
	await expect(page.locator('#card-body')).toContainText('javascript:alert(1)');
	await expect(page.locator('#card-body a')).toHaveCount(0);
});

test('the counts are smaller than the words, a different colour, and easy to read in every colour of the day', async ({ page }) => {
	await page.goto('./', { referer: new URL('/projects/', test.info().project.use.baseURL).href });
	await add(page, 'Roy');
	await page.click('label:has([name="filter-type"][value="organization"])');  // one pill of each kind
	await page.mouse.move(0, 0);
	// The pill's own background, put behind the number for the measuring
	const measure = id => page.evaluate(id => { const count = document.getElementById(id); count.style.backgroundColor = getComputedStyle(count.parentElement).backgroundColor; }, id).then(() => contrast(page, id));
	const look = await page.evaluate(() => { const count = document.getElementById('person-count'), [a, b] = [getComputedStyle(count), getComputedStyle(count.parentElement)]; return [a.color !== b.color, parseFloat(a.fontSize) < parseFloat(b.fontSize)]; });
	expect(look).toEqual([true, true]);
	// Sitting on the same line: something with no height, put in each, lands at the same place
	const [word, number] = await page.evaluate(() => { const count = document.getElementById('person-count'); return [count.parentElement, count].map(e => { const mark = document.createElement('i'); mark.style.display = 'inline-block'; e.append(mark); const y = mark.getBoundingClientRect().bottom; mark.remove(); return y; }); });
	expect(Math.abs(word - number)).toBeLessThan(0.5);
	const schemes = [...new Set([...(await readFile('.site/docs/assets/css/schemes.css', 'utf8')).matchAll(/data-scheme="([\w-]+)"/g)].map(match => match[1]))];
	for (const colorScheme of ['light', 'dark']) {
		await page.emulateMedia({ colorScheme });
		for (const scheme of schemes) {
			await page.evaluate(scheme => { document.documentElement.dataset.scheme = scheme; }, scheme);
			for (const id of ['person-count', 'organization-count']) expect.soft(await measure(id), `${id}, ${scheme}, ${colorScheme}`).toBeGreaterThanOrEqual(4.5);
		}
	}
});
