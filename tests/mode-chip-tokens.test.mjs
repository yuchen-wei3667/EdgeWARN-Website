import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/Map/ui/modeChip/', import.meta.url);
const css = readFileSync(new URL('ModeChip.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
const isTokenRule = rule => rule.body.split(';').map(part => part.trim()).filter(Boolean).some(declaration => declaration.startsWith('--mc-'));
const styled = rules(css).filter(rule => !isTokenRule(rule));

test('the mode chip styles use tokens, not raw colors or sizes', () => {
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

test('the mode chip has no width breakpoint, only reduced motion', () => {
  const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
  assert.deepEqual(queries.filter(query => query !== '(prefers-reduced-motion: reduce)'), []);
});

test('every mode-chip token used in a rule is declared in the token block', () => {
  const declared = new Set(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--mc-[\w-]+)\s*:/g)].map(match => match[1])));
  const used = new Set([...css.matchAll(/var\((--mc-[\w-]+)\)/g)].map(match => match[1]));
  assert.deepEqual([...used].filter(name => !declared.has(name)), []);
});

test('the mode chip writes no inline styles and no raw colors', () => {
  const source = readFileSync(new URL('ModeChip.tsx', dir), 'utf8');
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(source, /style=\{\{/);
});
