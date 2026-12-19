import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
    RELEASE_HEADLINE_STUB,
    compareVersions,
    groupByKind,
    lookedAfterDismiss,
    parseReleaseNote,
    releasesForRoute,
    unseenReleases,
} from '../src/utils/releases/releaseNotes.ts';

// Release notes: CHANGELOG.md is the current version only, content/releases/<version>.md every older one. The
// "What's new" modal shows each page the versions missing from that page's versionsLooked list.

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const pkg = JSON.parse(read('package.json'));
const archiveNames = readdirSync(new URL('../content/releases/', import.meta.url)).filter((name) => name !== 'README.md');

test('CHANGELOG.md is the current version, written', () => {
    const current = parseReleaseNote(read('CHANGELOG.md'), 'CHANGELOG.md');
    assert.equal(current.version, pkg.version, 'CHANGELOG.md and package.json name different versions');
    assert.notEqual(current.headline, RELEASE_HEADLINE_STUB, 'write the headline in CHANGELOG.md');
    assert.ok(current.changes.length > 0, 'CHANGELOG.md lists no changes');
});

test('every archived release parses, is named for its version and is older than the current one', () => {
    for (const name of archiveNames) {
        assert.match(name, /^\d+\.\d+\.\d+\.md$/, `content/releases/${name} is not named <version>.md`);
        const release = parseReleaseNote(read(`content/releases/${name}`), name);
        assert.equal(`${release.version}.md`, name);
        assert.ok(compareVersions(release.version, pkg.version) < 0, `${name} is not older than ${pkg.version}`);
        assert.ok(release.changes.length > 0, `${name} lists no changes`);
    }
});

const note = (version, routes = ['map']) => ({
    version,
    date: '2026-12-18',
    headline: `Release ${version}`,
    changes: [{ kind: 'new', routes, text: `Change in ${version}.` }],
});

