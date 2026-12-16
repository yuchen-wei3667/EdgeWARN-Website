import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SHORTCUTS } from '../src/components/Map/keyboard/shortcutRegistry.ts';
import { placeCard } from '../src/components/Map/ui/tour/tourGeometry.ts';
import { progressWithinTool, toolPosition, TOUR_STEPS, TOUR_TOOL_ORDER, TOUR_TOOLS } from '../src/components/Map/ui/tour/tourSteps.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('every tool opens on a rail stop and is explained by stops inside its window', () => {
    for (const tool of TOUR_TOOL_ORDER) {
        const own = TOUR_STEPS.filter((step) => step.tool === tool);
        assert.equal(own[0].part, null, `${tool} starts on its rail button`);
        assert.ok(own.length > 1, `${tool} explains at least one selector`);
        assert.ok(own.slice(1).every((step) => step.part !== null));
    }
    assert.deepEqual(TOUR_STEPS.map((step) => step.tool).filter((tool, i, all) => all.indexOf(tool) === i), [...TOUR_TOOL_ORDER]);
});

test('step ids are unique and each anchor names a data-tour attribute', () => {
    const ids = TOUR_STEPS.map((step) => step.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const step of TOUR_STEPS) assert.match(step.anchor, /^\[data-tour="[\w-]+"\]$/);
});

test('every anchor is present in the components that render it', () => {
    const sources = [
        'src/components/Map/ui/SideRail.tsx',
        'src/components/UI/Panels/layerPicker/LayerPicker.tsx',
        'src/components/Map/ui/models/ModelsWindow.tsx',
        'src/components/Map/ui/models/RunMenu.tsx',
        'src/components/UI/Panels/AlertListPanel.tsx',
        'src/components/Map/ui/split/SplitStrip.tsx',
        'src/components/Map/ui/split/SplitDivider.tsx',
    ].map(read).join('\n');
    for (const step of TOUR_STEPS) {
        const name = step.anchor.match(/"([\w-]+)"/)[1];
        // The rail builds its attribute from the item id: data-tour={`rail-${item}`}.
        const found = name.startsWith('rail-') ? sources.includes('data-tour={`rail-${item}`}') : sources.includes(`"${name}"`) || sources.includes(`'${name}'`);
        assert.ok(found, `${step.id} points at ${name}, which no component renders`);
    }
});

test('the shortcut shown on a rail stop is the one the registry binds to that rail button', () => {
    // The rail reads its key labels from the registry (SideRail RAIL_SHORTCUT), so the tour checks the registry.
    const railIds = { layers: 'window.layers', models: 'window.models', alerts: 'window.alerts', split: 'map.split' };
    const rail = read('src/components/Map/ui/SideRail.tsx');
    for (const tool of TOUR_TOOL_ORDER) {
        const id = railIds[tool];
        assert.ok(id, `${tool} has a registry row`);
        assert.match(rail, new RegExp(`'${id.replace('.', '\\.')}'`), `${tool} advertises ${id}`);
        const row = SHORTCUTS.find((def) => def.id === id);
        assert.equal(TOUR_TOOLS[tool].key, row.keys[0].toUpperCase(), `${tool} shortcut`);
    }
});

test('progress counts within a tool and across tools', () => {
    const at = TOUR_STEPS.findIndex((step) => step.id === 'models-fields');
    assert.deepEqual(progressWithinTool(TOUR_STEPS, at), { at: 3, of: 4 });
    assert.deepEqual(toolPosition(TOUR_STEPS, at), { tool: 1, tools: 4 });
});

const view = { w: 1200, h: 800 };
const card = { w: 272, h: 180 };
const base = { view, card, gap: 18, edge: 12 };

test('the card sits right of the window that holds the target, not over it', () => {
    const host = { x: 60, y: 20, w: 350, h: 640 };
    const placed = placeCard({ ...base, target: { x: 80, y: 60, w: 300, h: 28 }, host });
    assert.equal(placed.x, host.x + host.w + base.gap);
    assert.equal(placed.flip, false);
});

test('with no room on the right the card goes left and flips its arrow', () => {
    const host = { x: 800, y: 20, w: 380, h: 600 };
    const placed = placeCard({ ...base, target: { x: 820, y: 100, w: 200, h: 30 }, host });
    assert.equal(placed.flip, true);
    assert.equal(placed.x, host.x - base.gap - card.w);
});

test('the card stays inside the viewport and its arrow stays on the card', () => {
    const placed = placeCard({ ...base, target: { x: 4, y: 790, w: 40, h: 40 }, host: null });
    assert.ok(placed.y + card.h <= view.h - base.edge);
    assert.ok(placed.arrowY >= base.gap && placed.arrowY <= card.h - base.gap);
});

test('tour styles take every size, colour and duration from the token block', () => {
    const css = read('src/components/Map/ui/tour/MapTour.module.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const offenders = [];
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (body.split(';').some((declaration) => declaration.trim().startsWith('--tour-'))) continue;
        const bare = body.replace(/var\(--[\w-]+(?:,[^)]*)?\)/g, '');
        for (const found of bare.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg|vmax|turn)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
            offenders.push(`${selector.trim()} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('the tour respects reduced motion and has no width breakpoint', () => {
    const css = read('src/components/Map/ui/tour/MapTour.module.css');
    assert.deepEqual([...css.matchAll(/@media\s*([^{]+)\{/g)].map((m) => m[1].trim()), ['(prefers-reduced-motion: reduce)']);
});

test('the tour card is not a dialog, so the M/H/A/S shortcuts keep working while it is up', () => {
    const source = read('src/components/Map/ui/tour/MapTour.tsx');
    assert.doesNotMatch(source, /role="dialog"|<dialog/);
});
