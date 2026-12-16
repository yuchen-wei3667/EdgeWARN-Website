import test from 'node:test';
import assert from 'node:assert/strict';
import {
    FLASH_BORDER_EVENTS,
    THICK_BORDER_EVENTS,
    buildAlertPaintProps,
    buildNWSFeatureCollection,
    getAlertBorderWeight,
    nwsNonSevereFilterExpression,
    nwsOutlineColorExpression,
    nwsSevereFilterExpression,
} from '../src/components/Map/maplibre/nwsMaplibreStyle.ts';
import { getFlashingNWSFeatures, NWSFlashCanvasOverlay } from '../src/components/Map/maplibre/NWSFlashCanvasOverlay.ts';
import {
    buildCellForecastGeoJSON,
    buildCellsFeatureCollection,
    cellCentroidLngLat,
    cellFeatureId,
    cellPolygonRing,
    buildSelectedCellForecast,
} from '../src/components/Map/maplibre/cellsMaplibreGeo.ts';
import { buildCellPopupHtml } from '../src/components/Map/utils/stormCells.ts';
import { publishForecast } from '../src/components/Map/maplibre/useStormCellsMapLibreLayer.ts';

function alertFeature(event, severity = 'Severe') {
    return {
        id: `test-${event}`,
        properties: { event, severity, headline: `${event} headline` },
        geometry: {
            type: 'MultiPolygon',
            coordinates: [[[[ -100, 40 ], [ -99, 40 ], [ -99, 41 ], [ -100, 41 ], [ -100, 40 ]]]],
        },
    };
}

test('tornado warnings get a thick flashing border', () => {
    assert.ok(THICK_BORDER_EVENTS.has('Tornado Warning'));
    assert.ok(FLASH_BORDER_EVENTS.has('Tornado Warning'));
    assert.equal(getAlertBorderWeight('Tornado Warning', false), (0.5 + 1.5) * 2);
    assert.equal(getAlertBorderWeight('Tornado Warning', true), (2 + 1.5) * 2);
});

test('ordinary advisories keep a thin border', () => {
    assert.equal(getAlertBorderWeight('Heat Advisory', false), 0.5);
});

test('flashing warnings render a transparent interior', () => {
    const paint = buildAlertPaintProps(alertFeature('Tornado Warning'), 0.4, false);
    assert.equal(paint._fillOpacity, 0);
    assert.equal(paint._flash, 1);
    assert.equal(paint._fillColor, '#FF0000');
});

test('non-flashing alerts use opacity-scaled fill', () => {
    const paint = buildAlertPaintProps(alertFeature('Heat Advisory', 'Minor'), 0.4, false);
    assert.equal(paint._fillOpacity, 0.4 * 0.2);
    assert.equal(paint._flash, 0);
});

test('selection forces a white border', () => {
    const paint = buildAlertPaintProps(alertFeature('Heat Advisory', 'Minor'), 0.4, true);
    assert.equal(paint._borderColor, '#ffffff');
});

test('feature collection keeps stable ids and filters by severity', () => {
    const records = [
        { id: 'a', feature: alertFeature('Tornado Warning', 'Extreme'), geometry: alertFeature('x').geometry },
        { id: 'b', feature: alertFeature('Heat Advisory', 'Minor'), geometry: alertFeature('x').geometry },
    ];
    const all = buildNWSFeatureCollection(records, { opacity: 0.4, filterSeverity: 'All', filterEventType: 'All', highlightedAlertId: null });
    assert.equal(all.features.length, 2);
    assert.equal(all.features[0].id, 'a');

    const filtered = buildNWSFeatureCollection(records, { opacity: 0.4, filterSeverity: 'Extreme', filterEventType: 'All', highlightedAlertId: null });
    assert.equal(filtered.features.length, 1);
    assert.equal(filtered.features[0].id, 'a');
});

test('outline color expression prefers feature-state selection', () => {
    assert.deepEqual(nwsOutlineColorExpression(), ['case', ['boolean', ['feature-state', 'selected'], false], '#ffffff', ['get', '_borderColor']]);
});

