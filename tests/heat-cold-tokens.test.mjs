import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/Dashboard/heat-cold/', import.meta.url);
const css = readFileSync(new URL('heatCold.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tsxFiles = readdirSync(dir).filter(name => name.endsWith('.tsx'));

// Split into top-level rules, descending into @media blocks.
function rules(source) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
const medias = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
const isTokenRule = rule => {
  const declarations = rule.body.split(';').map(part => part.trim()).filter(Boolean);
  return declarations.length > 0 && declarations.every(declaration => declaration.startsWith('--hc-'));
};
const styled = rules(css).filter(rule => !isTokenRule(rule));
const tokens = Object.fromEntries(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--hc-[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()])));

test('no raw colors or sizes outside the token block', () => {
  const offenders = [];
  for (const rule of styled) {
    const body = rule.body.replace(/var\(--hc-[\w-]+\)/g, '').replace(/'[^']*'/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%)(?![\w])/gi)) {
      const value = found[0];
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%)$/.test(value) || value === '100%') continue;
      offenders.push(`${rule.selector} { ${value} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('only the two named breakpoints exist', () => {
  const allowed = new Set(['(min-width: 1024px)', '(max-width: 600px)', '(prefers-reduced-motion: reduce)', '(hover: hover) and (pointer: fine)']);
  assert.deepEqual(medias.filter(query => !allowed.has(query)), []);
  assert.ok(medias.includes('(min-width: 1024px)') && medias.includes('(max-width: 600px)'));
});

test('heat-cold components carry no inline colors or styles', () => {
  for (const file of tsxFiles) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, `${file} has a hex color`);
    assert.doesNotMatch(source, /<style[\s>]/, `${file} injects a style tag`);
    for (const inline of source.matchAll(/style=\{[^]*?\}\s*(?:as CSSProperties)?\}/g)) {
      assert.match(inline[0], /'--hc-threshold-ratio'/, `${file} sets inline style: ${inline[0]}`);
    }
  }
});

test('every class in the stylesheet is used', () => {
  const used = new Set(tsxFiles.flatMap(file => [...readFileSync(new URL(file, dir), 'utf8').matchAll(/styles\.(\w+)/g)].map(m => m[1])));
  const declared = new Set([...css.replace(/\[[^\]]*\]/g, '').matchAll(/\.([a-zA-Z]\w*)/g)].map(m => m[1]));
  declared.delete('page');
  assert.deepEqual([...declared].filter(name => !used.has(name)), []);
});

function luminance(hex) {
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test('text on every field and the page meets 4.5:1; bars meet 3:1 against the ground', () => {
  const ground = tokens['--hc-ground'];
  for (const text of ['--hc-ink', '--hc-quiet', '--hc-neutral', '--hc-heat-high', '--hc-cold-moderate']) {
    assert.ok(contrast(tokens[text], ground) >= 4.5, `${text} on ground`);
    assert.ok(contrast(tokens[text], tokens['--hc-panel']) >= 4.5, `${text} on panel`);
  }
  for (const season of ['heat', 'cold']) {
    for (const level of ['moderate', 'high', 'extreme']) {
      const field = tokens[`--hc-${season}-${level}`];
      assert.ok(contrast(tokens[`--hc-${season}-${level}-ink`], field) >= 4.5, `${season} ${level} ink on field`);
      assert.ok(contrast(field, ground) >= 3, `${season} ${level} bar on ground`);
    }
  }
  assert.ok(contrast(tokens['--hc-low'], ground) >= 3, 'low bar on ground');
});
