import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ensureGeoJSONSource } from '../src/components/Map/maplibre/geojsonUtils.ts';
import { resolveMapPixelRatio } from '../src/components/Map/maplibre/mapPixelRatio.ts';

const EMPTY = { type: 'FeatureCollection', features: [] };

test('ensuring an existing GeoJSON source never replaces its data', () => {
    let setDataCalls = 0;
    let addSourceCalls = 0;
    const existing = { type: 'geojson', setData: () => setDataCalls++ };
    const map = {
        getSource: () => existing,
        addSource: () => addSourceCalls++,
    };

    ensureGeoJSONSource(map, 'alerts', EMPTY);

    assert.equal(setDataCalls, 0);
    assert.equal(addSourceCalls, 0);
});

test('ensuring a missing GeoJSON source uses the supplied initial data', () => {
    const initial = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: null }] };
    let added;
    const map = {
        getSource: () => undefined,
        addSource: (id, source) => { added = { id, source }; },
    };

    ensureGeoJSONSource(map, 'alerts', initial);

    assert.equal(added.id, 'alerts');
    assert.equal(added.source.data, initial);
});

test('radar readiness publication is guarded by its last signature', () => {
    const source = readFileSync(new URL('../src/components/Map/maplibre/useRadarMapLibreLayer.ts', import.meta.url), 'utf8');
    assert.match(source, /if \(signature === publishedReadySignatureRef\.current\) return/);
});

test('performance map quality caps high-DPI rendering while native quality remains available', () => {
    assert.equal(resolveMapPixelRatio('performance', 3), 1);
    assert.equal(resolveMapPixelRatio('performance', 0.75), 0.75);
    assert.equal(resolveMapPixelRatio('native', 3), 3);
    assert.equal(resolveMapPixelRatio('native', Number.NaN), 1);
});
