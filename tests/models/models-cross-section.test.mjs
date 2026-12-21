import assert from 'node:assert/strict';
import test from 'node:test';
import { OPEN_METEO_BUCKET } from '@edgewarn/web-utils/models';
import {
    SECTION_MAX_SAMPLES, sectionGrid, sectionRequest, sectionRunUrl, sectionSamples, sectionTarget, standardPressure,
} from '../../src/utils/models/crossSection.ts';
import { bandPosition, SECTION_FIELDS, sectionField } from '../../src/utils/models/sectionFields.ts';
import { drawSection, formatDisplay, plotArea, pressureOfY, rowOfPressure, sampleOfX, sectionLines, valueAt, yOfPressure } from '../../src/components/ModelViewer/crossSection/sectionDraw.ts';
import { sampleAlong } from '../../src/utils/models/om/pointRunner.ts';

/**
 * Model cross sections: which copy a model's section is read from, where it is sampled, the worker's chunk reads along
 * the line, and the grid and plot geometry built from the answer.
 */

const DENVER = { lat: 39.74, lng: -104.99 };
const KANSAS_CITY = { lat: 39.10, lng: -94.58 };

test('sectionTarget reads a model from its Open-Meteo profile copy and leaves models without one out', () => {
    const hrrr = sectionTarget('hrrr');
    assert.equal(hrrr.slug, 'ncep_hrrr_conus');
    assert.equal(hrrr.levels.length, 37);
    assert.equal(hrrr.levels[0], 1000);
    assert.equal(hrrr.levels.at(-1), 100);
    assert.equal(hrrr.roundMinutes, null);
    assert.equal(sectionTarget('gfs').slug, 'ncep_gfs025');
    assert.equal(sectionTarget('nam'), null);
    assert.equal(sectionTarget('not-a-model'), null);
    // The 15-minute HRRR borrows the hourly model's levels, so its valid times round to the hour.
    const subh = sectionTarget('hrrr-subh');
    assert.equal(subh.slug, 'ncep_hrrr_conus');
    assert.equal(subh.roundMinutes, 60);
});

test('sectionSamples spaces about one sample per grid cell, measures distance from A, and refuses ends off the grid', () => {
    const { projection } = sectionTarget('hrrr');
    const s = sectionSamples(projection, { a: DENVER, b: KANSAS_CITY });
    assert.equal(s.i.length, 300);
    assert.ok(s.km[0] < 1e-6);
    assert.ok(s.km.every((km, k) => k === 0 || km > s.km[k - 1]));
    assert.ok(Math.abs(s.km.at(-1) - 899) < 10, `Denver to Kansas City is about 900 km, got ${s.km.at(-1)}`);
    const long = sectionSamples(projection, { a: { lat: 47.6, lng: -122.3 }, b: { lat: 25.8, lng: -80.2 } });
    assert.equal(long.i.length, SECTION_MAX_SAMPLES);
    assert.equal(sectionSamples(projection, { a: DENVER, b: { lat: 51.5, lng: -0.1 } }), null);
});

test('sectionRequest asks only for what the field is worked out from, from the run directory, rounding a borrowed valid time', () => {
    const initMs = Date.UTC(2026, 11, 21, 12);
    const target = sectionTarget('hrrr');
    const samples = sectionSamples(target.projection, { a: DENVER, b: KANSAS_CITY });
    const req = sectionRequest(target, samples, sectionField('wind_speed'), initMs, initMs + 6 * 3600_000);
    assert.equal(req.spatialUrl, `${OPEN_METEO_BUCKET}/data_spatial/ncep_hrrr_conus/2026/12/21/1200Z`);
    assert.equal(req.spatialUrl, sectionRunUrl('ncep_hrrr_conus', initMs));
    assert.deepEqual(req.quantities, [[['wind_u_component', 'wind_v_component'], ['wind_speed', 'wind_direction']]]);
    assert.equal(req.terrainUrl, `${OPEN_METEO_BUCKET}/data/ncep_hrrr_conus/static/HSURF.om`);
    assert.deepEqual(sectionRequest(target, samples, sectionField('temperature'), initMs, initMs).quantities, [[['temperature']]]);
    const subh = sectionTarget('hrrr-subh');
    assert.equal(sectionRequest(subh, samples, sectionField('temperature'), initMs, initMs + 75 * 60_000).validMs, initMs + 60 * 60_000);
});

