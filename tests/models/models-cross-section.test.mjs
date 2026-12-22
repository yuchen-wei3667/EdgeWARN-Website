import assert from 'node:assert/strict';
import test from 'node:test';
import { getModelField, OPEN_METEO_BUCKET } from '@edgewarn/web-utils/models';
import {
    SECTION_MAX_SAMPLES, SECTION_TOP_HPA, sectionGrid, sectionRequest, sectionRunUrl, sectionSamples, sectionTarget, standardHeight, standardPressure,
} from '../../src/utils/models/crossSection.ts';
import { extractColormaps, findColormapByKey, mapValueToRgba } from '@edgewarn/web-utils/colormap';
import colormapBundle from '../../public/colormaps.json' with { type: 'json' };
import { SECTION_FIELDS, sectionColors, sectionField, steppedPosition } from '../../src/utils/models/sectionFields.ts';
import {
    barLabels, distanceTicks, drawSection, formatDisplay, formatReading, plotArea, prepareSection, pressureOfY, pressureTicks, rowOfPressure, sampleOfX, smoothAlong, valueAt, yOfPressure,
} from '../../src/components/ModelViewer/crossSection/sectionDraw.ts';
import { FULL_WINDOW, isClosest, isFull, MAX_ZOOM, panBy, viewOf, wheelFactor, zoneAt, zoomAbout } from '../../src/components/ModelViewer/crossSection/sectionZoom.ts';
import { typeAhead } from '../../src/components/ModelViewer/crossSection/typeAhead.ts';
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
    // Every 25 hPa from the ground to the section's top; the copy goes on to 100 hPa.
    assert.equal(hrrr.levels.length, 33);
    assert.equal(hrrr.levels[0], 1000);
    assert.equal(hrrr.levels.at(-1), SECTION_TOP_HPA);
    assert.equal(sectionTarget('gfs').levels.at(-1), SECTION_TOP_HPA);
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

test('a section over the antimeridian on a global model goes the short way, in columns of the grid', () => {
    const { projection } = sectionTarget('gfs');
    for (const [a, b] of [[170, -170], [170, 190], [-170, 170], [179.9, -179.9]]) {
        const s = sectionSamples(projection, { a: { lat: 50, lng: a }, b: { lat: 50, lng: b } });
        assert.ok(s.i.length <= 82, `${a} to ${b} took ${s.i.length} samples`);
        assert.ok(s.i.every((i) => i >= 0 && i < projection.nx));
        assert.ok(s.km.every((km, k) => k === 0 || km > s.km[k - 1]), `${a} to ${b}: distance only grows`);
        assert.ok(s.toward.every(([east]) => (a > 0 ? east > 0.99 : east < -0.99)));
    }
    // Away from the seam nothing changes: 20 degrees at 0.25 degrees a column.
    assert.equal(sectionSamples(projection, { a: { lat: 50, lng: -100 }, b: { lat: 50, lng: -80 } }).i.length, 81);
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
    const line = { i: [0, 1, 2], j: [0, 0, 0], km: [0, 3, 6], toward: [[1, 0], [1, 0], [1, 0]], rotation: [0, 0, 0] };
    const f = (...v) => Float32Array.from(v);
    const values = {
        temperature_1000hPa: f(10, 11, 12), temperature_850hPa: f(0, 1, 2), temperature_500hPa: f(-20, -21, -22),
        wind_u_component_1000hPa: f(3, 3, 3), wind_v_component_1000hPa: f(4, 4, 4),
        wind_u_component_850hPa: f(6, 6, 6), wind_v_component_850hPa: f(8, 8, 8),
        wind_u_component_500hPa: f(30, 30, 30), wind_v_component_500hPa: f(40, 40, 40),
    };
    // Sea level, then 800 m (about 921 hPa in the standard atmosphere): 1000 hPa is under the ground at the last sample.
    const terrain = f(0, 0, 800);
    const wind = sectionGrid({ families: [['wind_u_component', 'wind_v_component']], values, terrain }, levels, line, sectionField('wind_speed'));
    assert.deepEqual([...wind.values.subarray(0, 3)].map((v) => (Number.isNaN(v) ? 'NaN' : v)), [5, 5, 'NaN']);
    assert.deepEqual([...wind.values.subarray(3, 6)], [10, 10, 10]);
    assert.deepEqual([wind.wind.u[3], wind.wind.v[3]], [6, 8]);
    assert.ok(wind.surfaceP[2] < 925 && wind.surfaceP[2] > 915);

    // A copy with a speed and a direction instead of components (RRFS).
    const speed = sectionGrid({ families: [['wind_speed', 'wind_direction']], values: { wind_speed_850hPa: f(7, 7, 7), wind_direction_850hPa: f(0, 90, 225) }, terrain: null }, levels, line, sectionField('wind_speed'));
    for (const v of speed.values.subarray(3, 6)) assert.ok(Math.abs(v - 7) < 1e-5);
    assert.ok(speed.values.subarray(0, 3).every(Number.isNaN), 'a level the copy lacks is NaN');
    assert.equal(speed.surfaceP, null);

    const temperature = sectionGrid({ families: [['temperature']], values, terrain: null }, levels, line, sectionField('temperature'));
    assert.equal(temperature.values[0], 10);
    assert.equal(temperature.wind, null);
});

