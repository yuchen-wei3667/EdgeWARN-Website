import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { getEventColors } from '@edgewarn/web-utils/alerts';

const dir = new URL('../src/components/Dashboard/extreme-weather/', import.meta.url);
const css = readFileSync(new URL('severe.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const constants = readFileSync(new URL('../src/components/Map/constants.ts', import.meta.url), 'utf8');
// Only components styled by this module.
const tsxFiles = readdirSync(dir).filter(name => name.endsWith('.tsx'))
  .filter(name => readFileSync(new URL(name, dir), 'utf8').includes("from './severe.module.css'"));

// Split into innermost rules, descending into @media and @keyframes blocks.
function rules(source) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
const all = rules(css);
const tokenRule = all[0];
assert.equal(tokenRule.selector, '.page', 'the token block opens the stylesheet');
const tokens = Object.fromEntries([...tokenRule.body.matchAll(/(--sv-[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
const styled = all.slice(1);
const medias = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());

const resolve = value => {
  const ref = value.match(/^var\((--sv-[\w-]+)\)$/);
  return ref ? resolve(tokens[ref[1]]) : value;
};

test('the token block declares only tokens', () => {
  const declarations = tokenRule.body.split(';').map(part => part.trim()).filter(Boolean);
  assert.deepEqual(declarations.filter(declaration => !declaration.startsWith('--sv-')), []);
});

test('no raw colors or sizes outside the token block', () => {
  const offenders = [];
  for (const rule of styled) {
    const body = rule.body.replace(/var\(--sv-[\w-]+\)/g, '').replace(/'[^']*'/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ch|vw|vh|ms|s|deg|%)(?![\w])/gi)) {
      const value = found[0];
      if (/^-?0*\.?0+(?:px|rem|em|ch|vw|vh|ms|s|deg|%)$/.test(value) || value === '100%') continue;
      offenders.push(`${rule.selector} { ${value} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('px only in -width and -offset tokens; sizes are rem', () => {
  for (const [name, value] of Object.entries(tokens)) {
    if (/\dpx\b/.test(value)) assert.match(name, /-(width|offset)$/, `${name} uses px`);
  }
  const sized = Object.entries(tokens).filter(([name]) =>
    /^--sv-(type|space|radius)-/.test(name) || /-(col|max|min|height|measure)$/.test(name) || name === '--sv-measure');
  for (const [name, value] of sized) {
    if (value.startsWith('var(')) continue;
    assert.match(value, /^(?:-?[\d.]+(?:rem|ch)|clamp\([\d.]+rem, [\d.]+vw, [\d.]+rem\))$/, `${name}: ${value}`);
  }
});

test('only the two em breakpoints exist', () => {
  const allowed = new Set(['(min-width: 64em)', '(max-width: 37.5em)', '(prefers-reduced-motion: reduce)']);
  assert.deepEqual(medias.filter(query => !allowed.has(query)), []);
  for (const query of allowed) assert.ok(medias.includes(query), `${query} is missing`);
});

test('severe components carry no inline colors or styles', () => {
  for (const file of readdirSync(dir).filter(name => name.endsWith('.tsx'))) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, `${file} has a hex color`);
    assert.doesNotMatch(source, /<style[\s>]/, `${file} injects a style tag`);
    for (const inline of source.matchAll(/style=\{[^]*?\}\s*(?:as CSSProperties)?\}/g)) {
      assert.match(inline[0], /^style=\{\{ '--sv-ratio': \w+ \} as CSSProperties\}$/, `${file} sets inline style: ${inline[0]}`);
    }
  }
});

test('every class in the stylesheet is used', () => {
  const used = new Set(tsxFiles.flatMap(file => [...readFileSync(new URL(file, dir), 'utf8').matchAll(/styles\.(\w+)/g)].map(m => m[1])));
  const declared = new Set([...css.replace(/\[[^\]]*\]/g, '').replace(/'[^']*'/g, '').matchAll(/\.([a-zA-Z]\w*)/g)].map(m => m[1]));
  assert.deepEqual([...declared].filter(name => !used.has(name)), []);
});

/* Official colors: the page must never drift from the map. */
const eventBorder = event => getEventColors(event, 'Severe').border.toLowerCase();
const tableColor = (table, key) => constants.match(new RegExp(`export const ${table}[^]*?'${key}': '(#[0-9A-Fa-f]{6})'`))?.[1]?.toLowerCase();

test('NWS, SPC and WPC tokens equal Map/constants.ts', () => {
  const nws = { tor: 'Tornado Warning', svr: 'Severe Thunderstorm Warning', ffw: 'Flash Flood Warning', toa: 'Tornado Watch', sva: 'Severe Thunderstorm Watch', ffa: 'Flash Flood Watch', sps: 'Special Weather Statement' };
  for (const [key, event] of Object.entries(nws)) assert.equal(tokens[`--sv-nws-${key}`], eventBorder(event), event);
  assert.equal(tokens['--sv-nws-ffa'], eventBorder('Flood Watch'), 'Flood Watch shares the flash flood watch field');
  for (const code of ['TSTM', 'MRGL', 'SLGT', 'ENH', 'MDT', 'HIGH']) assert.equal(tokens[`--sv-spc-${code.toLowerCase()}`], tableColor('SPC_OUTLOOK_COLORS', code), `SPC ${code}`);
  for (const [code, name] of Object.entries({ mrgl: 'Marginal', slgt: 'Slight', mdt: 'Moderate', high: 'High' })) assert.equal(tokens[`--sv-ero-${code}`], tableColor('WPC_ERO_COLORS', name), `ERO ${name}`);
});

/* Contrast */
const rgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
const toHex = channels => `#${channels.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, weightA) => toHex(rgb(a).map((value, index) => value * weightA + rgb(b)[index] * (1 - weightA)));
function luminance(hex) {
  const channels = rgb(hex).map(value => value / 255).map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const ground = tokens['--sv-ground'];

test('ink on every sign field meets 4.5:1, including at the pulse peak', () => {
  const peak = Number(tokens['--sv-pulse-peak']);
  for (const key of ['tor', 'svr', 'ffw', 'toa', 'sva', 'ffa', 'sps']) {
    const field = tokens[`--sv-nws-${key}`];
    const ink = tokens[`--sv-nws-${key}-ink`];
    const pulse = resolve(tokens[`--sv-nws-${key}-pulse`]);
    assert.ok(contrast(ink, field) >= 4.5, `${key} ink on field`);
    assert.ok(contrast(ink, mix(pulse, field, peak)) >= 4.5, `${key} ink at pulse peak`);
    const edge = tokens[`--sv-nws-${key}-edge`];
    assert.ok(contrast(field, ground) >= 3 || (edge && contrast(edge, ground) >= 3), `${key} field separates from the ground`);
  }
});

test('category bars and outlook tints read on the ground', () => {
  const tint = parseFloat(tokens['--sv-outlook-tint']) / 100;
  for (const name of Object.keys(tokens).filter(token => /^--sv-(spc|ero)-[a-z]+$/.test(token))) {
    const color = tokens[name];
    const edge = tokens[`${name}-edge`];
    assert.ok(contrast(color, ground) >= 3 || (edge && contrast(edge, ground) >= 3), `${name} bar on ground`);
    assert.ok(contrast(tokens['--sv-ink'], mix(color, ground, tint)) >= 4.5, `ink on ${name} outlook tint`);
  }
});

test('page text meets 4.5:1 on the ground and the calm panel', () => {
  for (const text of ['--sv-ink', '--sv-quiet', '--sv-accent', '--sv-title']) {
    assert.ok(contrast(tokens[text], ground) >= 4.5, `${text} on ground`);
    assert.ok(contrast(tokens[text], tokens['--sv-panel']) >= 4.5, `${text} on panel`);
  }
});
