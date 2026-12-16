import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/Products/', import.meta.url);
const css = readFileSync(new URL('products.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const card = readFileSync(new URL('ProductCard.tsx', dir), 'utf8');

function rules(text) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(text))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
// Only the token block (`.page`) may declare --prod-* tokens, and only it may hold raw values.
const TOKEN_SELECTOR = '.page';
const allRules = rules(css);
const styled = allRules.filter(rule => rule.selector !== TOKEN_SELECTOR);

test('the products styles use tokens, not raw colours or sizes', () => {
  const offenders = [];
  for (const rule of styled) {
    const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
      offenders.push(`${rule.selector} { ${found[0]} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('every --prod-* token a rule reads is declared in the token block', () => {
  const declared = new Set(allRules
    .filter(rule => rule.selector === TOKEN_SELECTOR)
    .flatMap(rule => [...rule.body.matchAll(/(--prod-[\w-]+)\s*:/g)].map(match => match[1])));
  const used = new Set([...css.matchAll(/var\((--prod-[\w-]+)\)/g)].map(match => match[1]));
  assert.deepEqual([...used].filter(name => !declared.has(name)), []);
});

test('only the token block declares --prod-* variables', () => {
  const stray = styled.filter(rule => /--prod-[\w-]+\s*:/.test(rule.body)).map(rule => rule.selector);
  assert.deepEqual(stray, []);
});

test('the page reads no map-scoped tokens', () => {
  assert.doesNotMatch(css, /--ew-float-|--tb-|--ew-radius\)/);
});

test('the only media queries are phone width, fine-pointer hover and reduced motion', () => {
  const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
  assert.deepEqual(queries, [
    '(hover: hover) and (pointer: fine)',
    '(max-width: 40rem)',
    '(prefers-reduced-motion: reduce)',
  ]);
});

test('hover styles sit inside the fine-pointer query', () => {
  const outside = css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  assert.doesNotMatch(outside, /:hover/);
});

test('the focus ring keeps an offset so it stays visible against the page', () => {
  assert.match(css, /--prod-focus-offset:\s*(?!0(?:rem)?\s*;)[\d.]+rem/);
  assert.match(css, /\.live:focus-visible\s*\{[^}]*outline-offset:\s*var\(--prod-focus-offset\)/);
});

test('the card writes no inline styles', () => {
  assert.doesNotMatch(card, /style=\{\{/);
});
