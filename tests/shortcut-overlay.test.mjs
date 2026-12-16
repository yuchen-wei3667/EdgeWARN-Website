import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { OVERLAY_GROUPS, ariaKeyName, ariaKeyshortcuts, keyName, mapShortcutAvailability, overlayGroups, unavailableReasons } from '../src/components/Map/keyboard/shortcutOverlayModel.ts';
import { SHORTCUTS, bindingFor } from '../src/components/Map/keyboard/shortcutRegistry.ts';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const key = (k, extra = {}) => ({ key: k, repeat: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, ...extra });

test('every registry row renders in the overlay, once', () => {
  const rows = overlayGroups().flatMap(group => group.rows);
  assert.equal(rows.length, SHORTCUTS.length);
  assert.deepEqual(rows.map(row => row.id).sort(), SHORTCUTS.map(row => row.id).sort());
});

test('the overlay groups follow their fixed order and each row sits under its own group', () => {
  assert.deepEqual(OVERLAY_GROUPS, ['Windows', 'Tools', 'Timeline', 'Map', 'General']);
  for (const group of overlayGroups()) {
    for (const row of group.rows) assert.equal(SHORTCUTS.find(def => def.id === row.id).group, group.name);
  }
});

test('an unavailable row keeps its reason; available rows carry none', () => {
  const groups = overlayGroups({ 'tool.profile': 'Needs a NEXRAD station' });
  const profile = groups.flatMap(group => group.rows).find(row => row.id === 'tool.profile');
  assert.equal(profile.reason, 'Needs a NEXRAD station');
  const layers = groups.flatMap(group => group.rows).find(row => row.id === 'window.layers');
  assert.equal(layers.reason, null);
});

test('key caps are spelled for the overlay', () => {
  assert.equal(keyName(' '), 'Space');
  assert.equal(keyName('ArrowLeft'), '←');
  assert.equal(keyName('PageUp'), 'Page Up');
  assert.equal(keyName('Escape'), 'Esc');
  assert.equal(keyName('m'), 'M');
  assert.equal(keyName('?'), '?');
});

test('aria-keyshortcuts uses ARIA key names, not display glyphs', () => {
  assert.equal(ariaKeyName('ArrowLeft'), 'ArrowLeft');
  assert.equal(ariaKeyName('ArrowRight'), 'ArrowRight');
  assert.equal(ariaKeyName(' '), 'Space');
  assert.equal(ariaKeyName('Escape'), 'Escape');
  assert.equal(ariaKeyName('PageUp'), 'PageUp');
  assert.equal(ariaKeyName('s'), 'S');
  // The ARIA name set for every key a tool button advertises.
  const valid = /^(?:Arrow(?:Left|Right|Up|Down)|Page(?:Up|Down)|Home|End|Escape|Space|[\x20-\x7E])$/;
  for (const id of ['tool.locate', 'tool.path', 'tool.measure', 'tool.circle', 'tool.profile', 'tool.box']) {
    const names = ariaKeyshortcuts(id);
    assert.ok(names.length > 0, `${id} has a key`);
    for (const name of names) assert.match(name, valid, `${name} is an ARIA key name`);
    assert.doesNotMatch(names.join(' '), /[←→↑↓]/);
  }
  assert.deepEqual(ariaKeyshortcuts('timeline.back'), ['ArrowLeft']);
  const toolbar = read('src/components/UI/MapControls/MapToolbar.tsx');
  assert.match(toolbar, /ariaKeyshortcuts\(shortcut\)/);
});

test('the help key and the four tool keys are registered and bind by event.key', () => {
  assert.equal(bindingFor(key('?')).id, 'general.help');
  assert.equal(bindingFor(key('l')).id, 'tool.locate');
  assert.equal(bindingFor(key('P')).id, 'tool.path');
  assert.equal(bindingFor(key('d')).id, 'tool.measure');
  assert.equal(bindingFor(key('c')).id, 'tool.circle');
});

test('the rail reads its key labels from the registry, not a local table', () => {
  const rail = read('src/components/Map/ui/SideRail.tsx');
  assert.doesNotMatch(rail, /const SHORTCUTS: Partial/);
  assert.match(rail, /from '\.\.\/keyboard\/shortcutRegistry'/);
  const ids = [...rail.matchAll(/'((?:window|map)\.\w+)'/g)].map(match => match[1]);
  assert.ok(ids.length >= 4);
  for (const id of ids) assert.ok(SHORTCUTS.some(def => def.id === id), `${id} is in the registry`);
});

test('each tool component is wired to its registry row', () => {
  const pairs = [
    ['src/components/UI/MapControls/LocationTool.tsx', 'tool.locate'],
    ['src/components/UI/MapControls/StormPathTool.tsx', 'tool.path'],
    ['src/components/UI/MapControls/DistanceTool.tsx', 'tool.measure'],
    ['src/components/UI/MapControls/CircleTool.tsx', 'tool.circle'],
  ];
  for (const [file, id] of pairs) assert.match(read(file), new RegExp(`useShortcuts\\(\\{ '${id.replace('.', '\\.')}'`), file);
});

test('the help sheet is a modal dialog with focus in, Tab kept inside, Escape closed and focus restored', () => {
  const source = read('src/components/Map/ui/shortcuts/ShortcutOverlay.tsx');
  assert.match(source, /role="dialog"/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /stopImmediatePropagation/);
  assert.match(source, /event\.key !== 'Tab'/);
  assert.match(source, /previous\?\.focus\(\);/);
});