test('severe/non-severe filters partition on the flash flag', () => {
    assert.deepEqual(nwsSevereFilterExpression(), ['==', ['get', '_flash'], 1]);
    assert.deepEqual(nwsNonSevereFilterExpression(), ['!=', ['get', '_flash'], 1]);
});

test('flash overlay receives only flashing NWS features', () => {
    const features = [
        { type: 'Feature', id: 'flash', properties: { _flash: 1 }, geometry: alertFeature('x').geometry },
        { type: 'Feature', id: 'static', properties: { _flash: 0 }, geometry: alertFeature('x').geometry },
    ];
    assert.deepEqual(getFlashingNWSFeatures({ type: 'FeatureCollection', features }).map((feature) => feature.id), ['flash']);
});

test('flash overlay mounts above the map and pulses each new warning once', () => {
    const originalDocument = globalThis.document;
    const originalWindow = globalThis.window;
    const strokes = [];
    const animation = {
        playState: 'paused',
        currentTime: null,
        play() { this.playState = 'running'; },
        pause() { this.playState = 'paused'; },
        cancel() { this.playState = 'idle'; },
    };
    const context = {
        setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
        stroke() { strokes.push(true); },
        strokeStyle: '', lineJoin: '', lineCap: '', lineWidth: 0,
    };
    let pulses = 0;
    const canvas = {
        className: '', style: {}, width: 0, height: 0,
        setAttribute() {}, getContext: () => context, animate: () => { pulses += 1; animation.playState = 'running'; return animation; },
        remove() { this.removed = true; },
    };
    const container = { appendChild(node) { this.child = node; } };
    const map = {
        getCanvasContainer: () => container,
        getCanvas: () => ({ clientWidth: 500, clientHeight: 300 }),
        project: ([longitude, latitude]) => ({ x: longitude, y: latitude }),
        on() {}, off() {},
    };
    globalThis.document = { createElement: () => canvas };
    globalThis.window = {
        devicePixelRatio: 1,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame() {},
        setInterval: () => 1,
        clearInterval() {},
    };
    try {
        let allowed = true;
        const overlay = new NWSFlashCanvasOverlay(map, () => allowed);
        const data = {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', id: 'flash', properties: { _flash: 1, _weight: 4 }, geometry: alertFeature('x').geometry }],
        };
        overlay.setData(data);
        assert.equal(container.child, canvas);
        assert.equal(canvas.style.display, 'block');
        assert.equal(animation.playState, 'running');
        assert.equal(strokes.length, 1);
        // The same warning again: it already pulsed, so it holds its outline.
        overlay.setData(data);
        assert.equal(pulses, 1);
        // Settings › Flash off (or motion reduced): a new warning does not pulse.
        allowed = false;
        overlay.setData({ ...data, features: [{ ...data.features[0], id: 'other' }] });
        assert.equal(pulses, 1);
        overlay.dispose();
        assert.equal(canvas.removed, true);
    } finally {
        globalThis.document = originalDocument;
        globalThis.window = originalWindow;
    }
});

function cell(overrides = {}) {
    return {
        id: 7,
        bbox: [[35, -100], [35, -99], [36, -99], [36, -100]],
        properties: { track_id: 7, ProbSevere: 80, ...overrides },
        ...overrides,
    };
}

test('cell rings close and convert to [lng, lat]', () => {
    const ring = cellPolygonRing(cell());
    assert.ok(ring);
    assert.deepEqual(ring[0], [-100, 35]);
    const first = ring[0];
    const last = ring[ring.length - 1];
    assert.deepEqual(first, last);
});

test('cell features carry stable ids and severity colors', () => {
    assert.equal(cellFeatureId(cell()), 'cell:7');
    const collection = buildCellsFeatureCollection([cell()]);
    assert.equal(collection.features.length, 1);
    assert.equal(collection.features[0].id, 'cell:7');
    assert.ok(typeof collection.features[0].properties._color === 'string');
});

test('cells without geometry are skipped', () => {
    assert.equal(buildCellsFeatureCollection([{ id: 1, bbox: [] }]).features.length, 0);
    assert.equal(cellPolygonRing({ id: 1, bbox: [] }), null);
});

