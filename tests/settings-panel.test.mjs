import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/hooks/useSettings.ts';
import {
    formatClock, formatDistanceMeters, formatHailMm, formatHeightFeet, formatPrecipInches, formatPressureMb, formatTempC, formatWindKnots, UTC_CLOCK,
} from '../src/utils/units/displayUnits.ts';
import { mapAlertSeverity } from '../src/components/Map/layers/nws/alertSeverities.ts';
import { shouldRenderFeature } from '../src/components/Map/layers/nws/nwsLayerHelpers.ts';
import { changedCount, presetOf, searchSettings, searchTerms, sectionOf, sectionSummary, UNIT_PRESETS } from '../src/components/UI/Panels/settings/settingsModel.ts';
import { formatSlotTime } from '../src/components/Map/ui/timeline/slots.ts';
import { labelPlotObs } from '../src/components/Map/maplibre/stationPlotMaplibre.ts';

test('saved settings from before the new keys still load, and bad values fall back to defaults', () => {
    const old = sanitizeSettings({ playbackSpeed: 500, tempUnit: 'C', windSpeedUnit: 'kts' });
    assert.equal(old.playbackSpeed, 500);
    assert.equal(old.tempUnit, 'C');
    assert.equal(old.warningFlash, true);
    assert.equal(old.distanceUnit, 'mi');
    assert.deepEqual(old.layerOpacity, DEFAULT_SETTINGS.layerOpacity);
    const bad = sanitizeSettings({ alertVolume: 400, locationPollMs: 7, mapAlertSeverities: ['Severe', 'nope', 'Extreme'], goesSatellite: 'north', goesSector: 'Z', volumeHideBelowDbz: -5, savedView: 3 });
    assert.equal(bad.alertVolume, 100);
    assert.equal(bad.locationPollMs, DEFAULT_SETTINGS.locationPollMs);
    assert.deepEqual(bad.mapAlertSeverities, ['Extreme', 'Severe']);
    assert.equal(bad.goesSatellite, 'east');
    assert.equal(bad.goesSector, 'C');
    assert.equal(sanitizeSettings({ goesSatellite: 'west' }).goesSatellite, 'west');
    assert.equal(bad.volumeHideBelowDbz, 0);
    assert.equal(bad.savedView, null);
    assert.deepEqual(sanitizeSettings(null), sanitizeSettings({}));
});

test('one formatter shows every unit the way Settings chose', () => {
    const us = { ...UNIT_PRESETS.US };
    const metric = { ...UNIT_PRESETS.Metric };
    assert.equal(formatDistanceMeters(33_800, us, 0), '21 mi');
    assert.equal(formatDistanceMeters(33_800, metric, 0), '34 km');
    assert.equal(formatDistanceMeters(33_800, UNIT_PRESETS.Aviation, 0), '18 nm');
    assert.equal(formatWindKnots(26, us), '30 mph');
    assert.equal(formatWindKnots(26, UNIT_PRESETS.Aviation), '26 kt');
    assert.equal(formatHailMm(31.75, us), '1.25 in');
    assert.equal(formatHailMm(31.75, metric), '32 mm');
    assert.equal(formatHeightFeet(42_000, us), '42,000 ft');
    assert.equal(formatHeightFeet(42_000, { heightUnit: 'kft' }), '42 kft');
    assert.equal(formatHeightFeet(42_000, metric), '12,800 m');
    assert.equal(formatTempC(7.2, us), '45°F');
    assert.equal(formatPressureMb(1017.3, us), '30.04 inHg');
    assert.equal(formatPressureMb(1017.3, metric), '1017 mb');
    assert.equal(formatPrecipInches(0.84, us), '0.84 in');
    assert.equal(formatPrecipInches(0.84, metric), '21 mm');
    const ms = Date.UTC(2026, 11, 4, 0, 41);
    assert.equal(formatClock(ms, { timeZone: 'utc', clockFormat: '24h' }), '00:41 UTC');
    assert.equal(formatClock(ms, { timeZone: 'utc', clockFormat: '12h' }), '12:41 AM UTC');
    // The timeline's pure helpers keep their UTC labels when given no settings.
    assert.equal(formatSlotTime(ms), '00:41Z');
    assert.equal(formatSlotTime(ms, UTC_CLOCK), '00:41Z');
});