test('sectionGrid builds the field level by level and masks levels under the ground', () => {
    const levels = [1000, 850, 500];
    const km = [0, 3, 6];
    const f = (...v) => Float32Array.from(v);
    const values = {
        temperature_1000hPa: f(10, 11, 12), temperature_850hPa: f(0, 1, 2), temperature_500hPa: f(-20, -21, -22),
        wind_u_component_1000hPa: f(3, 3, 3), wind_v_component_1000hPa: f(4, 4, 4),
        wind_u_component_850hPa: f(6, 6, 6), wind_v_component_850hPa: f(8, 8, 8),
        wind_u_component_500hPa: f(30, 30, 30), wind_v_component_500hPa: f(40, 40, 40),
    };
    // Sea level, then 800 m (about 921 hPa in the standard atmosphere): 1000 hPa is under the ground at the last sample.
    const terrain = f(0, 0, 800);
    const wind = sectionGrid({ families: [['wind_u_component', 'wind_v_component']], values, terrain }, levels, km, sectionField('wind_speed'));
    assert.deepEqual([...wind.values.subarray(0, 3)].map((v) => (Number.isNaN(v) ? 'NaN' : v)), [5, 5, 'NaN']);
    assert.deepEqual([...wind.values.subarray(3, 6)], [10, 10, 10]);
    assert.ok(wind.surfaceP[2] < 925 && wind.surfaceP[2] > 915);

    // A copy with a speed and a direction instead of components (RRFS).
    const speed = sectionGrid({ families: [['wind_speed', 'wind_direction']], values: { wind_speed_850hPa: f(7, 7, 7), wind_direction_850hPa: f(0, 90, 225) }, terrain: null }, levels, km, sectionField('wind_speed'));
    for (const v of speed.values.subarray(3, 6)) assert.ok(Math.abs(v - 7) < 1e-5);
    assert.ok(speed.values.subarray(0, 3).every(Number.isNaN), 'a level the copy lacks is NaN');
    assert.equal(speed.surfaceP, null);

    const temperature = sectionGrid({ families: [['temperature']], values, terrain: null }, levels, km, sectionField('temperature'));
    assert.ok(Math.abs(temperature.values[0] - 283.15) < 1e-3);
});

test('every field lines its own round values in the person\'s units, freezing among the isotherms', () => {
    for (const units of [{ tempUnit: 'C', windSpeedUnit: 'kts' }, { tempUnit: 'F', windSpeedUnit: 'mph' }, { tempUnit: 'F', windSpeedUnit: 'km/h' }]) {
        for (const field of SECTION_FIELDS) {
            const { edges, isMajor } = field.scale(units);
            assert.ok(edges.every((edge, k) => k === 0 || edge > edges[k - 1]), `${field.id} edges ascend`);
            assert.ok(edges.some(isMajor) && !edges.every(isMajor), `${field.id} labels some edges and not all`);
        }
    }
    const celsius = sectionField('temperature').scale({ tempUnit: 'C', windSpeedUnit: 'kts' });
    assert.ok(celsius.edges.includes(0) && celsius.isMajor(0));
    assert.equal(formatDisplay(celsius.toDisplay(263.15), celsius), '-10°C');
    assert.equal(formatDisplay(0.05, sectionField('vertical_velocity').scale({ tempUnit: 'C', windSpeedUnit: 'kts' })), '0.05 m/s');
});

test('lines sit on the edges however unevenly they are spaced', () => {
    const edges = [1, 2, 5, 10];
    assert.deepEqual([1, 1.5, 2, 3.5, 5, 7.5, 10].map((v) => bandPosition(v, edges)), [0, 0.5, 1, 1.5, 2, 2.5, 3]);
    assert.ok(bandPosition(0, edges) < 0 && bandPosition(20, edges) > 3);
    assert.ok(Number.isNaN(bandPosition(Number.NaN, edges)));
    // Values rising 0 to 10 with height: one line for each edge inside, level across the section.
    const n = 4, levels = [1000, 900, 800, 700];
    const grid = { levels, km: [0, 1, 2, 3], values: Float32Array.from({ length: n * 4 }, (_, k) => [0.5, 1.5, 3.5, 7.5][Math.floor(k / n)]), surfaceP: null };
    const lines = sectionLines(grid, { unit: 'u', decimals: 0, toDisplay: (v) => v, edges, isMajor: () => true });
    assert.deepEqual(lines.map((line) => line.edge).sort((a, b) => a - b), [1, 2, 5]);
    for (const line of lines) assert.ok(line.points.every(([, row]) => Math.abs(row - line.points[0][1]) < 1e-6));
});

test('standardPressure places the ground from terrain height', () => {
    assert.equal(standardPressure(0), 1013.25);
    assert.ok(Math.abs(standardPressure(1500) - 845.6) < 1);
});

test('sampleAlong reads only the chunks the line touches and interpolates bilinearly', async () => {
    const ny = 100, nx = 200, chunk = 32;
    const reads = [];
    const reader = {
        getDimensions: () => [ny, nx],
        getChunkDimensions: () => [chunk, chunk],
        read: async ({ ranges: [rows, cols] }) => {
            reads.push(`${rows.start},${cols.start}`);
            const out = new Float32Array((rows.end - rows.start) * (cols.end - cols.start));
            let k = 0;
            for (let y = rows.start; y < rows.end; y++) for (let x = cols.start; x < cols.end; x++) out[k++] = x + 1000 * y;
            return out;
        },
    };
    const values = await sampleAlong(reader, [10.5, 40.25, 63.5], [5.5, 5, 40.75], new AbortController().signal);
    assert.deepEqual([...values], [10.5 + 5500, 40.25 + 5000, 63.5 + 40750]);
    // x 10-11 and 40-41 in chunk row 0; x 63-64 and y 40-41 in chunks (1,1) and (2,1).
    assert.deepEqual(reads.sort(), ['0,0', '0,32', '32,32', '32,64']);
});