test('cell centroid reports [lng, lat]', () => {
    const centroid = cellCentroidLngLat(cell());
    assert.ok(centroid);
    assert.ok(Math.abs(centroid[0] + 99.5) < 0.01);
    assert.ok(Math.abs(centroid[1] - 35.5) < 0.01);
});

test('forecast geometry without stormcast modules is empty', () => {
    const result = buildCellForecastGeoJSON(cell());
    assert.equal(result.uncertainty.length, 0);
    assert.equal(result.forecast.length, 0);
    assert.equal(result.track, null);
    assert.equal(result.ticks.length, 0);
});

test('forecast geometry follows stormcast cones and track points', () => {
    const stormCell = cell();
    stormCell.modules = {
        StormCast: {
            u: 10,
            v: 5,
            forecast_cones: [
                { center: [35.5, -99.5], radius: 1000, uncertainty_radius: 2000 },
                { center: [35.6, -99.4], radius: 1200, uncertainty_radius: 2400 },
                { center: [35.7, -99.3], radius: 1400, uncertainty_radius: 2800 },
                { center: [35.8, -99.2], radius: 1600, uncertainty_radius: 3200 },
            ],
        },
    };
    const result = buildCellForecastGeoJSON(stormCell);
    assert.ok(result.uncertainty.length > 0);
    assert.ok(result.forecast.length > 0);
    assert.ok(result.track);
    assert.equal(result.track.geometry.type, 'LineString');
    assert.ok(result.ticks.length > 0);
    assert.equal(result.ticks[0].geometry.type, 'Point');
});

function stormProbLead(leadMinutes, dLat, dLon) {
    const lon = -99.5 + dLon;
    const lat = 35.5 + dLat;
    const size = 0.05;
    return {
        lead_minutes: leadMinutes,
        status: 'ok',
        predicted_centroid: [lat, lon],
        polygon: {
            type: 'Polygon',
            coordinates: [[
                [lon - size, lat - size],
                [lon + size, lat - size],
                [lon + size, lat + size],
                [lon - size, lat + size],
                [lon - size, lat - size],
            ]],
        },
    };
}

test('forecast geometry renders StormProb lead polygons and centroids', () => {
    const stormCell = cell();
    stormCell.modules = {
        StormProb: {
            status: 'success',
            model_version: 'stormprob/v1',
            initial_wind_mps: [10, 5],
            leads: [
                stormProbLead(15, 0.05, 0.1),
                stormProbLead(30, 0.1, 0.2),
                stormProbLead(45, 0.15, 0.3),
                stormProbLead(60, 0.2, 0.4),
            ],
        },
    };
    const result = buildCellForecastGeoJSON(stormCell);
    assert.equal(result.forecast.length, 4);
    assert.equal(result.forecast[0].geometry.type, 'Polygon');
    assert.ok(result.track);
    assert.equal(result.track.geometry.type, 'LineString');
    // Origin centroid plus one tick per lead.
    assert.equal(result.ticks.length, 4);
    assert.equal(result.ticks[0].geometry.type, 'Point');
    // Operational envelopes already include the uncertainty buffer.
    assert.equal(result.uncertainty.length, 0);
});

test('StormProb takes precedence over legacy StormCast cones', () => {
    const stormCell = cell();
    stormCell.modules = {
        StormProb: {
            status: 'success',
            initial_wind_mps: [10, 5],
            leads: [stormProbLead(15, 0.05, 0.1)],
        },
        StormCast: {
            u: 10,
            v: 5,
            forecast_cones: [
                { center: [35.5, -99.5], radius: 1000, uncertainty_radius: 2000 },
            ],
        },
    };
    const result = buildCellForecastGeoJSON(stormCell);
    assert.equal(result.forecast.length, 1);
    assert.equal(result.uncertainty.length, 0);
});

test('selected forecast uses only the existing 30-minute polygon and one motion arrow', () => {
    const lead = stormProbLead(30, 0.1, 0.2);
    const stormCell = cell({ modules: { StormProb: { initial_wind_mps: [10, 5], leads: [stormProbLead(15, 0.05, 0.1), lead, stormProbLead(60, 0.2, 0.4)] } } });
    const result = buildSelectedCellForecast(stormCell);
    assert.equal(result.features.length, 2);
    assert.deepEqual(result.features[0].geometry, lead.polygon);
    assert.deepEqual(result.features.map((feature) => feature.properties._kind), ['forecast', 'track']);
    assert.equal(result.features[0].properties._color, result.features[1].properties._color);
    assert.deepEqual(result.features[1].geometry.coordinates[0][0], cellCentroidLngLat(stormCell));
});