test('an alert with a missing or unranked severity falls under the Unknown chip', () => {
    assert.equal(mapAlertSeverity('Extreme'), 'Extreme');
    assert.equal(mapAlertSeverity('Minor'), 'Minor');
    assert.equal(mapAlertSeverity('Unknown'), 'Unknown');
    assert.equal(mapAlertSeverity(undefined), 'Unknown');
    assert.equal(mapAlertSeverity('severe'), 'Unknown');
});

test('the map hides alerts in severity levels turned off', () => {
    const alert = (event, severity) => ({ properties: { event, severity } });
    const settings = { severities: ['Extreme', 'Severe', 'Unknown'] };
    assert.equal(shouldRenderFeature(alert('Tornado Warning', 'Extreme'), 'All', 'All', settings), true);
    assert.equal(shouldRenderFeature(alert('Winter Storm Warning', 'Severe'), 'All', 'All', settings), true);
    assert.equal(shouldRenderFeature(alert('Wind Advisory', 'Moderate'), 'All', 'All', settings), false);
    assert.equal(shouldRenderFeature(alert('Flood Warning', undefined), 'All', 'All', settings), true);
    assert.equal(shouldRenderFeature(alert('Flood Warning', undefined), 'All', 'All', { severities: ['Extreme'] }), false);
    assert.equal(shouldRenderFeature(alert('Wind Advisory', 'Moderate'), 'All', 'All'), true);
});

test('search reaches rows a level down, leaves desktop rows off phones, and summaries read the settings', () => {
    const labels = (query, phone = false) => searchSettings(searchTerms(query), phone).map((hit) => hit.item.id);
    assert.deepEqual(labels('siren'), ['tone']);
    assert.ok(labels('velocity').includes('pal_vel'));
    assert.ok(labels('celsius').includes('temp'));
    assert.deepEqual(labels('goes-west'), ['satellite']);
    assert.ok(labels('hover').includes('hover'));
    assert.ok(!labels('hover', true).includes('hover'));
    assert.deepEqual(labels(''), []);
    const s = sanitizeSettings({ ...UNIT_PRESETS.Metric });
    assert.equal(presetOf(s), 'Metric');
    assert.equal(sectionSummary('units', s, { placeName: null, customTables: 0, serverName: 'EdgeWARN', cacheMb: 0 }), 'Metric, local time');
    // Metric keeps local time, the default, so eight of the nine rows differ.
    assert.equal(changedCount(sectionOf('units'), s), 8);
    assert.equal(changedCount(sectionOf('map'), DEFAULT_SETTINGS), 0);
});

test('station labels keep only the chosen reading', () => {
    const obs = { station: 'KHPN', tempC: 7, dewpointC: 1, windDirDeg: 40, windSpeedKt: 10, gustKt: null, visibilityM: null, skyCover: 'OVC', mslpHpa: 1017, weather: 'RA' };
    assert.deepEqual(labelPlotObs(obs, 'all'), obs);
    const temp = labelPlotObs(obs, 'temp');
    assert.equal(temp.tempC, 7);
    assert.equal(temp.dewpointC, null);
    assert.equal(temp.windSpeedKt, null);
    assert.equal(labelPlotObs(obs, 'wind').windSpeedKt, 10);
});

const css = readFileSync(new URL('../src/components/UI/Panels/settings/settings.module.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('the Settings stylesheet uses its tokens, not raw colours or sizes', () => {
    const offenders = [];
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const [, selector, body] = match;
        if (body.split(';').some((d) => d.trim().startsWith('--st-'))) continue;
        const stripped = body.replace(/var\(--[\w-]+\)/g, '');
        for (const found of stripped.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|(?<![\w.-])-?\d*\.?\d+(?:px|rem|em|ms|s|%|deg)(?![\w])/gi)) {
            if (/^-?0*\.?0+(?:px|rem|em|ms|s|%|deg)$/.test(found[0]) || found[0] === '100%') continue;
            offenders.push(`${selector.trim()} { ${found[0]} }`);
        }
    }
    assert.deepEqual(offenders, []);
    const declared = new Set([...css.matchAll(/(--st-[\w-]+)\s*:/g)].map((m) => m[1]));
    const used = new Set([...css.matchAll(/var\((--st-[\w-]+)\)/g)].map((m) => m[1]));
    assert.deepEqual([...used].filter((name) => !declared.has(name)), []);
    assert.match(css, /prefers-reduced-motion: reduce/);
    assert.match(css, /prefers-reduced-transparency: reduce/);
});
