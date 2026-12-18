// Writes THIRD_PARTY_NOTICES.txt from the licence files of everything that ends
// up in the built app. Re-run after changing dependencies:
// `node scripts/generate-notices.mjs`. A new shipped package must be added here.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

// Where a package offers a choice of licence, the second entry is the one used.
const PACKAGES = [
  ['body-muscles'],
  ['svelte'],
  ['esm-env'],
  ['pouchdb-browser'],
  ['pouchdb-find'],
  ['pouchdb-abstract-mapreduce'],
  ['pouchdb-binary-utils'],
  ['pouchdb-collate'],
  ['pouchdb-errors'],
  ['pouchdb-fetch'],
  ['pouchdb-mapreduce-utils'],
  ['pouchdb-md5'],
  ['pouchdb-selector-core'],
  ['pouchdb-utils'],
  ['spark-md5'],
  ['uuid'],
  ['vuvuzela'],
  ['dompurify', 'Apache-2.0'],
  ['qrcode'],
  ['dijkstrajs'],
  ['snarkdown'],
  ['events'],
  ['workbox-core'],
  ['workbox-precaching'],
  ['workbox-routing'],
  ['workbox-strategies'],
  ['vite-plugin-pwa'],
  ['vite'],
];

const entries = new Map(); // licence text -> package headings
for (const [name, chosen] of PACKAGES) {
  const dir = new URL(`../node_modules/${name}/`, import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8'));
  const read = (file) => readFileSync(new URL(file, dir), 'utf8').replace(/\r\n/g, '\n').trim();
  const files = readdirSync(dir);
  const licenceFile = files.find((f) => /^licen[cs]e(\.md|\.txt)?$/i.test(f));
  if (!licenceFile) throw new Error(`${name}: no licence file`);
  // Vite's file also lists its own build-time dependencies, which don't ship.
  let text = read(licenceFile).split('# Licenses of bundled dependencies')[0].trim();
  const notice = files.find((f) => /^notice/i.test(f));
  if (notice) text = `NOTICE:\n${read(notice)}\n\n${text}`;
  const heading = `${name} ${pkg.version} (${chosen ?? pkg.license})`;
  entries.set(text, [...(entries.get(text) ?? []), heading]);
}

const rule = '='.repeat(72);
const body = [...entries].map(([text, headings]) => `${rule}\n${headings.join('\n')}\n${rule}\n\n${text}\n`);
writeFileSync(
  new URL('../THIRD_PARTY_NOTICES.txt', import.meta.url),
  `Third-party software included in the built app.\n\n${body.join('\n')}`,
);
console.log(`THIRD_PARTY_NOTICES.txt: ${PACKAGES.length} packages`);
