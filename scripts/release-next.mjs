// Starts the next release: `npm run release:next 1.1.0`.
//
// 1. Moves the current CHANGELOG.md to content/releases/<its version>.md (the archive).
// 2. Writes a fresh CHANGELOG.md for the new version, dated today, with no changes yet.
// 3. Sets package.json (and the lockfile) to the new version.
//
// Then write the new notes in CHANGELOG.md. `npm test` fails until the headline and at least one change are in.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASE_HEADLINE_STUB, compareVersions, isVersion, parseReleaseNote } from '../src/utils/releases/releaseNotes.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const changelog = path.join(root, 'CHANGELOG.md');
const next = process.argv[2];

const die = (message) => {
  console.error(`release:next: ${message}`);
  process.exit(1);
};

if (!next || !isVersion(next)) die('give the new version as MAJOR.MINOR.PATCH, for example `npm run release:next 1.1.0`');
const current = parseReleaseNote(readFileSync(changelog, 'utf8'), 'CHANGELOG.md');
if (compareVersions(next, current.version) <= 0) die(`${next} is not newer than the current ${current.version}`);
const archived = path.join(root, 'content', 'releases', `${current.version}.md`);
if (existsSync(archived)) die(`${path.relative(root, archived)} already exists`);

renameSync(changelog, archived);
const today = new Date().toISOString().slice(0, 10);
writeFileSync(changelog, `---
version: ${next}
date: ${today}
headline: ${RELEASE_HEADLINE_STUB}
---

<!--
This file holds the current version's notes only. Older versions live in content/releases/<version>.md.
Start the next version with \`npm run release:next <version>\`; see CONTRIBUTING.md, "Release notes".
Each line: - [pages] What changed, in plain words. Pages: map, models, dashboard.
-->

## New

## Improved

## Fixed
`);
execFileSync('npm', ['version', next, '--no-git-tag-version'], { cwd: root, stdio: 'inherit' });
console.log(`Archived ${current.version} to ${path.relative(root, archived)}. Write the ${next} notes in CHANGELOG.md.`);
