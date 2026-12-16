import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';

const root = new URL('../', import.meta.url).pathname;
const read = path => readFileSync(join(root, path), 'utf8');

// Desktop shortcuts (M/A/H/S/V/B, Space, arrows) are ignored while an element with a dialog role
// has focus, through `closest('dialog[open], [role="dialog"]')`. A window that renders a dialog role
// would silently disable them, so every component that renders one is listed here on purpose.
const DIALOG_MARKUP = /<dialog\b|(?<!\[)role=["']dialog["']|setAttribute\(\s*['"]role['"]\s*,\s*['"]dialog['"]\s*\)/;
const KNOWN_DIALOG_FILES = [
    'src/components/Map/ui/MapClickContentPicker.tsx',
    'src/components/Map/ui/shortcuts/ShortcutOverlay.tsx',
    'src/components/Map/utils/discussionModal.ts',
    'src/components/Map/ui/mobile/MapSheet.tsx',
    'src/components/UI/Modals/AlertDetailsModal.tsx',
    // The Settings window is modal: map shortcuts are meant to stop while it is open.
    'src/components/UI/Panels/settings/SettingsDialog.tsx',
];

function sourceFiles(dir) {
    return readdirSync(join(root, dir), { recursive: true })
        .filter(name => /\.(tsx?|jsx?)$/.test(name))
        .map(name => relative(root, join(root, dir, name)).split(sep).join('/'));
}

test('FloatingWindow renders no dialog role, so the window shortcuts keep working', () => {
    const source = read('src/components/Map/ui/floating/FloatingWindow.tsx');
    assert.doesNotMatch(source, DIALOG_MARKUP);
    assert.doesNotMatch(source, /aria-modal/);
});

test('only the known components render a dialog role in the map and UI folders', () => {
    const files = [...sourceFiles('src/components/Map'), ...sourceFiles('src/components/UI')];
    const found = files.filter(file => DIALOG_MARKUP.test(read(file))).sort();
    assert.deepEqual(found, [...KNOWN_DIALOG_FILES].sort());
});