const COLORMAPS = extractColormaps(colormapBundle);

test('every field has a bundled colormap and lines only a few round values in the person\'s units, freezing among the isotherms', () => {
    for (const units of [{ tempUnit: 'C', windSpeedUnit: 'kts' }, { tempUnit: 'F', windSpeedUnit: 'mph' }, { tempUnit: 'F', windSpeedUnit: 'km/h' }]) {
        for (const field of SECTION_FIELDS) {
            const scale = field.scale(units), { ticks, lines } = scale;
            assert.ok(findColormapByKey(COLORMAPS, field.colormap.name)?.interpolate, `${field.id} blends a colormap of the catalog`);
            assert.ok(ticks.every((tick, k) => k === 0 || tick > ticks[k - 1]), `${field.id} marks ascend`);
            const { positionOf } = sectionColors(field, scale, COLORMAPS);
            const isOnBar = (line) => positionOf(line) >= 0 && positionOf(line) <= 1;
            assert.ok(lines.length <= 4 && lines.every((line) => ticks.includes(line) || !isOnBar(line)), `${field.id} lines are few, and marked where the bar reaches`);
            for (const tick of ticks) assert.ok(positionOf(tick) >= -1e-9 && positionOf(tick) <= 1 + 1e-9, `${field.id} mark ${tick} in ${scale.unit} is on the colour bar`);
        }
    }
    const celsius = sectionField('temperature').scale({ tempUnit: 'C', windSpeedUnit: 'kts' });
    assert.equal(celsius.strong, 0);
    assert.equal(formatDisplay(celsius.toDisplay(-10), celsius), '-10°C');
    // Freezing has the same colour in either unit.
    const field = sectionField('temperature'), fahrenheit = field.scale({ tempUnit: 'F', windSpeedUnit: 'kts' });
    const freezing = sectionColors(field, celsius, COLORMAPS).positionOf(0);
    assert.ok(Math.abs(sectionColors(field, fahrenheit, COLORMAPS).positionOf(32) - freezing) < 1e-9);
    assert.equal(formatDisplay(0.05, sectionField('vertical_velocity').scale({ tempUnit: 'C', windSpeedUnit: 'kts' })), '0.05 m/s');
});

