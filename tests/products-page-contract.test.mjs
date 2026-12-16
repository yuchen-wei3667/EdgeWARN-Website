import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('the page sets its title and description and renders one h1', async () => {
    const page = await read('src/app/products/page.tsx');
    assert.doesNotMatch(page, /'use client'/);
    assert.match(page, /export const metadata = pageMetadata\('\/products'\)/);
    assert.match(await read('src/config/site.ts'), /'\/products': \{\s*title: 'Advanced Products — EdgeWARN',\s*description: /);
    assert.equal((page.match(/<h1\b/g) ?? []).length, 1);
    assert.match(page, />Select product<\/h1>/);
});

test('the skip link targets the main landmark, and the nav sits in a banner', async () => {
    const page = await read('src/app/products/page.tsx');
    const target = page.match(/href="#([\w-]+)"/)[1];
    assert.match(page, new RegExp(`<main id="${target}"`));
    assert.match(page, /<header>\s*<SiteNav \/>\s*<\/header>/);
});

test('a live card is a named, described link; a soon card is plain text', async () => {
    const card = await read('src/components/Products/ProductCard.tsx');
    assert.match(card, /aria-labelledby=\{titleId\}/);
    assert.match(card, /aria-describedby=\{descId\}/);
    const soon = card.slice(card.indexOf("product.status === 'soon'"), card.indexOf('return (\n        <Link'));
    assert.doesNotMatch(soon, /href|tabIndex|role=/);
});

test('the map intro is marked only for products that ask for it', async () => {
    const card = await read('src/components/Products/ProductCard.tsx');
    assert.match(card, /if \(product\.launchIntro\) markHomeToMapTransition\(\)/);
    assert.equal((card.match(/markHomeToMapTransition\(\)/g) ?? []).length, 1);
});

test('the nav marks the current page and has no map launch left', async () => {
    const nav = await read('src/components/Homepage/HomepageNav.tsx');
    assert.match(nav, /aria-current=\{pathname === href \? 'page' : undefined\}/);
    assert.doesNotMatch(await read('src/utils/navigation/mapLaunchTransition.ts'), /EXIT_DURATION/);
});
