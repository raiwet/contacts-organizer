# Contacts Organizer

An archive of contacts that isn't tied to Apple or Google: import vCards, sort people into groups and tags, merge duplicates, and download vCards again. Saves on the device first, then to its own Google Sheet. Pictures aren't kept.

Live at **[raiwet.ca/contacts-organizer](https://raiwet.ca/contacts-organizer/)**, served by GitHub Pages from `docs/`.

## Before relying on it

- **Pictures aren't kept.**
- **Merging goes by name plus a shared phone or email,** so check the matches: family members can share a number.
- **vCards differ from app to app.** Some apps ignore groups and tags, or put unusual fields somewhere else. Try a few before replacing a whole address book, and keep the original export.
- **It holds other people's details.** Be careful about who can open the Sheet.
- **What's only on the device can be lost.** An iPhone's or iPad's browser can erase it after about a week without a visit, unless the tool's on the Home Screen, which keeps a separate copy of its own. Connect a Sheet, or save a backup.
- **Anyone with the Sheet's address and key, or its connection link, can read and change what's in it.** Treat them like a password.

## Files

| File | What it is |
| --- | --- |
| `docs/index.html` | The page |
| `docs/assets/css/style.css` | This tool's own styles |
| `docs/assets/js/vcard.js` | Reading and writing vCard files |
| `docs/assets/js/contacts.js` | Contacts as data: Sheet rows, matching, duplicates and merging |
| `docs/assets/js/app.js` | The page itself |
| `docs/assets/svg/icon.svg`, `docs/assets/png/icon.png` | Its icon (the PNG is for home screens) |

## Shared files

It also loads files shared by all the tools from the main site (raiwet.github.io), by
dated release. This one uses **2026-12-25-2**:

- `/projects/assets/css/2026-12-25-2/tool.css` and `scroll.css`: the base look and scroll bars
- `/projects/assets/js/2026-12-25-2/look.js`: the site's look when opened from raiwet.ca
- `/projects/assets/js/2026-12-25-2/sheet-script.gs`: the script its Google Sheet runs

To move it to a newer release, change `2026-12-25-2` in `docs/index.html` and check the
tool still looks and works right. Details are in the main site's
`docs/projects/assets/js/README.md`.

Your data is saved in the browser on raiwet.ca, so it isn't affected by which repo
serves the page.

## Tests

The tests check that it opens without errors, saves on the device (in the browser's database), syncs to a Sheet and on to a second device, restores from a backup and an earlier copy, and works offline. They run on GitHub after every push.

To run them on your own computer (needs Node):

```
cd tests
git clone https://github.com/raiwet/raiwet.github.io .site
npm ci
npx playwright install chromium
npx playwright test
```