test('winds are turned to true north and split along and across the line, toward B and into the page positive', () => {
    const { projection } = sectionTarget('hrrr');
    // North-east of the grid's central meridian the rows are turned well off the parallels.
    const samples = sectionSamples(projection, { a: { lat: 42, lng: -76 }, b: { lat: 42, lng: -72 } });
    const mid = Math.floor(samples.i.length / 2);
    assert.ok(samples.rotation[mid] > 0.2 && samples.rotation[mid] < 0.3, String(samples.rotation[mid]));
    assert.ok(samples.toward[mid][0] > 0.99, 'a line along a parallel heads east');
    assert.ok(samples.toward.every(([east, north]) => Math.abs(Math.hypot(east, north) - 1) < 1e-9));

    // A 10 m/s southerly wind, as the grid stores it: turned by the same angle the other way.
    const n = samples.i.length, angle = samples.rotation;
    const values = {
        wind_u_component_500hPa: Float32Array.from({ length: n }, (_, k) => -10 * Math.sin(angle[k])),
        wind_v_component_500hPa: Float32Array.from({ length: n }, (_, k) => 10 * Math.cos(angle[k])),
        wind_speed_500hPa: new Float32Array(n).fill(10), wind_direction_500hPa: new Float32Array(n).fill(180),
    };
    for (const family of [['wind_u_component', 'wind_v_component'], ['wind_speed', 'wind_direction']]) {
        const part = (id) => sectionGrid({ families: [family], values, terrain: null }, [500], samples, sectionField(id)).values[mid];
        assert.ok(Math.abs(part('wind_along')) < 0.6, `${family}: along ${part('wind_along')}`);
        assert.ok(Math.abs(part('wind_across') - 10) < 0.1, `${family}: across ${part('wind_across')}`);
    }
    const reading = sectionField('wind_across'), scale = reading.scale({ tempUnit: 'C', windSpeedUnit: 'kts' });
    assert.equal(formatReading(scale.toDisplay(10), scale, reading.ways), '19 kt into the page');
    assert.equal(formatReading(scale.toDisplay(-10), scale, reading.ways), '19 kt out of the page');
    assert.equal(formatReading(scale.toDisplay(0.1), scale, reading.ways), '0 kt');
});

const air = (more) => ({ p: 850, t: Number.NaN, rh: Number.NaN, u: Number.NaN, v: Number.NaN, along: Number.NaN, across: Number.NaN, w: Number.NaN, ...more });

test('theta, dewpoint and mixing ratio agree with the standard relations', () => {
    const near = (id, more, expected, within) => { const v = sectionField(id).value(air(more)); assert.ok(Math.abs(v - expected) < within, `${id} ${v}`); };
    near('theta', { p: 1000, t: 20 }, 293.15, 1e-6);
    near('theta', { p: 500, t: -15 }, 314.7, 0.3);
    near('dewpoint', { t: 20, rh: 100 }, 20, 1e-6);
    near('dewpoint', { t: 20, rh: 50 }, 9.3, 0.1);
    near('mixing_ratio', { p: 1000, t: 20, rh: 100 }, 14.9, 0.15);
});

test('theta-E is Bolton\'s, stays finite in the driest air and is missing where an input is', () => {
    const { value } = sectionField('theta_e');
    // 850 hPa, 20 °C, dewpoint 18 °C: 353.9 K in MetPy's test of the same formula.
    assert.ok(Math.abs(value(air({ t: 20, rh: 88.25 })) - 353.9) < 0.2, String(value(air({ t: 20, rh: 88.25 }))));
    const dry = value(air({ p: 300, t: -40, rh: 0 }));
    const theta = 233.15 * Math.pow(1000 / 300, 0.2854);
    assert.ok(dry >= theta && dry - theta < 0.5, `${dry} against theta ${theta}`);
    assert.ok(Number.isNaN(value(air({ t: 20 }))) && Number.isNaN(value(air({ rh: 50 }))));
});

test('a field\'s ramp has the map\'s colour for every value, whatever the unit, and greys without the catalog', () => {
    const units = { tempUnit: 'F', windSpeedUnit: 'mph' };
    const near = (id, own, stored) => {
        const field = sectionField(id), scale = field.scale(units), map = findColormapByKey(COLORMAPS, field.colormap.name);
        const { ramp, positionOf } = sectionColors(field, scale, COLORMAPS);
        const at = Math.round(positionOf(scale.toDisplay(own)) * (ramp.length / 4 - 1)) * 4;
        mapValueToRgba(stored, map, map.range).forEach((channel, c) => assert.ok(Math.abs(ramp[at + c] - channel) <= 2, `${id} at ${own}: ${ramp.slice(at, at + 4)}`));
    };
    // The map's own low-level temperature fields, not whatever colormap the section names.
    for (const level of [925, 850, 700]) assert.equal(sectionField('temperature').colormap.name, getModelField(`HRRR_TMP_${level}MB`).colormap.name);
    for (const celsius of [-28, -7, -1, 1, 12, 31]) near('temperature', celsius, celsius + 273.15);
    for (const ms of [5, 20, 30, 50, 70]) near('wind_speed', ms, ms);
    for (const kelvin of [285, 312, 335, 360]) near('theta_e', kelvin, kelvin);
    const field = sectionField('relative_humidity'), { ramp, positionOf } = sectionColors(field, field.scale(units), []);
    assert.deepEqual([...ramp.slice(0, 4), ...ramp.slice(-4)], [32, 32, 32, 255, 240, 240, 240, 255]);
    assert.equal(positionOf(50), 0.5);
});

