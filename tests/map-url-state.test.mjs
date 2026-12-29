import assert from 'node:assert/strict';
import test from 'node:test';

import {
    DEFAULT_OVERLAYS, MAP_URL_KEYS, OVERLAY_TOKENS, mergeMapUrl, parseMapUrl, serializeMapUrl,
} from '../src/components/Map/url/mapUrlState.ts';
import { applyOverlayTokens, readOverlayTokens } from '../src/components/Map/url/layerTokens.ts';

const parse = (text) => parseMapUrl(new URLSearchParams(text));
const MRMS = 'MergedReflectivityQCComposite_00.50';

const snapshot = (overrides = {}) => ({
    view: null,
    on: new Set(DEFAULT_OVERLAYS),
    mrms: MRMS,
    defaultMrms: MRMS,
    goes: null,
    goesSatellite: 'east',
    defaultGoesSatellite: 'east',
    goesSector: 'C',
    defaultGoesSector: 'C',
    model: null,
    run: null,
    product: null,
    nexrad: null,
    time: null,
    archive: null,
    alertId: null,
    focusCell: null,
    ...overrides,
});
const write = (overrides) => serializeMapUrl(snapshot(overrides)).toString();

test('the default view has no query', () => {
    assert.equal(write(), '');
});

test('camera rounds to 4, 4 and 2 places without trailing zeros', () => {
    assert.equal(write({ view: { lat: 40.71280001, lon: -74.006, zoom: 8.123456 } }), 'lat=40.7128&lon=-74.006&zoom=8.12');
});

test('a changed overlay set writes v=1 and the full set in canonical order', () => {
    const on = new Set(['plots', 'cells', 'spc2']);
    assert.equal(write({ on }), 'v=1&layers=cells%2Cspc2%2Cplots');
    const { state } = parse('v=1&layers=cells,spc2,metar');
    assert.equal(state.overlays.absolute, true);
    assert.deepEqual([...state.overlays.on].sort(), ['cells', 'plots', 'spc2']);
});

test('all overlays off is written as an empty layers value, not left out', () => {
    const text = write({ on: new Set() });
    assert.equal(text, 'v=1&layers=');
    const { state } = parse(text);
    assert.equal(state.overlays.absolute, true);
    assert.equal(state.overlays.on.size, 0);
});

test('a link without v keeps the additive meaning, and legacy tokens map to today\'s days', () => {
    const { state, notes } = parse('lat=40&lon=-74&zoom=7&layers=cells,spc,wpc-ero,wpc-winter,radar,alerts');
    assert.equal(state.overlays.absolute, false);
    assert.deepEqual([...state.overlays.on].sort(), ['cells', 'ero1', 'spc1', 'wssi1']);
    assert.equal(state.radarOnly, true);
    assert.deepEqual(notes, []);
});

test('existing dashboard links parse as before', () => {
    const cell = parse('lat=40.7&lon=-73.9&zoom=9&layers=cells&focusCell=12');
    assert.deepEqual(cell.state.view, { lat: 40.7, lon: -73.9, zoom: 9 });
    assert.equal(cell.state.focusCell, '12');
    assert.equal(parse('alertId=abc').state.alertId, 'abc');
    assert.equal(parse('id=abc').state.alertId, 'abc');
    assert.equal(parse('model=rrfs&field=HRRR_REFC').state.model, 'rrfs');
});

test('a bad position, run, station or time is dropped with a note', () => {
    const { state, notes } = parse('lat=95&lon=10&run=nope&radar=toolong&t=yesterday&layers=nonsense');
    assert.equal(state.view, null);
    assert.equal(state.run, null);
    assert.equal(state.nexrad, null);
    assert.equal(state.time, null);
    assert.equal(notes.length, 5);
});

test('a position without zoom opens at zoom 8, and zoom is clamped', () => {
    assert.equal(parse('lat=40&lon=-74').state.view.zoom, 8);
    assert.equal(parse('lat=40&lon=-74&zoom=99').state.view.zoom, 22);
});

