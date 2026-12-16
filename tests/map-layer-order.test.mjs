import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getBeforeId, keepGeographicBoundariesAboveImagery, LAYER_SLOT, trackLayer,
} from '../src/components/Map/maplibre/layerOrder.ts';

const basemap = () => [
    { id: 'land', type: 'fill', 'source-layer': 'landcover' },
    { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], minzoom: 0, maxzoom: 24 },
    { id: 'state', type: 'line', 'source-layer': 'boundary' },
    { id: 'country', type: 'line', 'source-layer': 'boundary' },
    { id: 'road', type: 'line', 'source-layer': 'transportation' },
    { id: 'city', type: 'symbol', 'source-layer': 'place' },
];

function fakeMap(loaded = true) {
    const listeners = new Map();
    const map = {
        layers: basemap(),
        getStyle: () => ({ layers: map.layers }),
        getLayer: (id) => map.layers.find((layer) => layer.id === id),
        isStyleLoaded: () => loaded,
        on: (event, callback) => listeners.set(event, callback),
        emit: (event) => listeners.get(event)?.(),
        addLayer: (layer, before) => {
            map.layers.push(layer);
            map.moveLayer(layer.id, before);
        },
        moveLayer: (id, before) => {
            const layer = map.getLayer(id);
            assert.ok(layer);
            map.layers = map.layers.filter((item) => item.id !== id);
            const index = before === undefined ? map.layers.length : map.layers.findIndex((item) => item.id === before);
            assert.ok(index >= 0);
            map.layers.splice(index, 0, layer);
        },
    };
    return map;
}

function addOverlay(map, id, slot) {
    map.layers.push({ id });
    map.moveLayer(id, getBeforeId(map, slot));
    trackLayer(map, id, slot);
}

test('boundaries stay above imagery in any insertion order and below operational overlays', () => {
    for (const slots of [
        [LAYER_SLOT.raster, LAYER_SLOT.rasterModel, LAYER_SLOT.alerts, LAYER_SLOT.draw],
        [LAYER_SLOT.draw, LAYER_SLOT.alerts, LAYER_SLOT.rasterModel, LAYER_SLOT.raster],
    ]) {
        const map = fakeMap();
        keepGeographicBoundariesAboveImagery(map);
        for (const slot of slots) addOverlay(map, slot, slot);
        assert.deepEqual(map.layers.map((layer) => layer.id), [
            'land', 'water', 'road', 'city', LAYER_SLOT.raster, LAYER_SLOT.rasterModel,
            'state', 'country', 'ew-land-boundary-water', LAYER_SLOT.alerts, LAYER_SLOT.draw,
        ]);
    }
});

test('initial style loading and style replacement restore boundary order on each map', () => {
    const map = fakeMap(false);
    keepGeographicBoundariesAboveImagery(map);
    assert.equal(map.layers.at(-1).id, 'city');
    map.emit('style.load');
    assert.equal(getBeforeId(map, LAYER_SLOT.raster), 'state');
    map.layers = basemap();
    addOverlay(map, 'alerts', LAYER_SLOT.alerts);
    map.emit('style.load');
    assert.deepEqual(map.layers.map((layer) => layer.id), ['land', 'water', 'road', 'city', 'state', 'country', 'ew-land-boundary-water', 'alerts']);
    const other = fakeMap();
    assert.equal(getBeforeId(other, LAYER_SLOT.raster), undefined);
    keepGeographicBoundariesAboveImagery(other);
    assert.equal(getBeforeId(other, LAYER_SLOT.raster), 'state');
});


test('land outlines reuse water geometry and filters without lifting fills or adding duplicates', () => {
    const map = fakeMap();
    keepGeographicBoundariesAboveImagery(map);
    map.emit('style.load');
    const outlines = map.layers.filter((layer) => layer.id === 'ew-land-boundary-water');
    assert.equal(outlines.length, 1);
    const water = map.getLayer('water');
    assert.equal(outlines[0].type, 'line');
    assert.equal(outlines[0].source, water.source);
    assert.equal(outlines[0]['source-layer'], water['source-layer']);
    assert.deepEqual(outlines[0].filter, water.filter);
    assert.equal(outlines[0].minzoom, water.minzoom);
    assert.equal(outlines[0].maxzoom, water.maxzoom);
    assert.equal(map.layers[1], water);
});