test('lines sit on their values however unevenly they are spaced', () => {
    const marks = [1, 2, 5, 11];
    const close = (v, expected) => assert.ok(Math.abs(steppedPosition(v, marks) - expected / 3) < 1e-9, `${v}`);
    [[1, 0], [1.5, 0.5], [2, 1], [3.5, 1.5], [5, 2], [8, 2.5], [11, 3]].forEach(([v, expected]) => close(v, expected));
    assert.ok(steppedPosition(0, marks) < 0 && steppedPosition(20, marks) > 1);
    assert.ok(Number.isNaN(steppedPosition(Number.NaN, marks)));
    // Values rising with height: one line for each value inside, level across the section and at its share of the row.
    const n = 4, levels = [1000, 900, 800, 700];
    const grid = { levels, km: [0, 1, 2, 3], values: Float32Array.from({ length: n * 4 }, (_, k) => [0.5, 1.5, 3.5, 7.5][Math.floor(k / n)]), wind: null, surfaceP: null };
    const scale = { ...PLAIN, ticks: marks, lines: marks };
    const { lines } = prepareSection(grid, scale, BLUES);
    assert.deepEqual(prepareSection(grid, { ...scale, lines: [] }, BLUES).lines, []);
    assert.deepEqual(lines.map((line) => line.value), [1, 2, 5]);
    lines.forEach((line, k) => assert.ok(line.points.every(([, row]) => Math.abs(row - [0.5, 1.25, 2.375][k]) < 1e-6), `${line.value}`));
});

test('standardPressure places the ground from terrain height', () => {
    assert.equal(standardPressure(0), 1013.25);
    assert.ok(Math.abs(standardPressure(1500) - 845.6) < 1);
    for (const height of [0, 1500, 5574, 10_900]) assert.ok(Math.abs(standardHeight(standardPressure(height)) - height) < 1);
    assert.ok(Math.abs(standardHeight(100) - 16_180) < 30, 'above 11 km the standard atmosphere is isothermal');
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
    assert.deepEqual([...await sampleAlong(reader, [10.4], [5.6], new AbortController().signal, true)], [10 + 6000], 'the nearest cell alone');
    reads.pop();
    // x 10-11 and 40-41 in chunk row 0; x 63-64 and y 40-41 in chunks (1,1) and (2,1).
    assert.deepEqual(reads.sort(), ['0,0', '0,32', '32,32', '32,64']);
});

test('sampleAlong counts an open-water cell of the terrain as sea level before blending it with the land', async () => {
    const reader = { getDimensions: () => [2, 2], getChunkDimensions: () => [2, 2], read: async () => Float32Array.of(1000, 1000, 1000, -999) };
    const at = (...nodata) => sampleAlong(reader, [0.5], [0.5], new AbortController().signal, false, ...nodata);
    assert.deepEqual([...await at(-900)], [750]);
    assert.deepEqual([...await at()], [500.25], 'other fields keep every value');
});

const LEVELS = [1000, 850, 500, 100];
const fullView = (grid) => viewOf(FULL_WINDOW, grid);
const rising = (n, levels, at) => Float32Array.from({ length: n * levels.length }, (_, i) => at(Math.floor(i / n), i % n));
const PLAIN = { unit: 'u', decimals: 0, toDisplay: (v) => v, ticks: [3, 6, 9, 12], lines: [6, 12], isSmoothed: false };
/** Blue rising by 17 a unit from 0 to 15. */
const BLUES = { ramp: Uint8Array.from({ length: 256 * 4 }, (_, i) => [0, 0, Math.floor(i / 4), 255][i % 4]), positionOf: (v) => v / 15 };

