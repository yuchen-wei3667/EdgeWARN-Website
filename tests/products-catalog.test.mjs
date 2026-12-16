import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// products.ts is data only; read it as source so the test needs no TypeScript loader.
const source = await readFile(new URL('../src/config/products.ts', import.meta.url), 'utf8');
const CATEGORIES = [...source.match(/type ProductCategory = ([^;]+);/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]);

const body = source.slice(source.indexOf('export const PRODUCTS'));
const products = [...body.matchAll(/\{\s*status: '(live|soon)',([\s\S]*?)\n    \},/g)].map(([, status, text]) => {
    const field = name => text.match(new RegExp(`\\b${name}: '((?:[^'\\\\]|\\\\.)*)'`))?.[1];
    return {
        status,
        id: field('id'),
        category: field('category'),
        name: field('name'),
        description: field('description'),
        meta: field('meta'),
        href: field('href'),
        launchIntro: /launchIntro: true/.test(text),
    };
});

test('the catalog lists at least one live product', () => {
    assert.ok(products.some(product => product.status === 'live'));
});

test('ids are unique kebab-case', () => {
    const ids = products.map(product => product.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, /^[a-z]+(-[a-z]+)*$/);
});

test('categories come from the fixed list, one word, sentence case', () => {
    assert.deepEqual(CATEGORIES, ['Visualization', 'Forecast', 'Reference']);
    for (const { category } of products) {
        assert.ok(CATEGORIES.includes(category), category);
        assert.ok(category.length <= 14);
    }
});

test('copy stays within the length rules', () => {
    for (const product of products) {
        assert.ok(product.name.length <= 28, `${product.id} name`);
        assert.ok(product.description.length <= 140, `${product.id} description`);
        const sentences = product.description.split(/(?<=[.!?])\s+/).filter(Boolean);
        assert.ok(sentences.length <= 2, `${product.id} sentences`);
        assert.doesNotMatch(product.name, /^EdgeWARN/);
        if (product.status === 'live') assert.ok(product.meta.length <= 24, `${product.id} meta`);
    }
});

test('live products link inside the site; soon products have no link', () => {
    for (const product of products) {
        if (product.status === 'live') assert.match(product.href, /^\//);
        else {
            assert.equal(product.href, undefined);
            assert.equal(product.meta, undefined);
        }
    }
});

test('only live products play the map intro', () => {
    for (const product of products) {
        if (product.launchIntro) assert.equal(product.status, 'live');
    }
});