test('model, run, product, radar, time, alert and cell round trip', () => {
    const initMs = Date.UTC(2026, 9, 25, 12);
    const text = write({
        model: { dataset: 'rrfs', field: 'HRRR_REFC' }, run: initMs, product: 'mean',
        nexrad: { site: 'KOKX', product: 'VRADH', angle: 1.5 },
        time: '20261025-123400', alertId: 'a1', focusCell: '7',
    });
    const { state, notes } = parse(text);
    assert.deepEqual(notes, []);
    assert.equal(state.model, 'rrfs');
    assert.equal(state.field, 'HRRR_REFC');
    assert.equal(state.run, initMs);
    assert.equal(state.product, null);
    assert.deepEqual(state.nexrad, { site: 'KOKX', product: 'VRADH', angle: 1.5 });
    assert.equal(state.time, '20261025-123400');
    assert.equal(state.alertId, 'a1');
    assert.equal(state.focusCell, '7');
});

test('archive window round trips; the default 6 h is left out', () => {
    assert.equal(write({ archive: { center: '20240427-211400', hours: 6 } }), 'archive=20240427-211400');
    const text = write({ archive: { center: '20240427-211400', hours: 12 }, time: '20240427-220000' });
    assert.equal(text, 't=20240427-220000&archive=20240427-211400&aw=12');
    const { state, notes } = parse(text);
    assert.deepEqual(notes, []);
    assert.deepEqual(state.archive, { center: '20240427-211400', hours: 12 });
    assert.equal(parse('').state.archive, null);
});

test('a bad archive time is dropped and a bad window falls back to 6 h, with notes', () => {
    const bad = parse('archive=yesterday');
    assert.equal(bad.state.archive, null);
    assert.equal(bad.notes.length, 1);
    const odd = parse('archive=20240427-211400&aw=5');
    assert.deepEqual(odd.state.archive, { center: '20240427-211400', hours: 6 });
    assert.equal(odd.notes.length, 1);
});

test('station defaults are left out of the link', () => {
    assert.equal(write({ nexrad: { site: 'KOKX', product: 'DBZH', angle: 0.5 } }), 'radar=KOKX');
});

test('velocity options round trip; dealiasing on and the NWS storm track are left out', () => {
    const base = { site: 'KOAX', product: 'SRV', angle: 0.5 };
    assert.equal(write({ nexrad: { ...base, raw: false, motion: undefined } }), 'radar=KOAX&rp=SRV');
    const text = write({ nexrad: { ...base, raw: true, motion: { fromDeg: 224.6, knots: 34.25 } } });
    assert.equal(text, 'radar=KOAX&rp=SRV&rd=0&rm=225%2C34.3');
    const { state, notes } = parse(text);
    assert.deepEqual(notes, []);
    assert.deepEqual(state.nexrad, { ...base, angle: null, raw: true, motion: { fromDeg: 225, knots: 34.3 } });
    for (const bad of ['400,20', '225', '225,900', 'x,y', '-5,20']) {
        const read = parse(`radar=KOAX&rp=SRV&rm=${bad}`);
        assert.equal(read.state.nexrad.motion, undefined);
        assert.equal(read.notes.length, 1);
    }
});

test('MRMS: default writes nothing, another product or none is written', () => {
    assert.equal(write({ mrms: 'PrecipRate_00.00' }), 'mrms=PrecipRate_00.00');
    assert.equal(write({ mrms: null }), 'mrms=none');
    assert.equal(parse('mrms=none').state.mrms, 'none');
});

test('GOES sector is written only with a product and only when not the default', () => {
    assert.equal(write({ goesSector: 'F' }), '');
    assert.equal(write({ goes: 'GOES_ABI_C13_BrightnessTemp', goesSector: 'F' }), 'goes=GOES_ABI_C13_BrightnessTemp&sector=F');
});