test('plot geometry maps pressure on a log scale and samples by distance, over the whole section or a part of it', () => {
    const grid = { levels: LEVELS, km: [0, 50, 100], values: rising(3, LEVELS, (r, k) => r * 3 + k + 1), wind: null, surfaceP: null };
    const area = plotArea(600, 300), full = fullView(grid);
    assert.deepEqual([full.km0, full.km1, full.p0, Math.round(full.p1 * 1e6) / 1e6], [0, 100, 1000, 100]);
    assert.equal(yOfPressure(1000, full, area), area.y1);
    assert.ok(Math.abs(yOfPressure(100, full, area) - area.y0) < 1e-6);
    assert.ok(Math.abs(yOfPressure(316.2, full, area) - (area.y0 + area.y1) / 2) < 0.1, 'half way up a log axis from 1000 to 100 hPa is about 316 hPa');
    assert.ok(Math.abs(pressureOfY(yOfPressure(700, full, area), full, area) - 700) < 1e-6);
    assert.equal(rowOfPressure(1000, grid.levels), 0);
    assert.equal(rowOfPressure(500, grid.levels), 2);
    assert.ok(Math.abs(rowOfPressure(Math.sqrt(500 * 100), grid.levels) - 2.5) < 1e-9);
    assert.equal(sampleOfX(area.x0, grid, full, area), 0);
    assert.equal(sampleOfX(area.x1, grid, full, area), 2);
    assert.equal(sampleOfX((area.x0 + area.x1) / 2, grid, full, area), 1);
    assert.equal(valueAt(grid.values, 3, 4, 0.5, 0.5), (1 + 2 + 4 + 5) / 4);
    const part = { km0: 50, km1: 100, p0: 850, p1: 500 };
    assert.equal(sampleOfX(area.x0, grid, part, area), 1);
    assert.equal(yOfPressure(850, part, area), area.y1);
    assert.ok(Math.abs(pressureOfY(area.y0, part, area) - 500) < 1e-9);
});

test('axis labels are standard levels and round distances that never collide, finer over a smaller view', () => {
    const area = plotArea(970, 280);
    const full = { km0: 0, km1: 924, p0: 1000, p1: SECTION_TOP_HPA };
    const levels = pressureTicks(full, area);
    for (const p of [850, 700, 500, 300, 200]) assert.ok(levels.some((tick) => tick.p === p), `${p} hPa is labelled`);
    for (let i = 1; i < levels.length; i++) assert.ok(levels[i - 1].y - levels[i].y >= 17);
    const near = pressureTicks({ ...full, p1: 750 }, area).map((tick) => tick.p);
    assert.ok(near.includes(950) && near.includes(900) && near.includes(800), near.join());

    const miles = distanceTicks(full, area, 0.621371, 924);
    assert.deepEqual(miles.map((tick) => tick.value), [100, 200, 300, 400, 500]);
    assert.ok(miles.every((tick) => tick.x - area.x0 >= 40 && area.x1 - tick.x >= 40), 'clear of the A and B badges');
    // Away from the ends there are no badges to keep clear of.
    assert.deepEqual(distanceTicks({ ...full, km0: 400, km1: 460 }, area, 1, 924).map((tick) => tick.value), [400, 410, 420, 430, 440, 450, 460]);
});