test('the parser reads sections, page tags and comments, and refuses what it cannot place', () => {
    const parsed = parseReleaseNote(`---
version: 1.2.3
date: 2026-12-18
headline: A headline
---
<!-- a note
over lines -->
## New
- [map, models] One.
## Fixed
- [dashboard] Two.
`);
    assert.deepEqual(parsed, {
        version: '1.2.3',
        date: '2026-12-18',
        headline: 'A headline',
        changes: [
            { kind: 'new', routes: ['map', 'models'], text: 'One.' },
            { kind: 'fixed', routes: ['dashboard'], text: 'Two.' },
        ],
    });
    const head = '---\nversion: 1.0.0\ndate: 2026-12-18\nheadline: H\n---\n';
    assert.throws(() => parseReleaseNote(`${head}## New\n- [homepage] X.`), /unknown page "homepage"/);
    assert.throws(() => parseReleaseNote(`${head}- [map] X.`), /above the first ## section/);
    assert.throws(() => parseReleaseNote(`${head}## Removed\n- [map] X.`), /unknown section/);
    assert.throws(() => parseReleaseNote(head.replace('1.0.0', 'v1')), /MAJOR.MINOR.PATCH/);
});

const HEAD = '---\nversion: 1.0.0\ndate: 2026-12-18\nheadline: H\n---\n';

test('a section named like an Object.prototype member is unknown', () => {
    for (const name of ['constructor', '__proto__']) {
        assert.throws(() => parseReleaseNote(`${HEAD}## ${name}\n- [map] X.`), /unknown section/);
    }
});

test('a comment never hides a change', () => {
    const texts = (body) => parseReleaseNote(`${HEAD}## New\n${body}`).changes.map((change) => change.text);
    assert.deepEqual(texts('<!-- one line -->\n- [map] A.\n  <!-- two\n- [map] hidden on purpose\nlines -->\n- [map] B.'), ['A.', 'B.']);
    assert.throws(() => texts('- [map] Write <!-- here.\n- [map] Lost.\n- [map] Ends --> here.'), /opens a comment/);
    assert.throws(() => texts('- [map] A. <!-- TODO -->'), /opens a comment/);
    assert.throws(() => texts('<!-- never closed\n- [map] Lost.\n<!-- closed -->'), /opens a comment/);
});

test('a date must exist on the calendar', () => {
    const on = (date) => parseReleaseNote(HEAD.replace('2026-12-18', date)).date;
    assert.equal(on('2028-02-29'), '2028-02-29');
    for (const date of ['2026-02-30', '2026-02-29', '2026-13-01']) assert.throws(() => on(date), /is not a YYYY-MM-DD day/);
});

test('a quoted headline loses its quotes, and only those', () => {
    const headline = (text) => parseReleaseNote(HEAD.replace('headline: H', `headline: ${text}`)).headline;
    assert.equal(headline('"Radar: now faster"'), 'Radar: now faster');
    assert.equal(headline("'Radar'"), 'Radar');
    assert.equal(headline('"Split" and "Compare"'), '"Split" and "Compare"');
    assert.equal(headline("What's new"), "What's new");
    assert.throws(() => headline('""'), /headline is missing/);
});

test('invisible, direction and stacked characters are refused, real scripts and emoji are not', () => {
    const change = (text) => parseReleaseNote(`${HEAD}## New\n- [map] ${text}`).changes[0].text;
    const headline = (text) => parseReleaseNote(HEAD.replace('headline: H', `headline: ${text}`)).headline;
    for (const bad of ['\u200B', 'Open \u202Egnp.exe', 'a\u2066b', 'a\0b', `Z${'\u0301'.repeat(5)}`]) {
        assert.throws(() => change(bad), /invisible, direction or stacked character/, JSON.stringify(bad));
        assert.throws(() => headline(bad), /invisible, direction or stacked character/, JSON.stringify(bad));
    }
    assert.throws(() => change('ab\u200B'), /U\+200B at position 3/);
    const vietnamese = 'Đặng Thị Ngọc Hân';
    for (const good of [vietnamese, vietnamese.normalize('NFD'), 'تعرض الخريطة أحدث صور الرادار', '地図は最新です', '👩🏽‍💻 ❤️ Emoji']) {
        assert.equal(change(good), good);
        assert.equal(headline(good), good);
    }
});

test('changes group once per kind, with each line counted across the groups', () => {
    const change = (kind, text) => ({ kind, routes: ['map'], text });
    assert.deepEqual(groupByKind([change('new', 'A'), change('fixed', 'B'), change('new', 'C')]), [
        { kind: 'new', start: 0, texts: ['A', 'C'] },
        { kind: 'fixed', start: 2, texts: ['B'] },
    ]);
});

test('versions order by number, not by text', () => {
    assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
    assert.ok(compareVersions('1.0.2', '1.0.10') < 0);
    assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
});

test('a page gets only its own changes, newest first, capped', () => {
    const releases = [note('1.0.0', ['map', 'models']), note('1.2.0', ['models']), note('1.1.0', ['dashboard']), note('1.10.0', ['map'])];
    assert.deepEqual(releasesForRoute(releases, 'map', 5).map((r) => r.version), ['1.10.0', '1.0.0']);
    assert.deepEqual(releasesForRoute(releases, 'models', 1).map((r) => r.version), ['1.2.0']);
    assert.equal(releasesForRoute(releases, 'dashboard', 5)[0].changes.length, 1);
});

test('versionsLooked: unseen versions show, all looked shows nothing, a first visit shows the newest only', () => {
    const releases = [note('1.2.0'), note('1.1.0'), note('1.0.0')];
    assert.deepEqual(unseenReleases(releases, ['1.0.0']).map((r) => r.version), ['1.2.0', '1.1.0']);
    assert.deepEqual(unseenReleases(releases, ['1.0.0', '1.1.0', '1.2.0']), []);
    assert.deepEqual(unseenReleases(releases, null).map((r) => r.version), ['1.2.0']);
});

test('dismissing appends every version shown; a first visit records the older ones too', () => {
    const releases = [note('1.2.0'), note('1.1.0'), note('1.0.0')];
    assert.deepEqual(lookedAfterDismiss(releases, ['1.0.0']), ['1.0.0', '1.2.0', '1.1.0']);
    const first = lookedAfterDismiss(releases, null);
    assert.deepEqual([...first].sort(), ['1.0.0', '1.1.0', '1.2.0']);
    assert.deepEqual(unseenReleases(releases, first), []);
    assert.deepEqual(lookedAfterDismiss(releases, ['0.9.0', '1.0.0', '1.1.0', '1.2.0']), ['0.9.0', '1.0.0', '1.1.0', '1.2.0']);
});