test('the sheet is wired in MapLayout on desktop only, and the help row allows the dialog to close it', () => {
  const layout = read('src/components/Map/MapLayout.tsx');
  assert.match(layout, /!isPhone && helpOpen && \(\s*<ShortcutOverlay/);
  assert.match(layout, /if \(isPhone\) return false;/);
  const help = SHORTCUTS.find(def => def.id === 'general.help');
  assert.equal(help.allowInDialog, true);
});

test('the dispatcher keeps desktop rows off phones and holds tool keys during a drag', () => {
  const dispatcher = read('src/components/Map/keyboard/useShortcuts.ts');
  assert.match(dispatcher, /def\.desktopOnly && isPhoneViewport\(\)/);
  assert.match(dispatcher, /window\.matchMedia\(MAP_COMPACT_QUERY\)\.matches/);
  assert.match(dispatcher, /def\.scope === 'tool' && pointerHeld\(\)/);
});

const css = read('src/components/Map/ui/shortcuts/shortcutOverlay.module.css').replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
  const out = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
  return out;
}
const isTokenRule = rule => rule.body.split(';').map(part => part.trim()).filter(Boolean).every(declaration => declaration.startsWith('--so-'));
const styled = rules(css).filter(rule => !isTokenRule(rule));

test('the overlay rules use tokens, not raw colors or sizes', () => {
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

test('every overlay token a rule reads is declared in the token block', () => {
  const declared = new Set(rules(css).filter(isTokenRule).flatMap(rule => [...rule.body.matchAll(/(--so-[\w-]+)\s*:/g)].map(match => match[1])));
  const used = new Set([...css.matchAll(/var\((--so-[\w-]+)\)/g)].map(match => match[1]));
  assert.deepEqual([...used].filter(name => !declared.has(name)), []);
});

test('the overlay component writes no inline styles and no raw colors', () => {
  const source = read('src/components/Map/ui/shortcuts/ShortcutOverlay.tsx');
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(source, /style=\{\{/);
});

test('the volume tools give a browser reason only when the browser cannot run them', () => {
  assert.deepEqual(unavailableReasons(true), {});
  const reasons = unavailableReasons(false);
  assert.equal(reasons['tool.profile'], 'Not supported in this browser');
  assert.equal(reasons['tool.box'], 'Not supported in this browser');
  assert.doesNotMatch(Object.values(reasons).join(' '), /station/i);
});

test('offline play, an unavailable split and an empty station each carry a reason', () => {
  const reasons = unavailableReasons(true, { offline: true, splitAvailable: false, stationVolumes: 0 });
  assert.equal(reasons['timeline.play'], 'Cannot start while offline');
  assert.equal(reasons['map.split'], 'Only on desktop');
  assert.equal(reasons['tool.profile'], 'Waiting for station data');
  assert.equal(reasons['tool.box'], 'Waiting for station data');
});

test('the map state only marks playback offline when a press cannot start or stop it', () => {
  assert.deepEqual(mapShortcutAvailability({ isPhone: false, connected: false, playing: false, buffering: false, stationVolumes: null }), {
    offline: true, splitAvailable: true, stationVolumes: null,
  });
  // Offline but running: a press pauses, so the sheet reports it as available.
  assert.equal(mapShortcutAvailability({ isPhone: false, connected: false, playing: true, buffering: false, stationVolumes: null }).offline, false);
  assert.equal(mapShortcutAvailability({ isPhone: false, connected: false, playing: false, buffering: true, stationVolumes: null }).offline, false);
  // Split follows the real availability: the desktop map, not the launch intro.
  assert.equal(mapShortcutAvailability({ isPhone: false, connected: true, playing: false, buffering: false, stationVolumes: null }).splitAvailable, true);
  assert.equal(mapShortcutAvailability({ isPhone: true, connected: true, playing: false, buffering: false, stationVolumes: null }).splitAvailable, false);
});

test('a connected map with a loaded station carries no extra reasons', () => {
  assert.deepEqual(unavailableReasons(true, { offline: false, splitAvailable: true, stationVolumes: 3 }), {});
  assert.deepEqual(unavailableReasons(true, {}), {});
});

test('the reason is set apart from the label with a visible separator', () => {
  const source = read('src/components/Map/ui/shortcuts/ShortcutOverlay.tsx');
  assert.match(source, /className=\{styles\.reason\}>\s*<span aria-hidden="true">· <\/span>/);
});

test('the label and reason read inline rather than as two grid rows', () => {
  const labelRule = styled.find(rule => rule.selector === '.label');
  assert.ok(labelRule, '.label rule exists');
  assert.match(labelRule.body, /display:\s*inline-flex/);
  assert.doesNotMatch(labelRule.body, /display:\s*grid/);
  assert.doesNotMatch(labelRule.body, /row-gap/);
});

test('on a phone, desktop-only rows carry a scope note unless they have a reason already', () => {
  const rows = overlayGroups({ 'tool.box': 'Not supported in this browser' }, true).flatMap(group => group.rows);
  assert.equal(rows.find(row => row.id === 'window.layers').reason, 'Desktop only');
  assert.equal(rows.find(row => row.id === 'tool.box').reason, 'Not supported in this browser');
  assert.equal(rows.find(row => row.id === 'timeline.now').reason, null);
});

test('the sheet is focusable and keeps focus when clicked on text', () => {
  const source = read('src/components/Map/ui/shortcuts/ShortcutOverlay.tsx');
  assert.match(source, /tabIndex=\{-1\}/);
  assert.match(source, /closest\('button'\)/);
  assert.match(source, /setModalOpen\(true\)/);
  assert.match(source, /setModalOpen\(false\)/);
});