test('zooming keeps the point under the pointer still, stops at both limits and never leaves the section', () => {
    const at = (w, ax, ay) => [w.x0 + ax * (w.x1 - w.x0), w.y0 + ay * (w.y1 - w.y0)];
    const close = (a, b) => a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) < 1e-9, `${a} against ${b}`));
    let w = FULL_WINDOW;
    for (let k = 0; k < 3; k++) {
        const held = at(w, 0.7, 0.2);
        w = zoomAbout(w, 1.5, 1.5, 0.7, 0.2);
        close(at(w, 0.7, 0.2), held);
    }
    for (let k = 0; k < 20; k++) w = zoomAbout(w, 2, 2, 0.5, 0);
    assert.ok(isClosest(w) && Math.abs(w.x1 - w.x0 - 1 / MAX_ZOOM) < 1e-9);
    for (let k = 0; k < 20; k++) w = zoomAbout(w, 0.5, 0.5, 0.1, 0.9);
    assert.ok(isFull(w));
    close([w.x0, w.x1, w.y0, w.y1], [0, 1, 0, 1]);

    const height = zoomAbout(FULL_WINDOW, 1, 4, 0.5, 0);
    assert.deepEqual(height, { x0: 0, x1: 1, y0: 0, y1: 0.25 });
    assert.ok(!isFull(height) && !isClosest(height));
    // Dragging past an edge stops there with the zoom unchanged.
    assert.deepEqual(panBy(height, -3, -3), height);
    const up = panBy(height, 0, 9);
    assert.deepEqual([up.y0, up.y1], [0.75, 1]);

    const view = viewOf(zoomAbout(FULL_WINDOW, 8, 8, 0.5, 0), { levels: [1000, 100], km: [0, 800] });
    assert.ok(view.p0 === 1000 && Math.abs(view.p1 - 750) < 1, 'closest at the ground is about 1000 to 750 hPa');
});

test('a wheel notch, a line-stepping wheel and a trackpad pinch zoom at a sane rate, and the axis labels are their own zones', () => {
    assert.ok(Math.abs(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false }, 235) - 1.22) < 0.01);
    assert.ok(Math.abs(wheelFactor({ deltaY: 3, deltaMode: 1, ctrlKey: false }, 235) - Math.exp(-0.096)) < 1e-9);
    assert.ok(wheelFactor({ deltaY: -5, deltaMode: 0, ctrlKey: true }, 235) > 1.05);
    assert.equal(wheelFactor({ deltaY: -9000, deltaMode: 0, ctrlKey: false }, 235), Math.exp(0.4));
    const area = plotArea(970, 280);
    assert.deepEqual([[400, 100], [10, 100], [400, 270], [10, 270], [960, 100]].map(([x, y]) => zoneAt(x, y, area)), ['plot', 'pressure', 'distance', null, null]);
});

test('typing in the field menu finds a field by its first letters, and a repeated letter steps through its matches', () => {
    const labels = ['Temperature', 'Theta-E', 'Potential temperature', 'Wind', 'Wind along the line', 'Wind across the line'];
    assert.equal(typeAhead(labels, 't', -1), 0);
    assert.equal(typeAhead(labels, 't', 0), 1);
    assert.equal(typeAhead(labels, 'tt', 1), 0, 'round to the start');
    assert.equal(typeAhead(labels, 'th', 0), 1);
    assert.equal(typeAhead(labels, 'WIND AC', 3), 5);
    assert.equal(typeAhead(labels, 'x', 2), 2);
});

test('the colour bar labels freezing and the lines before other marks', () => {
    const labelsOf = (id, height) => {
        const field = sectionField(id), scale = field.scale({ tempUnit: 'F', windSpeedUnit: 'mph' });
        return barLabels(scale, sectionColors(field, scale, COLORMAPS).positionOf, height);
    };
    const labels = labelsOf('temperature', 235);
    for (const line of [0, 32, 60]) assert.ok(labels.includes(line), `${line} is labelled`);
    assert.ok(!labels.includes(40), 'too close to 32');
    const vertical = labelsOf('vertical_velocity', 260);
    assert.deepEqual(vertical, vertical.map((mark) => -mark).reverse(), 'both signs alike');
});

test('smoothing runs along the line only, keeps gaps and leaves global grids and vertical motion alone', () => {
    const smoothed = smoothAlong(Float32Array.from([0, 4, 0, Number.NaN, 8, 8, 8, 8]), 4, 1);
    assert.deepEqual([...smoothed].map((v) => (Number.isNaN(v) ? 'NaN' : v)), [1, 2, 1, 'NaN', 8, 8, 8, 8]);
    const values = rising(3, LEVELS, (r, k) => (k === 1 ? 9 : 3));
    const at = (km, isSmoothed) => prepareSection({ levels: LEVELS, km, values, wind: null, surfaceP: null }, { ...PLAIN, isSmoothed }, { ...BLUES, positionOf: (v) => v }).positions[1];
    assert.equal(at([0, 3, 6], false), 9);
    assert.ok(at([0, 3, 6], true) < 9);
    assert.equal(at([0, 25, 50], true), 9);
});