test('missing 30-minute lead does not substitute another horizon', () => {
    const result = buildSelectedCellForecast(cell({ modules: { StormProb: { leads: [stormProbLead(15, 0, 0)] } } }));
    assert.equal(result.features.length, 0);
});

test('15 knots toward 107 degrees projects 13.89 km east-southeast', () => {
    const bearing = 107 * Math.PI / 180;
    const speed = 15 * 0.514444;
    const result = buildSelectedCellForecast(cell({ modules: { StormCast: { u: speed * Math.sin(bearing), v: speed * Math.cos(bearing) } } }));
    const [[lon1, lat1], [lon2, lat2]] = result.features[0].geometry.coordinates[0];
    const rad = (degrees) => degrees * Math.PI / 180;
    const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
    const distance = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const actualBearing = Math.atan2(Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2)), Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1))) * 180 / Math.PI;
    assert.ok(Math.abs(distance - 13890) < 1);
    assert.ok(Math.abs(actualBearing - 107) < 0.001);
    assert.ok(lon2 > lon1 && lat2 < lat1);
});

test('legacy 5-minute and 15-minute forecasts select the same 30-minute endpoint', () => {
    const make = (count) => buildSelectedCellForecast(cell({ modules: { StormCast: { u: 10, v: 5, forecast_cones: Array.from({ length: count }, () => ({ radius: 1200 })) } } }));
    const short = make(4);
    const long = make(12);
    assert.equal(short.features.filter((feature) => feature.geometry.type === 'Polygon').length, 1);
    assert.deepEqual(short, long);
});

test('probability bars preserve exact values, zero and unavailable states, and escape cell IDs', () => {
    const html = buildCellPopupHtml({ trackId: '<script>', severityColor: '#eab308', severityLabel: 'Slight risk', speedKt: 15, directionDeg: 107, probSevere: 17, probTor: 0, probHail: 0.2 });
    assert.equal((html.match(/class="ew-pop__br"/g) ?? []).length, 3);
    assert.match(html, />17%<\/p>/);
    assert.match(html, /aria-label="Tornado: 0%"/);
    assert.match(html, /aria-label="Hail: 0.2%"/);
    assert.match(html, /aria-label="Wind: Unavailable"/);
    assert.match(html, /--pp-deg:107deg/);
    assert.match(html, / 15 kt/);
    assert.match(html, /Cell &lt;script&gt;/);
});

test('cell selection reuses forecast sources/layers and replaces or clears geometry', () => {
    const sources = new Map();
    const layers = new Map();
    let sourceAdds = 0;
    let layerAdds = 0;
    const map = {
        getStyle: () => ({ layers: [...layers.values()] }),
        getSource: (id) => sources.get(id),
        getLayer: (id) => layers.get(id),
        addSource(id, specification) { sourceAdds++; sources.set(id, { ...specification, setData(data) { this.data = data; } }); },
        addLayer(specification) { layerAdds++; layers.set(specification.id, specification); },
    };
    const first = cell({ modules: { StormProb: { initial_wind_mps: [10, 5], leads: [stormProbLead(30, 0.1, 0.2)] } } });
    const second = { ...first, id: 8, bbox: [[36, -101], [36, -100], [37, -100], [37, -101]] };
    publishForecast(map, [first, second], 7, true, true);
    const source = sources.get('storm-cells-forecast');
    assert.deepEqual(source.data, buildSelectedCellForecast(first));
    publishForecast(map, [first, second], 8, true, true);
    assert.deepEqual(source.data, buildSelectedCellForecast(second));
    assert.equal(sourceAdds, 1);
    assert.equal(layerAdds, 3);
    publishForecast(map, [first, second], null, true, true);
    assert.equal(source.data.features.length, 0);
    publishForecast(map, [first], 7, true, false);
    assert.equal(source.data.features.length, 0);
});