test('the GOES satellite is written only for GOES-West, and reads back', () => {
    assert.equal(write({ goesSatellite: 'west' }), '', 'nothing without a product');
    const link = write({ goes: 'GOES_ABI_C13_BrightnessTemp', goesSatellite: 'west', goesSector: 'F' });
    assert.equal(link, 'goes=GOES_ABI_C13_BrightnessTemp&sat=west&sector=F');
    assert.equal(parse(link).state.goesSatellite, 'west');
    assert.equal(parse('goes=GOES_ABI_C13_BrightnessTemp').state.goesSatellite, null);
});

test('a heavy view stays short', () => {
    const text = write({
        view: { lat: 40.7128, lon: -74.006, zoom: 9.5 },
        on: new Set(OVERLAY_TOKENS),
        mrms: 'PrecipRate_00.00',
        goes: 'GOES_ABI_C13_BrightnessTemp',
        goesSatellite: 'west',
        goesSector: 'M1',
        model: { dataset: 'hrrr', field: 'HRRR_REFC' },
        run: Date.UTC(2026, 9, 25, 12),
        nexrad: { site: 'KOKX', product: 'VRADH', angle: 1.5 },
        time: '20261025-123400',
        alertId: 'urn-oid-2.49.0.1.840.0.abcdef',
        focusCell: '123',
    });
    // Every token at once is more than the map can show (SPC, ERO and WSSI take one day each).
    assert.ok(text.length < 560, `length ${text.length}`);
});

test('merging replaces this contract\'s keys and leaves others alone', () => {
    const merged = mergeMapUrl('utm=x&lat=1&lon=2&layers=metar&v=1&t=20261025-000000', new URLSearchParams('zoom=5'));
    assert.equal(merged.toString(), 'utm=x&zoom=5');
    for (const key of ['lat', 'lon', 'zoom', 'layers', 'v', 't', 'alertId', 'id', 'focusCell']) assert.ok(MAP_URL_KEYS.includes(key), key);
});

test('the user\'s own location is not part of the contract', () => {
    for (const key of ['loc', 'pin', 'home', 'location', 'locate']) assert.ok(!MAP_URL_KEYS.includes(key), key);
});

// A layer manager as plain state with toggles that record what they did.
function fakeLayers(initial = {}) {
    const state = {
        showStormCells: true, showStormProb: false, showMCD: true, showWpcMpd: true, showNWSAlerts: true, activeSpcDay: null, showSpcStormReports: false,
        showCoCoRaHS: false, showLSR: false, showWpc: false,
        showWpcEroDay1: false, showWpcEroDay2: false, showWpcEroDay3: false, showWpcEroDay4: false, showWpcEroDay5: false,
        showTropicalCyclones: false, showWssiDay1: false, showWssiDay2: false, showWssiDay3: false,
        showNOHRSCDepth: false, showNOHRSCSWE: false, showGibsSst: false, showUsgsGauges: false, showRiverStages: false,
        showModelIsobars: false, showModelBarbs: false,
        showStationPlots: false, showStormReports: false, showWarningReplay: false, showLightning: false,
        ...initial,
    };
    const calls = [];
    const flip = (name, key) => () => { calls.push(name); state[key] = !state[key]; };
    const layers = {
        get showStormCells() { return state.showStormCells; },
        toggleStormCells: flip('cells', 'showStormCells'),
    };
    for (const key of Object.keys(state)) {
        if (key in layers) continue;
        Object.defineProperty(layers, key, { get: () => state[key] });
    }
    layers.toggleStormProb = flip('stormprob', 'showStormProb');
    layers.toggleMCD = flip('mcd', 'showMCD');
    layers.toggleWpcMpd = flip('mpd', 'showWpcMpd');
    layers.toggleNWSAlerts = flip('nws', 'showNWSAlerts');
    layers.toggleSpcStormReports = flip('spc-reports', 'showSpcStormReports');
    layers.toggleCoCoRaHS = flip('cocorahs', 'showCoCoRaHS');
    layers.toggleLSR = flip('lsr', 'showLSR');
    layers.toggleWpc = flip('wpc', 'showWpc');
    layers.toggleTropicalCyclones = flip('tc', 'showTropicalCyclones');
    layers.toggleNOHRSCDepth = flip('nohrsc-depth', 'showNOHRSCDepth');
    layers.toggleNOHRSCSWE = flip('nohrsc-swe', 'showNOHRSCSWE');
    layers.toggleGibsSst = flip('sst', 'showGibsSst');
    layers.toggleUsgsGauges = flip('gauges', 'showUsgsGauges');
    layers.toggleRiverStages = flip('rivers', 'showRiverStages');
    layers.toggleModelIsobars = flip('isobars', 'showModelIsobars');
    layers.toggleModelBarbs = flip('barbs', 'showModelBarbs');
    layers.toggleStationPlots = flip('plots', 'showStationPlots');
    layers.toggleStormReports = flip('reports', 'showStormReports');
    layers.toggleWarningReplay = flip('replay', 'showWarningReplay');
    layers.toggleLightning = flip('lightning', 'showLightning');
    layers.toggleSpcDay = (day) => { calls.push(`spc${day}`); state.activeSpcDay = state.activeSpcDay === day ? null : day; };
    layers.toggleWpcEroDay = (day) => {
        calls.push(`ero${day}`);
        for (let d = 1; d <= 5; d += 1) state[`showWpcEroDay${d}`] = d === day ? !state[`showWpcEroDay${d}`] : false;
    };
    layers.toggleWssiDay = (day) => {
        calls.push(`wssi${day}`);
        for (let d = 1; d <= 3; d += 1) state[`showWssiDay${d}`] = d === day ? !state[`showWssiDay${d}`] : false;
    };
    return { layers, calls };
}

