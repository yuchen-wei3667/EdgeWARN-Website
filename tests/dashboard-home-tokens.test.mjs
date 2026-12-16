import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/Dashboard/home/', import.meta.url);
const css = readFileSync(new URL('home.module.css', dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tsxFiles = readdirSync(dir).filter(name => name.endsWith('.tsx'));

// Split into rules. Rules nested in @media are found too; their conditions are not rules.
function rules(source) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
const isTokenRule = rule => {
  const declarations = rule.body.split(';').map(part => part.trim()).filter(Boolean);
  return declarations.length > 0 && declarations.every(declaration => declaration.startsWith('--hd-'));
};
const medias = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
const styled = rules(css).filter(rule => !isTokenRule(rule));
const tokens = Object.fromEntries(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--hd-[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()])));

test('no raw colors or sizes outside the token block', () => {
  const offenders = [];
  for (const rule of styled) {
    const body = rule.body.replace(/var\(--[\w-]+\)/g, '').replace(/'[^']*'/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
      const value = found[0];
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(value) || value === '100%') continue;
      offenders.push(`${rule.selector} { ${value} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no width breakpoints: phone and desktop differ by [data-layout], only preference queries remain', () => {
  const allowed = new Set([
    '(hover: hover) and (pointer: fine)',
    '(prefers-reduced-motion: reduce)',
    '(prefers-reduced-transparency: reduce)',
    '(forced-colors: active)',
  ]);
  assert.deepEqual(medias.filter(query => !allowed.has(query)), []);
});

test('sizes are in rem (em only for letter-spacing); px is only for hairline and focus widths', () => {
  const px = Object.entries(tokens).filter(([name, value]) => /\d(?:px|em)\b/.test(value) && !name.startsWith('--hd-track-')).map(([name]) => name);
  assert.deepEqual(px.sort(), ['--hd-focus', '--hd-hair']);
});

test('shared colors equal the Severe and Heat & cold pages', () => {
  const severe = readFileSync(new URL('../src/components/Dashboard/extreme-weather/severe.module.css', import.meta.url), 'utf8');
  for (const [name, sv] of [['--hd-ground', '--sv-ground'], ['--hd-panel', '--sv-panel'], ['--hd-ink', '--sv-ink'], ['--hd-quiet', '--sv-quiet'], ['--hd-rule', '--sv-rule']]) {
    const match = severe.match(new RegExp(`${sv}:\\s*(#[0-9a-f]+)`, 'i'));
    assert.equal(tokens[name]?.toLowerCase(), match?.[1].toLowerCase(), name);
  }
});

test('every sky the page can choose has a background and a dot halo', () => {
  const skies = ['clear-day', 'partly-cloudy', 'overcast', 'rain', 'thunderstorm', 'snow', 'fog', 'clear-night'];
  for (const sky of skies) {
    const rule = rules(css).find(item => item.selector === `.home[data-sky='${sky}']`);
    assert.ok(rule, sky);
    assert.match(rule.body, new RegExp(`--hd-bg:\\s*var\\(--hd-sky-${sky}\\)`), sky);
    assert.match(rule.body, /--hd-ring:/, sky);
  }
});

test('the home components carry no hex colors; inline styles only pass custom properties', () => {
  for (const file of tsxFiles) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, `${file} has a hex color`);
    assert.doesNotMatch(source, /<style[\s>]/, `${file} injects a style tag`);
    for (const inline of source.matchAll(/style=\{\{([^}]*)\}\}/g)) {
      const keys = [...inline[1].matchAll(/(?:^|,)\s*'?([\w-]+)'?\s*:/g)].map(m => m[1]);
      assert.ok(keys.length && keys.every(key => key.startsWith('--')), `${file} sets a non-custom-property inline style`);
    }
  }
});

test('copy has no arrows or all-caps labels', () => {
  for (const file of tsxFiles) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(source, /[→↗]/, `${file} has an arrow`);
  }
  assert.doesNotMatch(css, /text-transform\s*:\s*uppercase/);
});
