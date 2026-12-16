import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { bindingFor, inDialog, isInteractive, isTextEntry, mayRun, SHORTCUTS } from '../src/components/Map/keyboard/shortcutRegistry.ts';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Minimal element stand-in: the guards only read these fields.
const el = (tagName, attrs = {}, parentElement = null) => ({
    tagName,
    isContentEditable: attrs.contentEditable === true,
    parentElement,
    getAttribute: name => (name in attrs ? attrs[name] : null),
    hasAttribute: name => name in attrs,
});
const key = (k, extra = {}) => ({ key: k, repeat: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, ...extra });
const def = id => SHORTCUTS.find(row => row.id === id);

test('every binding id and key is unique, so no two rows can fight over one key', () => {
    const ids = SHORTCUTS.map(row => row.id);
    assert.equal(new Set(ids).size, ids.length);
    const keys = SHORTCUTS.flatMap(row => row.keys.map(k => (k.length === 1 ? k.toLowerCase() : k)));
    assert.equal(new Set(keys).size, keys.length, 'a key is bound twice');
});

test('every row has a label and a group the overlay can show', () => {
    const groups = ['Windows', 'Tools', 'Timeline', 'Map', 'General'];
    for (const row of SHORTCUTS) {
        assert.ok(row.label.length > 0, row.id);
        assert.ok(groups.includes(row.group), row.id);
    }
});

test('Ctrl, Meta and Alt never reach a binding', () => {
    assert.equal(bindingFor(key('m', { ctrlKey: true })), null);
    assert.equal(bindingFor(key('m', { metaKey: true })), null);
    assert.equal(bindingFor(key('ArrowLeft', { altKey: true })), null);
    assert.equal(bindingFor(key('m')).id, 'window.layers');
});

test('letters match in either case, and an unbound key matches nothing', () => {
    assert.equal(bindingFor(key('M')).id, 'window.layers');
    assert.equal(bindingFor(key('N')).id, 'timeline.now');
    assert.equal(bindingFor(key('q')), null);
});

test('IME composition and key repeat are refused unless the row allows them', () => {
    assert.equal(mayRun(def('window.layers'), key('m', { isComposing: true }), null), false);
    assert.equal(mayRun(def('window.layers'), key('m', { repeat: true }), null), false);
    assert.equal(mayRun(def('timeline.back'), key('ArrowLeft', { repeat: true }), null), true);
});

test('typing in a field never triggers a letter or Space', () => {
    const input = el('INPUT');
    assert.equal(mayRun(def('window.layers'), key('m'), input), false);
    assert.equal(mayRun(def('timeline.play'), key(' '), input), false);
    assert.equal(mayRun(def('timeline.play'), key(' '), el('DIV', { contentEditable: true })), false);
});

test('a dialog keeps its own keys, except the rows that were always live there', () => {
    const dialog = el('DIALOG', { open: '' });
    const button = el('BUTTON', {}, dialog);
    assert.equal(mayRun(def('window.layers'), key('m'), button), false);
    assert.equal(mayRun(def('timeline.play'), key(' '), button), false);
    assert.equal(mayRun(def('timeline.back'), key('ArrowLeft'), button), true);
    assert.equal(mayRun(def('window.search'), key('/'), button), true);
});

test('Space leaves focused controls alone, but plays from the timeline slider and the body', () => {
    assert.equal(mayRun(def('timeline.play'), key(' '), el('BUTTON')), false);
    assert.equal(mayRun(def('timeline.play'), key(' '), el('DIV', { role: 'checkbox' })), false);
    assert.equal(mayRun(def('timeline.play'), key(' '), el('DIV', { role: 'slider', 'aria-label': 'Map time' })), true);
    assert.equal(mayRun(def('timeline.play'), key(' '), el('DIV', { role: 'slider', 'aria-label': 'Opacity' })), false);
    assert.equal(mayRun(def('timeline.play'), key(' '), el('BODY')), true);
    assert.equal(mayRun(def('timeline.play'), key(' '), null), true);
});

test('isTextEntry: fields, selects and contenteditable only', () => {
    assert.equal(isTextEntry(el('TEXTAREA')), true);
    assert.equal(isTextEntry(el('SELECT')), true);
    assert.equal(isTextEntry(el('DIV', { contentEditable: true })), true);
    assert.equal(isTextEntry(el('BUTTON')), false);
    assert.equal(isTextEntry(null), false);
});

test('isInteractive: controls yes, the timeline slider and plain elements no', () => {
    assert.equal(isInteractive(el('BUTTON')), true);
    assert.equal(isInteractive(el('A', { href: '#' })), true);
    assert.equal(isInteractive(el('DIV', { role: 'tab' })), true);
    assert.equal(isInteractive(el('DIV', { role: 'slider', 'aria-label': 'Map time' })), false);
    assert.equal(isInteractive(el('CANVAS')), false);
    assert.equal(isInteractive(null), false);
});

test('inDialog: open dialogs and role=dialog ancestors, not closed dialogs', () => {
    const openDialog = el('DIALOG', { open: '' });
    assert.equal(inDialog(el('BUTTON', {}, openDialog)), true);
    assert.equal(inDialog(el('DIV', { role: 'dialog' })), true);
    assert.equal(inDialog(el('DIALOG')), false);
    assert.equal(inDialog(el('DIV', {}, el('MAIN'))), false);
    assert.equal(inDialog(null), false);
});

const CONSUMERS = {
    'src/components/Map/ui/floating/FloatingWindowLayer.tsx': 1,
    'src/components/Map/ui/split/useSplitView.ts': 0,
    'src/components/UI/MapControls/RadarVolumeTools.tsx': 1,
    'src/components/Map/hooks/useMapTimelineControls.ts': 0,
};

test('only the named Escape captures listen to keydown directly; the rest go through useShortcuts', () => {
    for (const [path, expected] of Object.entries(CONSUMERS)) {
        const count = read(path).match(/addEventListener\('keydown'/g)?.length ?? 0;
        assert.equal(count, expected, path);
    }
});

test('the timeline bar leaves arrows, N and Space to the shared handler, so each runs once', () => {
    const source = read('src/components/Map/ui/timeline/TimelineBar.tsx');
    assert.doesNotMatch(source, /'ArrowLeft'|'ArrowRight'|event\.key === ' '|event\.key === 'n'/);
    assert.match(source, /'PageUp'|PageUp/);
});

test('Space is registered once, from the layout that owns togglePlay', () => {
    assert.match(read('src/components/Map/MapLayout.tsx'), /useShortcuts\(\{\s*'timeline\.play'/);
});