/** Records what is drawn, with a canvas's own image data. */
function recorder(canvas) {
    const calls = [];
    const ctx = new Proxy({
        canvas,
        createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        createLinearGradient: () => ({ addColorStop() {} }),
        putImageData: (...args) => calls.push(['putImageData', ...args]),
    }, {
        get: (target, prop) => (prop in target ? target[prop] : (...args) => calls.push([prop, ...args])),
        set(target, prop, value) { calls.push(['set', prop, value]); target[prop] = value; return true; },
    });
    return { ctx, calls };
}

test('every pixel of the field has the ramp\'s colour for its own value, held past the ends', () => {
    const n = 5;
    const values = rising(n, LEVELS, (r, k) => r * 4 + k * 0.7);
    values[0] = Number.NaN;
    const grid = { levels: LEVELS, km: [0, 75, 150, 225, 300], values, wind: null, surfaceP: null };
    const canvas = { width: 400, height: 200 };
    const area = plotArea(canvas.width, canvas.height);
    // Up to 14.8: the ramp ends at 12 here, so the top of the plot is past it.
    const section = prepareSection(grid, PLAIN, { ...BLUES, positionOf: (v) => v / 12 });
    for (const view of [fullView(grid), { km0: 60, km1: 140, p0: 900, p1: 400 }]) {
        const { ctx, calls } = recorder(canvas);
        drawSection(ctx, section, { ...canvas, dpr: 1, view, distance: { unit: 'km', perKm: 1 } });
        const [, image] = calls.find((call) => call[0] === 'putImageData');
        for (let y = 3; y < image.height; y += 17) {
            for (let x = 3; x < image.width; x += 23) {
                const v = valueAt(values, n, 4, sampleOfX(area.x0 + x + 0.5, grid, view, area), rowOfPressure(pressureOfY(area.y0 + y + 0.5, view, area), LEVELS));
                const [r, g, b, a] = image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4);
                assert.deepEqual([r, g, a], [0, 0, 255]);
                assert.ok(Math.abs(b - Math.min(255, (v / 12) * 255)) < 0.51, `${x},${y} is ${v}, blue ${b}`);
            }
        }
    }
});

test('the end badges show only while the view reaches the ends', () => {
    const grid = { levels: LEVELS, km: [0, 75, 150, 225, 300], values: rising(5, LEVELS, (r) => r), wind: null, surfaceP: null };
    const badges = (x0, x1) => {
        const { ctx, calls } = recorder({ width: 800, height: 300 });
        drawSection(ctx, prepareSection(grid, PLAIN, BLUES), { width: 800, height: 300, dpr: 1, view: viewOf({ x0, x1, y0: 0, y1: 1 }, grid), distance: { unit: 'km', perKm: 1 } });
        return calls.filter((call) => call[0] === 'fillText' && /^[AB]$/.test(call[1])).map((call) => call[1]).join('');
    };
    assert.deepEqual([badges(0, 1), badges(0, 0.5), badges(0.5, 1), badges(0.2, 0.6)], ['AB', 'A', 'B', '']);
});

