import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The 404 and documentation pages: one token block each, no raw values, no width breakpoints.
const PAGES = [
  { prefix: '--nf-', css: 'src/app/not-found.module.css', tsx: ['src/app/NotFoundView.tsx'] },
  { prefix: '--doc-', css: 'src/app/documentation/documentation.module.css', tsx: ['src/app/documentation/page.tsx', 'src/app/documentation/DocsBody.tsx'] },
];
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ALLOWED_QUERIES = new Set([
  '(prefers-reduced-motion: reduce)',
  '(prefers-reduced-transparency: reduce)',
  '(forced-colors: active)',
  '(hover: hover) and (pointer: fine)',
]);

for (const { prefix, css: cssPath, tsx } of PAGES) {
  const css = read(cssPath).replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
  const isTokenRule = rule => rule.body.split(';').map(s => s.trim()).filter(Boolean).some(d => d.startsWith(prefix));

  test(`${cssPath}: no raw colours or sizes outside the token block`, () => {
    const offenders = [];
    for (const rule of rules.filter(r => !isTokenRule(r))) {
      const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
      for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
        if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
        offenders.push(`${rule.selector} { ${found[0]} }`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  test(`${cssPath}: no width breakpoints, only preference queries`, () => {
    const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(m => m[1].trim());
    assert.deepEqual(queries.filter(q => !ALLOWED_QUERIES.has(q)), []);
    // A module that moves must say what happens under reduced motion; one with no motion of its own needs no query.
    if (/\b(?:transition|animation)\s*:/.test(css)) assert.ok(queries.includes('(prefers-reduced-motion: reduce)'));
  });

  test(`${cssPath}: components carry no inline styles or colours`, () => {
    for (const file of tsx) {
      const source = read(file);
      assert.doesNotMatch(source, /style=\{/, `${file} sets an inline style`);
      assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b(?!-)/, `${file} has a hex colour`);
    }
  });
}

test('the TVS swatches equal the map marker colours', () => {
  const css = read('src/app/documentation/documentation.module.css');
  const layer = read('src/components/Map/maplibre/useTvsMapLibreLayer.ts');
  assert.equal(css.match(/--doc-tvs:\s*(#[0-9a-f]+)/i)[1], layer.match(/TVS_COLOR = '(#[0-9a-f]+)'/i)[1]);
  assert.equal(css.match(/--doc-etvs:\s*(#[0-9a-f]+)/i)[1], layer.match(/ETVS_COLOR = '(#[0-9a-f]+)'/i)[1]);
});
