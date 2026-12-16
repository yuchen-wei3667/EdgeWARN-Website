import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const dir = new URL('../src/components/Map/ui/mobile/', import.meta.url);
const stripComments = source => source.replace(/\/\*[\s\S]*?\*\//g, '');
const sheets = readdirSync(dir).filter(name => name.endsWith('.module.css'));
const cssOf = Object.fromEntries(sheets.map(name => [name, stripComments(readFileSync(new URL(name, dir), 'utf8'))]));
const css = Object.values(cssOf).join('\n');
const tsxFiles = readdirSync(dir).filter(name => name.endsWith('.tsx'));
const sourceOf = Object.fromEntries(tsxFiles.map(file => [file, readFileSync(new URL(file, dir), 'utf8')]));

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
  return declarations.length > 0 && declarations.every(declaration => declaration.startsWith('--mm-'));
};
const medias = [...css.matchAll(/@media\s*([^{]+)\{/g)].map(match => match[1].trim());
const styled = rules(css).filter(rule => !isTokenRule(rule) && !/^(?:to|from|\d+%)$/.test(rule.selector));
// The base value of each token: its first declaration. State rules later in the sheet (archive mode) re-point some.
const tokens = Object.fromEntries(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--mm-[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()])).reverse());

test('both phone stylesheets are scanned', () => {
  assert.deepEqual(sheets.sort(), ['mapSheet.module.css', 'mobileMap.module.css']);
});

test('no raw colors or sizes outside the token block', () => {
  const offenders = [];
  for (const rule of styled) {
    const body = rule.body.replace(/var\(--[\w-]+\)/g, '').replace(/env\([^)]*\)/g, '').replace(/'[^']*'/g, '');
    for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%)(?![\w])/gi)) {
      const value = found[0];
      if (/^-?0*\.?0+(?:px|rem|em|ms|s|%)$/.test(value) || value === '100%') continue;
      offenders.push(`${rule.selector} { ${value} }`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no width breakpoints: only preference, hover and pointer queries', () => {
  const allowed = ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(hover: hover) and (pointer: fine)'];
  assert.deepEqual(medias.filter(query => !allowed.includes(query)), []);
});

test('every :hover rule is gated behind a fine pointer, so taps never stick', () => {
  for (const [name, source] of Object.entries(cssOf)) {
    const outside = source.replace(/@media \(hover: hover\) and \(pointer: fine\)\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    assert.doesNotMatch(outside, /:hover/, name);
  }
});

test('sizes are in rem (em only for letter-spacing); px is only for hairline, focus and playhead widths', () => {
  const px = Object.entries(tokens)
    .filter(([name, value]) => /\d(?:px|em)\b/.test(value.replace(/env\([^)]*\)/g, '')) && !name.startsWith('--mm-track-'))
    .map(([name]) => name);
  assert.deepEqual(px.sort(), ['--mm-focus', '--mm-hair', '--mm-playhead']);
});

test('the phone map uses desktop\'s Instrument palette (the timeline bar\'s --tl-* values)', () => {
  const timeline = stripComments(readFileSync(new URL('../timeline/TimelineBar.module.css', dir), 'utf8'));
  const tl = name => timeline.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim();
  const fallback = value => value?.match(/var\([^,]+,\s*([^)]+\)?)\)/)?.[1].trim() ?? value;
  assert.equal(tokens['--mm-panel'], tl('--tl-glass'));
  assert.equal(tokens['--mm-sky'], fallback(tl('--tl-accent')));
  assert.equal(tokens['--mm-ink'], fallback(tl('--tl-text')));
  assert.equal(tokens['--mm-quiet'], fallback(tl('--tl-muted')));
  assert.equal(tokens['--mm-faint'], fallback(tl('--tl-faint')));
  assert.equal(tokens['--mm-rule'], fallback(tl('--tl-line')));
  assert.equal(tokens['--mm-violet'], tl('--tl-forecast'));
  assert.equal(tokens['--mm-radius-sm'], `.${tl('--tl-radius-sm').split('.')[1]}`);
  assert.equal(tokens['--mm-radius-lg'], `.${tl('--tl-radius-lg').split('.')[1]}`);
  assert.equal(tokens['--mm-hit'], '2.75rem', 'targets stay at 2.75rem on the phone');
  assert.equal(tokens['--mm-type-body'], '1rem');
  assert.equal(tokens['--mm-type-min'], '.75rem');
});

test('archive mode re-points the bar\'s cyan at desktop\'s archive sepia', () => {
  const timeline = stripComments(readFileSync(new URL('../timeline/TimelineBar.module.css', dir), 'utf8'));
  assert.equal(tokens['--mm-archive'], timeline.match(/--tl-archive:\s*([^;]+);/)?.[1].trim());
  const archive = rules(css).find(rule => rule.selector === ".row[data-archive='true']");
  assert.match(archive?.body ?? '', /--mm-sky:\s*var\(--mm-archive\)/);
  assert.match(archive?.body ?? '', /--mm-seg-ready:\s*var\(--mm-seg-archive\)/);
});

test('no backdrop blur, shadows, uppercase labels or transition: all', () => {
  assert.doesNotMatch(css, /backdrop-filter|box-shadow|text-transform\s*:\s*uppercase|transition\s*:\s*all\b/);
});

