import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');

test('the model field layer is added once the style is parsed, not after the whole basemap has loaded', () => {
    const hook = source('components/Map/maplibre/useModelFieldLayer.ts');
    const add = hook.slice(hook.indexOf('const add = () => {'), hook.indexOf('add();'));
    assert.ok(add.length > 0, 'the add function is found');
    assert.doesNotMatch(add, /isStyleLoaded\(\)/, 'isStyleLoaded() waits for every basemap tile, glyph and sprite');
    assert.match(hook, /map\.on\('style\.load', add\)/);
    assert.match(hook, /map\.off\('style\.load', add\)/);
});

test('the /models page loads its viewer without Suspense, so React does not hold back its first commit', () => {
    const page = source('app/models/page.tsx');
    assert.doesNotMatch(page, /from 'next\/dynamic'/);
    assert.doesNotMatch(page, /<Suspense|\blazy\(/);
    assert.match(page, /import\('@\/components\/ModelViewer\/ModelViewer'\)/);
});

test('a map makes its first attempt to start at once, not after a fixed delay', () => {
    const hook = source('components/Map/maplibre/useMapLibreMapInstance.ts');
    assert.doesNotMatch(hook, /setTimeout\(tryInit, 100\)/);
    assert.match(hook, /\n\s*tryInit\(\);\n/);
});
