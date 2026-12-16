import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { clampPosition, clampRect, defaultRect } from '../src/components/Map/ui/floating/floatingGeometry.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const metrics = {
    boundsW: 80, boundsH: 50, barH: 2.5, inset: 0.75, gap: 0.75,
    minW: 17, minH: 9, maxW: 44, maxH: 64, resizeStep: 0.5,
    sizes: { layers: { w: 22, h: 40 }, alerts: { w: 22, h: 30 }, connection: { w: 20, h: 26 }, volume: { w: 38, h: 31 } },
    toolClear: 4.5,
};

test('windows open top left (layers), top right (alerts) and top right below alerts (connection)', () => {
    const layers = defaultRect('layers', metrics);
    const alerts = defaultRect('alerts', metrics);
    const connection = defaultRect('connection', metrics);
    assert.deepEqual([layers.x, layers.y], [0.75, 0.75]);
    assert.equal(alerts.x + alerts.w, metrics.boundsW - metrics.inset);
    assert.equal(alerts.y, 0.75);
    assert.equal(connection.x + connection.w, metrics.boundsW - metrics.inset);
    assert.ok(connection.y >= alerts.y + alerts.h);
});

test('Radar volume opens at the bottom right, clear of the map tools rail', () => {
    const volume = defaultRect('volume', metrics);
    assert.equal(volume.w, 38);
    assert.equal(volume.x + volume.w, metrics.boundsW - metrics.inset - metrics.toolClear);
    assert.equal(volume.y + volume.h, metrics.boundsH - metrics.inset);
    const small = defaultRect('volume', { ...metrics, boundsW: 30, boundsH: 20 });
    assert.ok(small.x >= 0 && small.y >= 0 && small.x + small.w <= 30 && small.h <= 20 - 2 * metrics.inset + 1e-9);
});

test('a window cannot be dragged so its title bar leaves the map', () => {
    assert.deepEqual(clampPosition(-5, -5, 22, metrics), { x: 0, y: 0 });
    assert.deepEqual(clampPosition(500, 500, 22, metrics), { x: metrics.boundsW - 22, y: metrics.boundsH - metrics.barH });
});

test('shrinking the map pulls windows back inside and caps their size', () => {
    const small = { ...metrics, boundsW: 30, boundsH: 20 };
    const rect = clampRect({ x: 60, y: 40, w: 44, h: 60 }, small);
    assert.ok(rect.x + rect.w <= small.boundsW);
    assert.ok(rect.w <= small.boundsW && rect.h <= small.boundsH);
    assert.ok(rect.y <= small.boundsH - small.barH);
});

test('sizes stay between the minimum and maximum', () => {
    const rect = clampRect({ x: 1, y: 1, w: 2, h: 2 }, metrics);
    assert.equal(rect.w, metrics.minW);
    assert.equal(rect.h, metrics.minH);
});

test('floating panel styles take every size, colour and duration from the token block', () => {
    for (const path of ['src/components/Map/ui/floating/FloatingWindow.module.css', 'src/components/UI/Panels/layerPicker/layerPicker.module.css']) {
        const css = read(path).replace(/\/\*[\s\S]*?\*\//g, '');
        // Rules are split on braces; the token rule is the one that only declares --ew-float-* properties plus the layer's own box.
        for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            if (selector.trim().startsWith('.layer {') || selector.trim() === '.layer') continue;
            // A rule that only declares custom properties (apart from its own box) is a token block.
            const declarations = body.split(';').map((part) => part.trim()).filter(Boolean);
            if (declarations.some((declaration) => declaration.startsWith('--')) && declarations.every((declaration) => declaration.startsWith('--') || /^min-width:\s*0$/.test(declaration))) continue;
            const stripped = body.replace(/var\(--[\w-]+\)/g, '').replace(/'[^']*'/g, '');
            for (const [value] of stripped.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|vh|vw|turn)(?![\w])/gi)) {
                assert.fail(`${path}: raw value "${value}" in ${selector.trim()}`);
            }
        }
    }
});

test('floating panels use no inline style objects', () => {
    for (const path of [
        'src/components/Map/ui/floating/FloatingWindow.tsx',
        'src/components/Map/ui/floating/FloatingWindowLayer.tsx',
        'src/components/UI/Panels/layerPicker/LayerPicker.tsx',
        'src/components/UI/Panels/layerPicker/LayerFamilyRow.tsx',
        'src/components/UI/Panels/layerPicker/LayerToggleRow.tsx',
        'src/components/UI/Panels/layerPicker/OpacityControl.tsx',
        'src/components/UI/Panels/layerPicker/LayerExtras.tsx',
    ]) assert.ok(!/style=\{\{/.test(read(path)), `${path} has a style object`);
});

test('floating windows use the accessible custom resize handle and front chrome', () => {
    const css = read('src/components/Map/ui/floating/FloatingWindow.module.css');
    const tsx = read('src/components/Map/ui/floating/FloatingWindow.tsx');
    assert.doesNotMatch(css, /resize\s*:/);
    assert.match(css, /\.resizeHandle/);
    assert.match(css, /--ew-float-resize-step:/);
    assert.match(css, /--ew-float-back-text:/);
    assert.match(css, /--ew-float-lift-shadow:/);
    assert.doesNotMatch(css, /--ew-float-drag-opacity/);
    assert.match(tsx, /aria-label=\{`Resize \$\{label\}`\}/);
    assert.match(tsx, /data-front=\{isFront\}/);
    assert.match(tsx, /isFront && .*escapeHint/);
    assert.match(tsx, /onFocusCapture=\{raise\}/);
    assert.match(tsx, /ArrowRight/);
});

test('Settings opens as one modal on both layouts, and phones show one panel at a time in the sheet', () => {
    const layout = read('src/components/Map/MapLayout.tsx');
    assert.match(layout, /<SettingsDialog open=\{isSettingsOpen\}[^>]*phone=\{isPhone\}/);
    assert.match(layout, /<MapSheet[\s\S]*?panel=\{mobilePanel\}/);
    // One source for the layout switch: no Tailwind md: classes deciding phone vs desktop on the map route.
    assert.doesNotMatch(layout, /\bmd:(?:hidden|block|flex)\b/);
    assert.match(layout, /useMediaQuery\(MAP_COMPACT_QUERY\)/);
});