test('a wind section carries barbs above the ground only, from the right side, and clear of its lines\' labels', (t) => {
    const paths = [];
    globalThis.Path2D = class { constructor(d) { this.d = d; paths.push(this); } arc() { this.calm = true; } };
    t.after(() => { delete globalThis.Path2D; });
    const n = 5, km = [0, 75, 150, 225, 300];
    // From the west, 25 m/s and then 35 aloft, calm at the bottom level; the ground reaches 850 hPa at the far end.
    const u = rising(n, LEVELS, (r) => [0, 25, 25, 35][r]), v = new Float32Array(n * 4);
    const grid = { levels: LEVELS, km, values: u, wind: { u, v }, surfaceP: Float32Array.from([1013, 1013, 1013, 850, 850]) };
    const canvas = { width: 500, height: 300 };
    const { ctx, calls } = recorder(canvas);
    drawSection(ctx, prepareSection(grid, { ...PLAIN, lines: [30] }, BLUES, 'barbs'), { ...canvas, dpr: 1, view: fullView(grid), distance: { unit: 'km', perKm: 1 } });
    const area = plotArea(canvas.width, canvas.height);
    const starts = paths.filter((path) => path.d && !path.d.endsWith('Z')).map((path) => path.d.match(/^M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/).slice(1).map(Number));
    assert.ok(starts.length > 20, `${starts.length} barbs`);
    for (const [x0, y0, x1, y1] of starts) {
        assert.ok(x0 - x1 > 20 && Math.abs(y0 - y1) < 0.2, 'a westerly wind has its staff to the west');
        const p = pressureOfY(y0, fullView(grid), area);
        assert.ok(x0 - 12 < area.x0 + 0.62 * (area.x1 - area.x0) || p < 850, `nothing under the ground at ${p}`);
    }
    // Each label is written at the origin moved to its spot.
    const labels = calls.filter((call) => call[0] === 'translate').map((call) => call.slice(1));
    assert.ok(labels.length > 0);
    for (const [x0, y0, x1] of starts) assert.ok(labels.every(([x, y]) => Math.abs(x - (x0 + x1) / 2) >= 25 || Math.abs(y - y0) >= 17), `barb at ${x0},${y0} is over a label`);
});

test('vertical motion carries arrows up where air rises and down where it sinks, longer when faster, none when calm', (t) => {
    const paths = [];
    globalThis.Path2D = class { constructor(d) { paths.push(d); } };
    t.after(() => { delete globalThis.Path2D; });
    const n = 5;
    const field = sectionField('vertical_velocity'), scale = field.scale({ tempUnit: 'C', windSpeedUnit: 'kts' });
    const canvas = { width: 500, height: 300 };
    const arrows = (w) => {
        paths.length = 0;
        const grid = { levels: LEVELS, km: [0, 75, 150, 225, 300], values: new Float32Array(n * 4).fill(w), wind: null, surfaceP: null };
        drawSection(recorder(canvas).ctx, prepareSection(grid, scale, BLUES, field.overlay), { ...canvas, dpr: 1, view: fullView(grid), distance: { unit: 'km', perKm: 1 } });
        // Tail to tip, positive downward on screen.
        return paths.map((d) => d.match(/^M\S+ (\S+)L\S+ ([^M]+)M/).slice(1).map(Number)).map(([tail, tip]) => tip - tail);
    };
    assert.equal(arrows(0.01).length, 0);
    const [up] = arrows(0.03), [fastUp] = arrows(3), [down] = arrows(-0.3);
    assert.equal(up, -10);
    assert.equal(fastUp, -22);
    assert.equal(down, 16);
    // The tallest arrow still fits between two rows.
    assert.ok(Math.abs(arrows(50)[0]) < 36);
});

test('the plot labels its lines, both axes once with their unit, the ends and the colour bar', () => {
    const n = 5;
    const grid = { levels: LEVELS, km: [0, 75, 150, 225, 300], values: rising(n, LEVELS, (r, k) => r * n + k), wind: null, surfaceP: Float32Array.from({ length: n }, () => 1013) };
    const canvas = { width: 800, height: 500 };
    const { ctx, calls } = recorder(canvas);
    drawSection(ctx, prepareSection(grid, PLAIN, BLUES), { ...canvas, dpr: 2, view: fullView(grid), distance: { unit: 'km', perKm: 1 } });
    const area = plotArea(canvas.width, canvas.height);
    const texts = calls.filter((call) => call[0] === 'fillText');
    const lineLabels = calls.filter((call) => call[0] === 'strokeText').map((call) => call[1]);
    assert.ok(lineLabels.length > 0 && lineLabels.every((text) => text === '6' || text === '12'), lineLabels.join());
    for (const once of ['hPa', 'u', 'A', 'B', '250 km']) assert.equal(texts.filter((call) => call[1] === once).length, 1, once);
    assert.deepEqual(texts.filter((call) => call[2] > area.x1 + 20 && call[1] !== 'u').map((call) => call[1]), ['3', '6', '9', '12']);
});
