import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/UI/MapControls/', import.meta.url);
const css = readFileSync(new URL('ReliefControl.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const source = readFileSync(new URL('ReliefControl.tsx', dir), 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
const isTokenRule = rule => rule.body.split(';').map(s => s.trim()).filter(Boolean).some(d => d.startsWith('--rl-'));

test('no raw colours or sizes outside the token block', () => {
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

test('the token block is the only rule that declares tokens, and borrowed tokens keep a fallback', () => {
  const declaring = rules.filter(isTokenRule).map(r => r.selector);
  assert.deepEqual(declaring, ['.root']);
  for (const found of rules[0].body.matchAll(/var\((--ew-[\w-]+)([^)]*)\)/g)) assert.match(found[2], /,/, `${found[1]} needs a fallback`);
});

test('every token a rule reads is declared', () => {
  const declared = new Set([...rules[0].body.matchAll(/(--rl-[\w-]+)\s*:/g)].map(m => m[1]));
  const read = new Set([...css.matchAll(/var\((--rl-[\w-]+)\)/g)].map(m => m[1]));
  assert.deepEqual([...read].filter(name => !declared.has(name)), []);
});

test('no width breakpoints: only preference, pointer and hover queries', () => {
  const allowed = new Set(['(prefers-reduced-motion: reduce)', '(forced-colors: active)', '(pointer: coarse)', '(hover: hover) and (pointer: fine)']);
  const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(m => m[1].trim());
  assert.deepEqual(queries.filter(q => !allowed.has(q)), []);
});

test('the switch reads as two pressed buttons with a focus ring, and writes no inline style', () => {
  assert.match(css, /\.option:focus-visible\s*\{[^}]*outline/);
  assert.match(css, /\.slider:focus-visible\s*\{[^}]*outline/);
  assert.equal((source.match(/aria-pressed=/g) ?? []).length, 2);
  assert.doesNotMatch(source, /style=\{/);
});
