import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getBeforeId, LAYER_SLOT, trackLayer, unregisterLayerSlot } from '../src/components/Map/maplibre/layerOrder.ts';

const css = readFileSync(new URL('../src/components/Map/ui/split/SplitView.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function rules(source) {
    const out = [];
    const pattern = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = pattern.exec(source))) out.push({ selector: match[1].trim(), body: match[2] });
    return out;
}
const isTokenRule = (rule) => rule.body.split(';').map((part) => part.trim()).filter(Boolean).some((declaration) => declaration.startsWith('--split-'));

test('the split view styles use tokens, not raw colors or sizes', () => {
    const offenders = [];
    for (const rule of rules(css).filter((r) => !isTokenRule(r))) {
        const body = rule.body.replace(/var\(--[\w-]+\)/g, '');
        for (const found of body.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
            offenders.push(`${rule.selector} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
});

test('px appears only for hairline, focus and stroke widths in the token block', () => {
    const tokenBlock = rules(css).find(isTokenRule)?.body ?? '';
    const pxTokens = [...tokenBlock.matchAll(/(--split-[\w-]+):\s*[^;]*\dpx/g)].map((m) => m[1]);
    assert.deepEqual(pxTokens.sort(), ['--split-cross-stroke', '--split-focus-width', '--split-hairline']);
});

test('the divider has no resize handle: the split is always half and half', () => {
    assert.match(css, /grid-template-columns:\s*minmax\(0, 1fr\) var\(--split-divider-w\) minmax\(0, 1fr\)/);
    assert.doesNotMatch(css, /col-resize/);
});

test('the right map stands in 3D only while the camera does: both follow the main map\'s model', () => {
    const map = readFileSync(new URL('../src/components/Map/InteractiveMap.tsx', import.meta.url), 'utf8');
    assert.match(map, /useReliefCamera\(reliefMaps, mapLayers\.modelRelief\.on && mapLayers\.activeModelField !== null\)/);
    assert.match(map, /modelRelief=\{mapLayers\.activeModelField !== null \? reliefScaleOf\(layers\.modelRelief\) : null\}/);
});

function fakeMap(ids) {
    return { getStyle: () => ({ layers: ids.map((id) => ({ id })) }), getLayer: (id) => ids.includes(id) };
}

test('layer order is kept per map, so removing a layer on one map leaves the other alone', () => {
    const left = fakeMap(['storm-cells-fill']);
    const right = fakeMap(['storm-cells-fill']);
    trackLayer(left, 'storm-cells-fill', LAYER_SLOT.cells);
    trackLayer(right, 'storm-cells-fill', LAYER_SLOT.cells);
    unregisterLayerSlot(right, 'storm-cells-fill');
    assert.equal(getBeforeId(left, LAYER_SLOT.raster), 'storm-cells-fill');
    assert.equal(getBeforeId(right, LAYER_SLOT.raster), undefined);
    unregisterLayerSlot(null, 'storm-cells-fill');
});