test('the phone components carry no hex colors; inline styles only pass --mm- custom properties', () => {
  for (const [file, source] of Object.entries(sourceOf)) {
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, `${file} has a hex color`);
    for (const inline of source.matchAll(/style=\{\{([^}]*)\}/g)) {
      const keys = [...inline[1].matchAll(/(?:^|,)\s*'?([\w-]+)'?\s*:/g)].map(m => m[1]);
      assert.ok(keys.length && keys.every(key => key.startsWith('--mm-')), `${file} sets a non-custom-property inline style`);
    }
  }
});

test('every class in each stylesheet is used by the components that import it, and only those', () => {
  for (const [sheet, source] of Object.entries(cssOf)) {
    const used = new Set();
    for (const code of Object.values(sourceOf)) {
      const binding = code.match(new RegExp(`import (\\w+) from '\\./${sheet.replace('.', '\\.')}'`))?.[1];
      if (!binding) continue;
      for (const m of code.matchAll(new RegExp(`\\b${binding}\\.(\\w+)`, 'g'))) used.add(m[1]);
    }
    const selectors = rules(source).map(rule => rule.selector.replace(/\[[^\]]*\]/g, '')).join(' ');
    const declared = new Set([...selectors.matchAll(/\.([a-zA-Z]\w*)/g)].map(m => m[1]));
    assert.deepEqual([...declared].filter(name => !used.has(name)), [], `${sheet}: declared but unused`);
    assert.deepEqual([...used].filter(name => !declared.has(name)), [], `${sheet}: used but undeclared`);
  }
});

test('the bar and sheets settle on transform with the drawer curve, and reduced motion cross-fades', () => {
  assert.match(cssOf['mobileMap.module.css'], /\.settle \{\s*transition: transform var\(--mm-settle\) var\(--mm-ease-drawer\);/);
  assert.match(cssOf['mapSheet.module.css'], /\.settle \{\s*transition: transform var\(--mm-sheet-open\) var\(--mm-ease-drawer\);/);
  assert.equal(tokens['--mm-ease-drawer'], 'cubic-bezier(.32, .72, 0, 1)');
  const reduced = cssOf['mapSheet.module.css'].match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(reduced, /transition: opacity/);
  assert.ok(parseFloat(tokens['--mm-sheet-close']) < parseFloat(tokens['--mm-sheet-open']), 'exits are faster than entrances');
  assert.ok(parseFloat(tokens['--mm-exit']) < parseFloat(tokens['--mm-enter']), 'exits are faster than entrances');
});

const hintSource = readFileSync(new URL('desktopHint.ts', dir), 'utf8');
const chromeSource = sourceOf['MobileMapChrome.tsx'];
const { DESKTOP_HINT_COPY, shouldShowDesktopHint, readDesktopHintDismissed, countMapSession } = await import('../src/components/Map/ui/mobile/desktopHint.ts');

test('the desktop note uses its fixed copy and appears only on a repeat visit, not on opening a station', () => {
  assert.equal(DESKTOP_HINT_COPY, 'Split view, vertical profile and floating windows are on desktop.');
  const show = (input) => shouldShowDesktopHint({ dismissed: false, sessionCount: 1, ...input });
  assert.equal(show({}), false, 'first session');
  assert.equal(show({ sessionCount: 2 }), true, 'second map session');
  assert.equal(show({ dismissed: true, sessionCount: 5 }), false, 'dismissed wins');
  assert.doesNotMatch(hintSource, /radarOpen/);
});

test('blocked storage falls back to showing the note, and never throws', () => {
  const blocked = () => { throw new Error('blocked'); };
  globalThis.window = { localStorage: { getItem: blocked, setItem: blocked }, sessionStorage: { getItem: blocked, setItem: blocked } };
  try {
    assert.equal(readDesktopHintDismissed(), false);
    assert.equal(countMapSession(), 0);
  } finally {
    delete globalThis.window;
  }
});

test('the session is counted once per tab session', () => {
  const local = new Map([['ew-map-sessions', '1']]);
  const session = new Map();
  globalThis.window = {
    localStorage: { getItem: key => local.get(key) ?? null, setItem: (key, value) => local.set(key, value) },
    sessionStorage: { getItem: key => session.get(key) ?? null, setItem: (key, value) => session.set(key, value) },
  };
  try {
    assert.equal(countMapSession(), 2);
    assert.equal(countMapSession(), 2, 'same tab does not count again');
    assert.equal(local.get('ew-map-sessions'), '2');
  } finally {
    delete globalThis.window;
  }
});

test('the note is keyboard-free and stays out of the time bar', () => {
  assert.doesNotMatch(hintSource + chromeSource, /keydown|keyup|addEventListener\('key/);
  assert.match(chromeSource, /<div className=\{styles\.hint\} role="note">/);
  assert.match(chromeSource, /aria-label="Dismiss desktop note"/);
  assert.doesNotMatch(sourceOf['TimeBar.tsx'], /desktopHint|DESKTOP_HINT/);
});

test('controls are named: play has three labels, the sheet and pill buttons say what they do', () => {
  assert.match(sourceOf['TimeBar.tsx'], /aria-label=\{PLAY_LABELS\[state\]\}/);
  assert.match(chromeSource, /aria-label="Show timeline"/);
  assert.match(chromeSource, /aria-label="Hide timeline"/);
  assert.match(chromeSource, /aria-label="Map tools"/);
  assert.match(sourceOf['MapSheet.tsx'], /aria-label="Close panels"/);
  assert.match(sourceOf['MapSheet.tsx'], /role="tablist"/);
});
