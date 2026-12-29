import assert from 'node:assert/strict';
import test from 'node:test';
import { getGoesBand } from '@edgewarn/web-utils/goes';
import { GoesMapLibreLayer } from '../src/components/Map/maplibre/GoesMapLibreLayer.ts';
import { setGoesFrames } from '../src/components/Map/layers/goes/goesSource.ts';
import { goesViewKey } from '../src/components/Map/layers/goes/goesView.ts';

const STAMP = '20261222-200117';
const band = getGoesBand('GOES_ABI_C13_BrightnessTemp');

/** Any GL call answers with a truthy object. */
const gl = new Proxy({}, { get: () => () => ({}) });

/** A map over the West Coast at zoom 5, which both satellites' CONUS sectors cover. */
const map = {
    getBounds: () => ({ getWest: () => -128, getSouth: () => 34, getEast: () => -114, getNorth: () => 44 }),
    getZoom: () => 5,
    getCanvas: () => ({ addEventListener() {}, removeEventListener() {} }),
    triggerRepaint() {}, on() {}, off() {},
};

test('switching satellite drops the old one\'s tiles and asks for the same sector from the other bucket', () => {
    globalThis.window = { devicePixelRatio: 1 };
    try {
        for (const [satellite, n] of [['east', 19], ['west', 18]]) {
            setGoesFrames(goesViewKey(band.id, satellite, 'C'), [{ timestamp: STAMP, band: { key: `G${n}`, size: 4e6 }, mcmip: null, satellite: `G${n}`, baseUrl: `https://noaa-goes${n}.s3.amazonaws.com` }]);
        }
        const requests = [], dropped = [], footprints = [];
        const pipeline = {
            setPinned() {}, dropFrames: (prefix) => dropped.push(prefix), onEvict: () => () => {}, get: () => undefined,
            request({ frame, tiles, source }) {
                requests.push({ frame, tiles, url: source(0).url });
                return { cancel() {}, settled: new Promise(() => {}) };
            },
        };
        const layer = new GoesMapLibreLayer({ band, satellite: 'east', sector: 'C', timestamp: STAMP, colormap: null, pipeline, onFootprint: (f) => footprints.push(f) });
        layer.onAdd(map, gl);
        const east = requests.splice(0);
        // The same sector and the same scan time: only the satellite differs.
        layer.setView('west', 'C', STAMP);
        assert.deepEqual(dropped, [`${goesViewKey(band.id, 'east', 'C')}|`]);
        assert.ok(east.every((r) => r.url === 'https://noaa-goes19.s3.amazonaws.com/G19'));
        assert.ok(requests.length > 0 && requests.every((r) => r.url === 'https://noaa-goes18.s3.amazonaws.com/G18'));
        assert.notEqual(east[0].frame, requests[0].frame);
        assert.notDeepEqual(east[0].tiles, requests[0].tiles, 'tiles are chosen on the other satellite\'s own grid');
        // Empty until the new grid is known, so the old outline never stands for the new satellite.
        assert.deepEqual(footprints.map((f) => [f.satellite, f.ring.length > 0]), [['east', true], ['west', false], ['west', true]]);
        requests.length = 0;
        layer.setView('west', 'C', STAMP);
        assert.equal(requests.length, 0, 'the same view again asks for nothing');
    } finally {
        delete globalThis.window;
    }
});
