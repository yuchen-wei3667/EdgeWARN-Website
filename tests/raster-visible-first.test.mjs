import assert from 'node:assert/strict';
import test from 'node:test';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { getGoesBand, goesFrameKey } from '@edgewarn/web-utils/goes';
import { MrmsMapLibreLayer } from '../src/components/Map/maplibre/MrmsMapLibreLayer.ts';
import { GoesMapLibreLayer } from '../src/components/Map/maplibre/GoesMapLibreLayer.ts';
import { setGoesFrames } from '../src/components/Map/layers/goes/goesSource.ts';
import { ringTiles, tileId } from '../src/utils/helpers/tiles.ts';

const STAMP = '20261221-200000';

/** Any GL call answers with a truthy object. */
const gl = new Proxy({}, { get: () => () => ({}) });

/** A map over the central plains at zoom 7, where a view covers a few tiles and the ring around it several more. */
const map = {
    getBounds: () => ({ getWest: () => -99, getSouth: () => 37, getEast: () => -93, getNorth: () => 41 }),
    getZoom: () => 7,
    getCanvas: () => ({ addEventListener() {}, removeEventListener() {} }),
    triggerRepaint() {}, on() {}, off() {},
};

function fakePipeline() {
    const requests = [];
    return {
        requests,
        setPinned() {}, dropProduct() {}, dropFrames() {}, onEvict: () => () => {}, get: () => undefined,
        request({ tiles, priority }) {
            let settle;
            const settled = new Promise((r) => { settle = r; });
            if (!tiles.length) settle();
            requests.push({ tiles, priority, settle });
            return { cancel() {}, settled };
        },
    };
}

function mrmsLayer(pipeline, options) {
    return new MrmsMapLibreLayer({ product: getMrmsProduct('MergedReflectivityQCComposite_00.50'), timestamp: STAMP, colormap: null, pipeline, ...options });
}
function goesLayer(pipeline, options) {
    const band = getGoesBand('GOES_ABI_C13_BrightnessTemp');
    setGoesFrames(goesFrameKey(band.id, 'C'), [{ timestamp: STAMP, band: { key: 'k', size: 4e6 }, mcmip: null }]);
    return new GoesMapLibreLayer({ band, satellite: 'east', sector: 'C', timestamp: STAMP, colormap: null, pipeline, ...options });
}

for (const [name, make] of [['MRMS', mrmsLayer], ['GOES', goesLayer]]) {
    test(`${name}: the view is asked for ahead of the ring around it, and shows the frame without waiting for it`, async () => {
        globalThis.window = { devicePixelRatio: 1 };
        try {
            const pipeline = fakePipeline();
            const shown = [];
            const layer = make(pipeline, { onFrameShown: (timestamp) => shown.push(timestamp) });
            layer.onAdd(map, gl);
            const [view, ring] = pipeline.requests;
            assert.ok(view.tiles.length > 0 && ring.tiles.length > view.tiles.length);
            assert.ok(view.priority < ring.priority);
            assert.deepEqual(ringTiles(ring.tiles, view.tiles), ring.tiles, 'no tile is in both');
            assert.deepEqual(shown, []);
            view.settle();
            await new Promise((r) => setTimeout(r));
            assert.deepEqual(shown, [STAMP], 'shown with the ring still loading');

            pipeline.requests.length = 0;
            layer.setPlaying(true);
            assert.deepEqual(pipeline.requests[1].tiles, [], 'playback has no ring');
            layer.dispose();
        } finally { delete globalThis.window; }
    });
}

test('ringTiles keeps the order of what is left', () => {
    const at = (tx) => ({ level: 1, tx, ty: 0 });
    assert.deepEqual(ringTiles([at(3), at(1), at(2)], [at(1)]).map(tileId), ['1/3/0', '1/2/0']);
});
