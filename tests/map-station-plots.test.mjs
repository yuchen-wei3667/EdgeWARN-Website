import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    buildStationPlots,
    metarHourFor,
    metarPlotObs,
    stationsToDraw,
} from '../src/components/Map/maplibre/stationPlotMaplibre.ts';
import { buildLayerFamilies } from '../src/components/UI/Panels/layerPicker/buildLayerFamilies.ts';
import { toggleBinding } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';

const entry = (station, extra = {}) => ({
    observation_time: '2026-11-30T21:53:00.000Z',
    station,
    coordinates: [35.4, -97.6],
    wind: { direction: '200', speed: '15', gust: '25' },
    temperature: '21.1',
    dewpoint: '18.3',
    cover: 'BKN',
    weather: '-TSRA BR',
    slpHpa: 1008.4,
    ...extra,
});

test('a METAR route entry reads as a station plot observation', () => {
    assert.deepEqual(metarPlotObs(entry('KOKC')), {
        station: 'KOKC',
        tempC: 21.1,
        dewpointC: 18.3,
        windDirDeg: 200,
        windSpeedKt: 15,
        gustKt: 25,
        visibilityM: null,
        skyCover: 'BKN',
        mslpHpa: 1008.4,
        weather: '-TSRA BR',
    });
});

test('blanks, variable and calm winds, and covers a plot cannot draw become null', () => {
    const obs = metarPlotObs(entry('KABC', {
        wind: { direction: 'VRB', speed: '4', gust: null }, temperature: '', dewpoint: 'x', cover: 'OVX', weather: undefined, slpHpa: undefined,
    }));
    assert.equal(obs.tempC, null);
    assert.equal(obs.dewpointC, null);
    assert.equal(obs.windDirDeg, null, 'variable');
    assert.equal(obs.windSpeedKt, 4);
    assert.equal(obs.gustKt, null);
    assert.equal(obs.skyCover, null, 'OVX is not a plotted cover');
    assert.equal(obs.mslpHpa, null);
    assert.equal(obs.weather, null);
    assert.equal(metarPlotObs(entry('KCLM', { wind: { direction: '0', speed: '0', gust: null } })).windDirDeg, null, 'calm');
    assert.equal(metarPlotObs(entry('KCLR', { cover: 'CLR' })).skyCover, 'CLR');
});

test('plots come in station order, skip stations without a place and follow the temperature unit', () => {
    const plots = buildStationPlots([entry('KTUL'), entry('KBAD', { coordinates: [Number.NaN, 1] }), entry('KOKC', { coordinates: [35, -97] })], 'F');
    assert.deepEqual(plots.map((p) => p.model.station), ['KOKC', 'KTUL']);
    assert.deepEqual([plots[0].lat, plots[0].lon], [35, -97]);
    const texts = Object.fromEntries(plots[0].model.texts.map((t) => [t.field, t.text]));
    assert.equal(texts.temperature, '70');
    assert.equal(texts.dewpoint, '65');
    assert.equal(texts.pressure, '084');
    assert.equal(texts.gust, 'G25');
    assert.equal(plots[0].model.skyOktas, 6);
    assert.equal(plots[0].model.weatherCode, 95);
    assert.equal(plots[0].weather, '-TSRA BR');
    assert.equal(buildStationPlots([entry('KOKC')], 'C')[0].model.texts.find((t) => t.field === 'temperature').text, '21');
});

test('the METAR hour is the newest at or before the map time, never a later one', () => {
    const stamps = ['20261130-190000', '20261130-200000', '20261130-210000'];
    assert.equal(metarHourFor('20261130-205800', stamps), '20261130-200000');
    assert.equal(metarHourFor('20261130-210000', stamps), '20261130-210000');
    assert.equal(metarHourFor('20261130-221500', stamps), '20261130-210000');
    assert.equal(metarHourFor('20261130-224000', stamps), null, 'over 90 minutes old');
    assert.equal(metarHourFor('20261130-185900', stamps), null, 'before the first hour');
    assert.equal(metarHourFor(null, stamps), null);
});

test('plots off screen are dropped and overlapping plots are thinned to one', () => {
    const view = { width: 800, height: 600 };
    const geometry = { width: 64, height: 40, marginPx: 32 };
    const points = [
        { x: 100, y: 100 },
        { x: 120, y: 110 }, // overlaps the first
        { x: 300, y: 100 },
        { x: -100, y: 100 }, // off screen
        { x: 820, y: 300 }, // inside the margin
    ];
    assert.deepEqual(stationsToDraw(points, view, geometry), [0, 2, 4]);
    assert.deepEqual(stationsToDraw([], view, geometry), []);
});

test('station plots sit with the observations in the layer picker and switch from their row', () => {
    const sections = buildLayerFamilies({ products: [], isMrmsProduct: () => false, isGoesProduct: () => false });
    const item = sections.flatMap((s) => s.singles).find((i) => i.id === 'station_plots');
    assert.equal(item?.category, 'observations');
    let toggled = 0;
    const binding = toggleBinding(item, {
        layerState: { showStationPlots: true, toggleStationPlots: () => { toggled += 1; } },
        activeLayers: {}, onLayerToggle: () => {}, onOpacityChange: () => {},
    });
    assert.equal(binding.on, true);
    binding.toggle();
    assert.equal(toggled, 1);
});

test('the plot canvas stylesheet keeps every value in its token block', () => {
    const css = readFileSync(new URL('../src/components/Map/maplibre/StationPlotCanvas.module.css', import.meta.url), 'utf8');
    const below = css.slice(css.indexOf('position:'));
    assert.doesNotMatch(below, /#[0-9a-f]{3,8}\b|rgba?\(|\d(?:px|rem|ms|deg)\b/i);
    assert.match(css, /--sp-layer:/);
});
