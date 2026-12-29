import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { escapeFocus, foldsOnEscape, parseToolboxOpen, plainToolName, readToolboxOpen, toolboxLabel } from '../src/components/UI/MapControls/toolboxState.ts';

const entry = (label, active = false) => ({ id: label, label, active, disabled: false, reason: null, key: null });

test('the strip is open unless the stored value says closed', () => {
  assert.equal(parseToolboxOpen(null), true);
  assert.equal(parseToolboxOpen('1'), true);
  assert.equal(parseToolboxOpen('0'), false);
  assert.equal(parseToolboxOpen('garbage'), true);
});

test('a blocked or missing store reads as open', () => {
  assert.equal(typeof window, 'undefined');
  assert.equal(readToolboxOpen(), true);
});

test('a tool name drops its key in brackets', () => {
  assert.equal(plainToolName('Vertical profile (V)'), 'Vertical profile');
  assert.equal(plainToolName('Draw Circle'), 'Draw Circle');
});

test('the closed button names the active tool, with a count when several are on', () => {
  assert.equal(toolboxLabel([entry('Measure Distance'), entry('Draw Circle')]), 'Map tools');
  assert.equal(toolboxLabel([entry('Measure Distance', true), entry('Draw Circle')]), 'Map tools, Measure Distance on');
  assert.equal(
    toolboxLabel([entry('Measure Distance', true), entry('Draw Circle', true), entry('3D volume', false)]),
    'Map tools, Measure Distance +1 on',
  );
});

test('the toolbox reads its open state with a server snapshot of open', () => {
  const source = readFileSync(new URL('../src/components/UI/MapControls/MapToolbox.tsx', import.meta.url), 'utf8');
  assert.match(source, /useSyncExternalStore\(subscribeToolboxOpen, readToolboxOpen, \(\) => true\)/);
});

test('Escape folds only from the toggle or a strip tool button', () => {
  assert.equal(foldsOnEscape('toggle'), true);
  assert.equal(foldsOnEscape('tool'), true);
  assert.equal(foldsOnEscape('other'), false);
  assert.equal(escapeFocus(true, false), 'toggle');
  assert.equal(escapeFocus(false, true), 'tool');
  assert.equal(escapeFocus(false, false), 'other');
  // The toggle wins even if a stray strip class also matched.
  assert.equal(escapeFocus(true, true), 'toggle');
});

test('the Escape fold is in-memory only and does not swallow the same press from other layers', () => {
  const source = readFileSync(new URL('../src/components/UI/MapControls/MapToolbox.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /writeToolboxOpen\(false\)/);
  assert.match(source, /setEscapedOpen\(true\)/);
  assert.match(source, /foldsOnEscape\(focus\)/);
  assert.match(source, /stripRef\.current\?\.contains\(active\)/);
  // The fan capture must not stop propagating: radar drag-cancel and the front window still see Escape.
  assert.doesNotMatch(source, /stopPropagation/);
  assert.match(source, /escapeFocus\(/);
  // The guard runs before the fold, so an unknown focus target cannot fold the strip.
  assert.ok(source.indexOf('if (!foldsOnEscape(focus)) return;') < source.indexOf('setEscapedOpen(true)'));
});

test('the closed strip is inert, so its buttons leave the tab order', () => {
  const source = readFileSync(new URL('../src/components/UI/MapControls/MapToolbox.tsx', import.meta.url), 'utf8');
  assert.match(source, /role="group" aria-label="Map tools" inert=\{!open\}/);
});

test('the tooltip follows keyboard focus, not a mouse click', () => {
  const css = readFileSync(new URL('../src/components/UI/MapControls/MapToolbox.module.css', import.meta.url), 'utf8');
  assert.match(css, /\.slot:has\(:focus-visible\) \.tip/);
  assert.doesNotMatch(css, /:focus-within/);
});

test('a disabled strip tool is focusable and carries its reason in the accessible name', () => {
  const source = readFileSync(new URL('../src/components/UI/MapControls/MapToolbar.tsx', import.meta.url), 'utf8');
  assert.match(source, /'aria-label': reason \? `\$\{label\}, \$\{reason\}` : label/);
  assert.match(source, /'aria-disabled': disabled \|\| undefined/);
  assert.match(source, /if \(disabled\) return;/);
  assert.match(source, /'aria-keyshortcuts': keyshortcuts/);
  assert.match(source, /title: reason \?/);
  // Desktop keeps the button focusable (aria-disabled only). Phones have no keyboard route, so the chip may
  // keep the native attribute.
  const chipsBranch = source.slice(source.indexOf("if (layout === 'chips'"), source.indexOf('const button = ('));
  const desktopBranch = source.slice(source.indexOf('const button = ('), source.indexOf('if (toolbox)'));
  assert.match(chipsBranch, /disabled=\{disabled\}/);
  assert.doesNotMatch(desktopBranch, /disabled=\{disabled\}/);
});

test('Locate stays focusable while locating and a press is a no-op', () => {
  const source = readFileSync(new URL('../src/components/UI/MapControls/LocationTool.tsx', import.meta.url), 'utf8');
  assert.match(source, /const handleTogglePopup = \(\) => \{\s*\/\/[^\n]*\n\s*if \(isLocating\) return;/);
  assert.match(source, /useShortcuts\(\{ 'tool\.locate': \(\) => \{ if \(isLocating\) return false; handleTogglePopup\(\); \} \}\)/);
  // The outer button explains why it is busy, and the inner GPS button keeps focus instead of going natively disabled.
  assert.match(source, /disabledReason=\{isLocating \? 'Finding your location' : undefined\}/);
  assert.match(source, /onClick=\{handleLocateGPS\}\s*\n\s*aria-disabled=\{isLocating \|\| undefined\}/);
  assert.doesNotMatch(source, /onClick=\{handleLocateGPS\}\s*\n\s*disabled=/);
  assert.match(source, /const handleLocateGPS = \(\) => \{\s*\n\s*if \(isLocating\) return;/);
});

test('the layout feeds the sheet the real split, playback and station state', () => {
  const source = readFileSync(new URL('../src/components/Map/MapLayout.tsx', import.meta.url), 'utf8');
  assert.match(source, /mapShortcutAvailability\(\{/);
  assert.match(source, /isPhone,/);
  assert.match(source, /connected: isConnected,/);
  assert.match(source, /playing: isPlaying,/);
  assert.match(source, /buffering: isBuffering,/);
  assert.match(source, /stationVolumes: volumeStation \? volumeStation\.volumes\.length : null,/);
  // A TDWR publishes too few elevations for the volume tools, so beside one they stay on MRMS.
  assert.match(source, /const volumeStation = nexradStation && !isTdwrSite\(nexradStation\.siteId\) \? nexradStation : null;/);
  assert.match(source, /station: volumeStation,/);
  // Split availability comes from the phone boundary in the helper, not launch-intro readiness here.
  assert.doesNotMatch(source, /splitAvailable:/);
  // The volume buttons wait on the same count the sheet reads.
  assert.match(source, /<RadarVolumeTools map=\{mapInstance\} volume=\{volume\} stationVolumes=\{volumeStation \? volumeStation\.volumes\.length : null\} \/>/);
});

test('the shortcut sheet resets when the layout becomes a phone', () => {
  const source = readFileSync(new URL('../src/components/Map/MapLayout.tsx', import.meta.url), 'utf8');
  assert.match(source, /if \(isPhone && helpOpen\) setHelpOpen\(false\);/);
});
