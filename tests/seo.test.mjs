import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import robots from '../src/app/robots.ts';
import sitemap from '../src/app/sitemap.ts';
import { SITE_PAGES, SITE_URL } from '../src/config/site.ts';

const read = path => readFile(new URL(`../src/app/${path}`, import.meta.url), 'utf8');

test('the sitemap lists each public page once, on the production origin', () => {
    const urls = sitemap().map(entry => entry.url);
    assert.equal(new Set(urls).size, Object.keys(SITE_PAGES).length);
    assert.ok(urls.includes(`${SITE_URL}/`));
    assert.ok(urls.every(url => url.startsWith(`${SITE_URL}/`)));
});

test('robots points at the sitemap and blocks nothing the sitemap lists', () => {
    const { rules, sitemap: map } = robots();
    assert.equal(map, `${SITE_URL}/sitemap.xml`);
    for (const path of Object.keys(SITE_PAGES)) {
        assert.ok(!rules.disallow.some(prefix => path.startsWith(prefix)), path);
    }
});

test('every listed page declares its own metadata and canonical', async () => {
    for (const path of Object.keys(SITE_PAGES)) {
        const dir = path === '/' ? '' : `${path.slice(1)}/`;
        // The root layout is shared by every route, so the homepage's canonical lives in its page.
        const sources = await Promise.all(['page.tsx', 'layout.tsx'].map(file => (path === '/' && file === 'layout.tsx' ? '' : read(dir + file).catch(() => ''))));
        assert.ok(sources.join('').includes(`pageMetadata(`), path);
        assert.match(sources.join(''), new RegExp(`pageMetadata\\(["']${path}["']\\)`), path);
    }
});