test('the default layers read as the default token set', () => {
    assert.deepEqual([...readOverlayTokens(fakeLayers().layers)].sort(), [...DEFAULT_OVERLAYS].sort());
});

test('every overlay token can be applied and read back (drift guard)', () => {
    for (const token of OVERLAY_TOKENS) {
        const { layers } = fakeLayers();
        const wanted = new Set([...DEFAULT_OVERLAYS, token]);
        applyOverlayTokens(layers, wanted);
        assert.ok(readOverlayTokens(layers).has(token), `${token} was not applied`);
        assert.deepEqual([...readOverlayTokens(layers)].sort(), [...wanted].sort(), token);
    }
});

test('applying an absolute set turns defaults off and switches one-at-a-time days', () => {
    const { layers, calls } = fakeLayers({ activeSpcDay: 1, showWpcEroDay2: true });
    applyOverlayTokens(layers, new Set(['spc3', 'ero4', 'wssi2']));
    assert.deepEqual([...readOverlayTokens(layers)].sort(), ['ero4', 'spc3', 'wssi2']);
    assert.ok(calls.includes('spc3') && calls.includes('ero4') && calls.includes('wssi2'));
});

test('applying the set that is already shown calls nothing', () => {
    const { layers, calls } = fakeLayers({ activeSpcDay: 2 });
    applyOverlayTokens(layers, readOverlayTokens(layers));
    assert.deepEqual(calls, []);
});

test('legacy mrms ids in old links resolve to the layer the map keys by', async () => {
    const { mrmsLinkProductId } = await import('../src/components/Map/url/mrmsLinkId.ts');
    const { MRMS_PRODUCTS } = await import('@edgewarn/web-utils/mrms');
    assert.equal(mrmsLinkProductId('MRMS_MESH'), 'MESH_00.50');
    assert.equal(mrmsLinkProductId('MESH_00.50'), 'MESH_00.50');
    assert.equal(mrmsLinkProductId('none'), 'none');
    for (const product of MRMS_PRODUCTS) for (const legacy of product.legacyIds ?? []) {
        assert.equal(mrmsLinkProductId(legacy), product.id, legacy);
    }
});
