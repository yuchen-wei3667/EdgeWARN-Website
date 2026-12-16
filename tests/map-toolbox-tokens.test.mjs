import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/UI/MapControls/', import.meta.url);
const css = readFileSync(new URL('MapToolbox.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const source = readFileSync(new URL('MapToolbox.tsx', dir), 'utf8');

function rules(text) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(text))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
// Token declarations are allowed raw values, but only the token block (`.root`, including its
// reduced-motion override) may declare them. A component rule must only read tokens.
const TOKEN_SELECTOR = '.root';
const declaresToken = body => /--tb-[\w-]+\s*:/.test(body);
const withoutTokenDeclarations = body => body
  .split(';')
  .filter(declaration => !declaration.trim().startsWith('--tb-'))
  .join(';');
const allRules = rules(css);
const styled = allRules.map(rule => ({ ...rule, body: withoutTokenDeclarations(rule.body) }));

test('the toolbox styles use tokens, not raw colors or sizes', () => {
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

test('every toolbox token a rule reads is declared in the token block', () => {
  const declared = new Set(allRules
    .filter(rule => rule.selector === TOKEN_SELECTOR)
    .flatMap(rule => [...rule.body.matchAll(/(--tb-[\w-]+)\s*:/g)].map(match => match[1])));
  const used = new Set([...css.matchAll(/var\((--tb-[\w-]+)\)/g)].map(match => match[1]));
  assert.deepEqual([...used].filter(name => !declared.has(name)), []);
});

test('only the token block declares --tb-* variables', () => {
  const stray = allRules
    .filter(rule => rule.selector !== TOKEN_SELECTOR && declaresToken(rule.body))
    .map(rule => rule.selector);
  assert.deepEqual(stray, []);
});

test('the toolbox has no width breakpoint, only reduced motion', () => {
  const queries = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
  assert.deepEqual(queries, ['(prefers-reduced-motion: reduce)']);
});

test('the toolbox writes no inline styles, so no custom properties leave the tokens', () => {
  assert.doesNotMatch(source, /style=\{\{/);
  assert.doesNotMatch(source, /'--tb-[\w-]+':/);
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/);
});

test('the fan is gone: no arc, rotation, wheel capture or stagger remains', () => {
  assert.doesNotMatch(css, /\.arc\b|--tb-arc|--tb-delay|--tb-scale\b|--tb-x\b|--tb-y\b/);
  assert.doesNotMatch(source, /FAN_|wheel|data-source|STAGGER|toRad/);
});
