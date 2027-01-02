import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/Map/ui/station/', import.meta.url);
const css = readFileSync(new URL('stationCard.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const read = (name) => readFileSync(new URL(name, dir), 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
const isTokenRule = rule => rule.body.split(';').map(s => s.trim()).filter(Boolean).some(d => d.startsWith('--nx-'));
/** The card and controls' block, and the phone sheet's larger values. */
const TOKEN_HOSTS = ['.dock,\n.card,\n.velocity', ".velocity[data-layout='sheet']"];

test('no raw colours or sizes outside the token block', () => {
  const offenders = [];
  for (const rule of rules) {
    const body = rule.body.split(';').filter(d => !(isTokenRule(rule) && d.trim().startsWith('--nx-'))).join(';').replace(/var\(--[\w-]+\)/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
      offenders.push(`${rule.selector} { ${found[0]} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('only the shared block and the phone sheet declare tokens, and borrowed tokens keep a fallback', () => {
  assert.deepEqual(rules.filter(isTokenRule).map(r => r.selector), TOKEN_HOSTS);
  for (const found of rules[0].body.matchAll(/var\((--ew-[\w-]+)([^)]*)\)/g)) assert.match(found[2], /,/, `${found[1]} needs a fallback`);
});

test('every token a rule reads is declared, or written by a component as a data value', () => {
  const written = new Set(['--nx-heading', '--nx-index', '--nx-fill']);
  const declared = new Set([...rules[0].body.matchAll(/(--nx-[\w-]+)\s*:/g)].map(m => m[1]));
  const used = new Set([...css.matchAll(/var\((--nx-[\w-]+)/g)].map(m => m[1]));
  assert.deepEqual([...used].filter(name => !declared.has(name) && !written.has(name)), []);
  assert.deepEqual([...declared].filter(name => !used.has(name)), [], 'no token is left unused');
  for (const file of ['StationMenu.tsx', 'StormMotionPanel.tsx', 'VelocityControls.tsx']) {
    for (const [, body] of read(file).matchAll(/style=\{\{([^}]*)\}/g)) {
      for (const [name] of body.matchAll(/'[^']+'(?=:)/g)) assert.ok(written.has(name.slice(1, -1)), `${file} writes ${name}`);
    }
  }
});

test('no width breakpoints: only preference, pointer and hover queries', () => {
  const allowed = new Set([
    '(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)', '(forced-colors: active)',
    '(hover: hover) and (pointer: fine)',
  ]);
  const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(m => m[1].trim());
  assert.deepEqual(queries.filter(q => !allowed.has(q)), []);
  assert.equal(new Set(queries).size, allowed.size, 'each preference is answered');
});

test('the velocity row stands on the card columns, and none of them follows its content', () => {
  const columns = rules[0].body.match(/--nx-columns:\s*([^;]+)/)[1];
  assert.doesNotMatch(columns, /\bauto\b|(?:min|max|fit)-content/, 'a long note or label would move the controls');
  assert.match(css, /\.velocity \{[^}]*grid-template-columns: subgrid/);
});

test('the card ends before the map tools, open or closed', () => {
  const globals = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  assert.match(rules[0].body, /--nx-right: var\(--ew-map-tools-clearance,/);
  assert.match(rules[0].body, /--nx-width:[^;]*var\(--nx-right\)/);
  assert.match(globals, /\.ew-map-main:has\(\.ew-map-toolbar > \[data-open='true'\]\) \{\s*--ew-map-tools-clearance:/);
});

test('the controls keep their roles', () => {
  assert.match(read('VelocityControls.tsx'), /role="switch" aria-checked=\{dealias\}/);
  assert.match(read('StormMotionPanel.tsx'), /role="slider"[\s\S]*aria-valuetext/);
  assert.match(read('StationMenu.tsx'), /role="listbox"[\s\S]*role="option"/);
});