test('plot geometry maps pressure on a log scale and samples by distance', () => {
    const grid = { levels: [1000, 850, 500, 100], km: [0, 50, 100], values: Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), surfaceP: null };
    const area = plotArea(600, 300);
    assert.equal(yOfPressure(1000, grid, area), area.y1);
    assert.equal(yOfPressure(100, grid, area), area.y0);
    assert.ok(Math.abs(yOfPressure(316.2, grid, area) - (area.y0 + area.y1) / 2) < 0.1, 'half way up a log axis from 1000 to 100 hPa is about 316 hPa');
    assert.ok(Math.abs(pressureOfY(yOfPressure(700, grid, area), grid, area) - 700) < 1e-6);
    assert.equal(rowOfPressure(1000, grid.levels), 0);
    assert.equal(rowOfPressure(500, grid.levels), 2);
    assert.ok(Math.abs(rowOfPressure(Math.sqrt(500 * 100), grid.levels) - 2.5) < 1e-9);
    assert.equal(sampleOfX(area.x0, grid, area), 0);
    assert.equal(sampleOfX(area.x1, grid, area), 2);
    assert.equal(sampleOfX((area.x0 + area.x1) / 2, grid, area), 1);
    assert.equal(valueAt(grid.values, 3, 4, 0.5, 0.5), (1 + 2 + 4 + 5) / 4);
});

test('the canvas draws an opaque field, spaced axis labels, labelled lines and a marked colour bar', () => {
    const n = 5, rows = 4;
    const levels = [1000, 850, 500, 100];
    const km = [0, 75, 150, 225, 300];
    const values = Float32Array.from({ length: n * rows }, (_, i) => i);
    const grid = { levels, km, values, surfaceP: Float32Array.from({ length: n }, () => 1013) };
    const calls = [];
    const canvas = { width: 800, height: 500 };
    const ctx = new Proxy({
        canvas,
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (...args) => calls.push(['putImageData', ...args]),
    }, {
        get(target, prop) {
            if (prop in target) return target[prop];
            return (...args) => calls.push([prop, ...args]);
        },
        set(target, prop, value) {
            calls.push(['set', prop, value]);
            target[prop] = value;
            return true;
        },
    });
    const colormap = { name: 'test', description: '', type: 'test', units: 'u', interpolate: true, range: [0, 15], thresholds: [{ value: 0, rgb: [20, 40, 80] }, { value: 15, rgb: [240, 120, 40] }] };
    drawSection(ctx, grid, {
        width: canvas.width, height: canvas.height, dpr: 2, colormap,
        scale: { unit: 'u', decimals: 0, toDisplay: (v) => v, edges: [3, 6, 9, 12], isMajor: (edge) => edge % 6 === 0 },
        formatKm: (value) => `${value} km`, formatPressure: (value) => `${value} hPa`,
    });

    // The plot ground is painted opaque before the field pixels are written.
    const backgroundIndex = calls.findIndex((call) => call[0] === 'fillRect' && call[1] === 66 && call[2] === 16);
    const imageIndex = calls.findIndex((call) => call[0] === 'putImageData');
    assert.ok(backgroundIndex >= 0 && backgroundIndex < imageIndex, 'plot background is filled before the field');
    assert.ok(calls.some((call) => call[0] === 'set' && call[1] === 'fillStyle' && call[2] === '#0a1224'));

    // Pressure labels keep at least the configured gap; distance labels fit the width.
    const pressureLabels = calls.filter((call) => call[0] === 'fillText' && / hPa$/.test(call[1]));
    assert.ok(pressureLabels.length >= 4);
    for (let i = 1; i < pressureLabels.length; i++) assert.ok(pressureLabels[i - 1][3] - pressureLabels[i][3] >= 22);
    const distanceLabels = calls.filter((call) => call[0] === 'fillText' && / km$/.test(call[1]));
    assert.ok(distanceLabels.length >= 3 && distanceLabels.length <= 7);

    // Only the major lines are labelled, and the colour bar has five labels.
    const lineLabels = calls.filter((call) => call[0] === 'strokeText').map((call) => call[1]);
    assert.ok(lineLabels.length > 0 && lineLabels.every((text) => text === '6 u' || text === '12 u'), lineLabels.join());
    const barLabels = calls.filter((call) => call[0] === 'fillText' && / u$/.test(call[1]) && call[2] > plotArea(canvas.width, canvas.height).x1);
    assert.equal(barLabels.length, 5);
});
