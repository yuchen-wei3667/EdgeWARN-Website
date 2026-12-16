import assert from 'node:assert/strict';
import test from 'node:test';

import { SoundingClient } from '../src/components/Sounding/soundingClient.ts';
import { barbGeometry, runsPath } from '../src/components/Sounding/soundingDraw.ts';
import {
    applyProfileEdit, byteLabel, coordinateLabel, dayHourLabel, editCount, formatNumber, formatSpeed, formatTemp, formatVector, fromDisplayTemp, mergeColumns, modelOptions,
    NO_VALUE, problemFromError, seriesSteps, soundingModelIds, tableCsv, tableRows, TABLE_TABS, toDisplayTemp, unsupportedMessage, UNAVAILABLE_MESSAGE,
    usualStepMinutes, withPointEdit,
} from '../src/components/Sounding/soundingModel.ts';
import { viewerSounding } from '../src/components/ModelViewer/viewerSounding.ts';
import { mapSoundingLink } from '../src/components/Map/maplibre/mapSoundingLink.ts';
import { stepCells } from '../src/components/ModelViewer/forecastStepBar.ts';
import { getDataset, MODEL_IDS } from '@edgewarn/web-utils/models';
import { analyzeSounding } from '@edgewarn/web-utils/met';
import { barbSymbol } from '@edgewarn/web-utils/met/plot';
import { stableColumn, unstableColumn, straightWinds } from './sounding/helpers.mjs';

const units = { tempUnit: 'C', windSpeedUnit: 'kts' };
const blocked = MODEL_IDS.find((id) => modelOptions().find((o) => o.id === id)?.reason && !getDataset(id).ensemble);
const allowed = soundingModelIds()[0];
const windy = (col) => { const [u, v] = straightWinds(); return { ...col, u: Float32Array.from(u), v: Float32Array.from(v) }; };
const cell = (rows, id) => rows.find((r) => r.id === id).cells;

// ── the parameter table ──

test('a value the sounding cannot give is a dash in every tab, never a 0', () => {
    for (const { id } of TABLE_TABS) {
        const rows = tableRows(id, [null], units);
        assert.ok(rows.length > 0, id);
        assert.ok(rows.every((r) => r.cells.length === 1 && r.cells[0] === NO_VALUE), id);
    }
});

test('a stable column has no LFC, EL or CAPE and says so with dashes while its LCL and winds still read', () => {
    const analysis = analyzeSounding(windy(stableColumn()));
    const rows = tableRows('parcels', [analysis], units);
    assert.equal(cell(rows, 'sb.cape')[0], NO_VALUE);
    assert.equal(cell(rows, 'sb.lfc')[0], NO_VALUE);
    assert.equal(cell(rows, 'sb.el')[0], NO_VALUE);
    assert.notEqual(cell(tableRows('kinematic', [analysis], units), 'shear06')[0], NO_VALUE);
});

test('an unstable column reads numbers with units, and each compared model gets one column', () => {
    const a = analyzeSounding(windy(unstableColumn()));
    const rows = tableRows('parcels', [a, a, null, a], units);
    assert.equal(rows[0].cells.length, 4);
    assert.match(cell(rows, 'sb.cape')[0], /^\d+ J\/kg$/);
    assert.equal(cell(rows, 'sb.cape')[2], NO_VALUE);
    assert.equal(rows.filter((r) => r.group).length, 4);
    assert.deepEqual(rows.filter((r) => r.group).map((r) => r.group), ['Surface-based', 'Mixed-layer', 'Most unstable', 'Effective layer']);
});

test('the table follows the units: temperature differences scale, speeds convert', () => {
    const a = analyzeSounding(windy(unstableColumn()));
    const c = cell(tableRows('thermo', [a], { tempUnit: 'C', windSpeedUnit: 'kts' }), 'lr85')[0];
    const f = cell(tableRows('thermo', [a], { tempUnit: 'F', windSpeedUnit: 'kts' }), 'lr85')[0];
    assert.match(c, /°C\/km$/);
    assert.match(f, /°F\/km$/);
    assert.ok(Math.abs(parseFloat(f) - parseFloat(c) * 1.8) < 0.15);
    assert.match(formatSpeed(10, 'kts'), /^19 kts$/);
    assert.equal(formatSpeed(null, 'mph'), NO_VALUE);
    assert.equal(formatVector({ u: 0, v: -10 }, 'kts'), '0° / 19 kts');
    assert.equal(formatVector(null, 'kts'), NO_VALUE);
});

test('numbers: negative zero reads as 0, missing as a dash; temperatures round-trip', () => {
    assert.equal(formatNumber(-0.01, 0), '0');
    assert.equal(formatNumber(NaN), NO_VALUE);
    assert.equal(formatTemp(null, 'C'), NO_VALUE);
    assert.equal(formatTemp(20, 'F'), '68°F');
    assert.ok(Math.abs(fromDisplayTemp(toDisplayTemp(12.3, 'F'), 'F') - 12.3) < 1e-9);
});

test('the table as CSV has a column per model and quotes what needs it', () => {
    const a = analyzeSounding(windy(unstableColumn()));
    const csv = tableCsv([{ label: 'HRRR', analysis: a }, { label: 'GFS, 0.25', analysis: null }], units);
    const lines = csv.trim().split('\n');
    assert.equal(lines[0], 'tab,group,parameter,HRRR,"GFS, 0.25"');
    assert.ok(lines.some((l) => l.startsWith('Parcels,Surface-based,CAPE,')));
    assert.ok(lines.filter((l) => l.startsWith('Composites')).every((l) => l.endsWith(`,${NO_VALUE}`)), 'the missing model is dashes');
});

// ── surface edit ──

test('a surface edit copies the arrays, keeps the dewpoint under the temperature and leaves the original alone', () => {
    const col = unstableColumn();
    const t0 = col.t[0];
    assert.equal(applyProfileEdit(col, null), col);
    const edited = applyProfileEdit(col, { t: { 0: 20 }, td: { 0: 25 } });
    assert.equal(edited.t[0], 20);
    assert.equal(edited.td[0], 20);
    assert.equal(edited.surface.t, 20);
    assert.equal(col.t[0], t0);
    assert.equal(edited.p, col.p);
    assert.notEqual(edited.t, col.t);
    assert.equal(applyProfileEdit(col, { t: { 0: 500 }, td: {} }).t[0], 60);
    // The edit changes the answer the science gives.
    assert.notEqual(analyzeSounding(edited).parcels.sb.cape, analyzeSounding(col).parcels.sb.cape);
});

test('any level can be edited: the points are counted, set and removed without touching the source', () => {
    const col = unstableColumn();
    const level = 6;
    const before = [col.t[level], col.td[level]];
    let edit = withPointEdit(null, 't', level, col.t[level] + 4);
    edit = withPointEdit(edit, 'td', level, col.td[level] - 3);
    assert.equal(editCount(edit), 2);
    const edited = applyProfileEdit(col, edit);
    assert.equal(edited.t[level], before[0] + 4);
    assert.equal(edited.td[level], before[1] - 3);
    assert.deepEqual([col.t[level], col.td[level]], before);
    assert.equal(edited.t[0], col.t[0], 'other levels are unchanged');
    // A temperature dragged under its dewpoint pulls the dewpoint down with it.
    const cold = applyProfileEdit(col, withPointEdit(null, 't', level, col.td[level] - 10));
    assert.equal(cold.td[level], cold.t[level]);
    // Removing the last point gives back the one shape for "no edits".
    assert.equal(withPointEdit(withPointEdit(null, 't', level, 1), 't', level, null), null);
    assert.notEqual(analyzeSounding(edited).parcels.mu.cape, analyzeSounding(col).parcels.mu.cape);
});

// ── empty and error states ──

test('a model with no pressure levels gets the sentence the page shows', () => {
    assert.ok(blocked, 'a registered model has no profiles');
    const label = getDataset(blocked).label;
    assert.equal(unsupportedMessage(blocked), `Soundings are not available for ${label}: it has no pressure levels.`);
    assert.match(unsupportedMessage('nothing-like-it'), /is not a model/);
    const ensemble = MODEL_IDS.find((id) => getDataset(id).ensemble);
    if (ensemble) assert.match(unsupportedMessage(ensemble), /not available for/);
});

test('a read that is missing its run, time or variables says so; a network failure keeps its cause', () => {
    const missing = problemFromError(allowed, { kind: 'unavailable', message: 'Open-Meteo has no run.' });
    assert.equal(missing.kind, 'unavailable');
    assert.ok(missing.message.startsWith(UNAVAILABLE_MESSAGE));
    assert.ok(missing.message.endsWith('Open-Meteo has no run.'));
    assert.deepEqual(problemFromError(allowed, { kind: 'network', message: 'range fetch failed: 503' }), { kind: 'network', message: 'range fetch failed: 503' });
    assert.equal(problemFromError(blocked, { kind: 'unsupported', message: 'x' }).message, unsupportedMessage(blocked));
});

test('the models offered are those with profiles, and every other model carries its reason', () => {
    const options = modelOptions();
    assert.equal(options.length, MODEL_IDS.length);
    assert.ok(soundingModelIds().length > 0);
    for (const o of options) assert.equal(soundingModelIds().includes(o.id), o.reason === null, o.id);
    assert.ok(options.filter((o) => o.reason).every((o) => typeof o.reason === 'string' && o.reason.length > 10));
});

// ── valid times ──

test('the run lists its steps for the step bar, and the usual gap is the commonest one', () => {
    const init = Date.UTC(2026, 9, 29, 6);
    const hours = [0, 1, 2, 3, 6, 9, 12];
    const steps = seriesSteps(hours.map((h) => init + h * 3_600_000), init);
    assert.deepEqual(steps.map((s) => s.minutes), hours.map((h) => h * 60));
    assert.ok(steps.every((s) => s.published));
    assert.equal(usualStepMinutes(steps), 60);
    assert.equal(usualStepMinutes([]), 60);
    const cells = stepCells(steps, usualStepMinutes(steps));
    assert.equal(cells.length, 7);
    assert.equal(cells[4].span, 3);
});

test('columns read later join the ones held, replacing the same valid time', () => {
    const a = { validMs: 1 };
    const b = { validMs: 2 };
    const held = mergeColumns(new Map(), { columns: [a] });
    const next = mergeColumns(held, { columns: [b, { validMs: 1, again: true }] });
    assert.equal(held.size, 1);
    assert.equal(next.size, 2);
    assert.equal(next.get(1).again, true);
});

test('labels: run and valid time, coordinates, bytes', () => {
    assert.equal(dayHourLabel(Date.UTC(2026, 9, 29, 6)), '06Z Thu 29 Oct');
    assert.equal(coordinateLabel(35.208, -97.407), '35.21°N 97.41°W');
    assert.equal(byteLabel(110_000), '110 KB');
    assert.equal(byteLabel(1_250_000), '1.3 MB');
});

// ── the worker client ──

test('the client numbers requests, routes each answer to its asker, and drops a cancelled request', () => {
    const posted = [];
    const worker = { onmessage: null, postMessage: (m) => posted.push(m), terminate() { this.dead = true; } };
    let created = 0;
    const client = new SoundingClient(() => { created++; return worker; });
    assert.equal(created, 0);
    const heard = { a: [], b: [] };
    const a = client.send({ type: 'column', model: 'm', lat: 1, lon: 2, run: 'latest', validTimes: null }, (r) => heard.a.push(r.type));
    const b = client.send({ type: 'column', model: 'm', lat: 1, lon: 2, run: 'latest', validTimes: null }, (r) => heard.b.push(r.type));
    assert.equal(created, 1);
    assert.deepEqual(posted.map((m) => m.id), [a, b]);
    worker.onmessage({ data: { type: 'progress', id: a, phase: 'fetch', done: 1, total: 2 } });
    worker.onmessage({ data: { type: 'column', id: a, series: {}, cached: false } });
    worker.onmessage({ data: { type: 'column', id: a, series: {}, cached: false } });
    assert.deepEqual(heard.a, ['progress', 'column']);
    client.cancel(b);
    assert.deepEqual(posted.at(-1), { type: 'cancel', id: b });
    worker.onmessage({ data: { type: 'error', id: b, message: 'x', kind: 'network' } });
    assert.deepEqual(heard.b, []);
    client.cancel(b);
    assert.equal(posted.length, 3, 'a request already answered or cancelled is not cancelled again');
    client.dispose();
    assert.equal(worker.dead, true);
});

// ── drawing arithmetic ──

test('barbs: pennants, full and half barbs are drawn as the symbol says, and a calm wind is a circle', () => {
    const ms = (kt) => kt / 1.943844;
    const geometry = (kt) => barbGeometry(0, 0, 270, barbSymbol(ms(kt)));
    assert.equal(geometry(0).calm, true);
    assert.equal(geometry(0).lines, '');
    const full = geometry(65);
    assert.equal((full.pennants.match(/Z/g) ?? []).length, 1);
    assert.equal((full.lines.match(/M/g) ?? []).length, 3, 'staff, one full barb, one half barb');
    assert.equal((geometry(100).pennants.match(/Z/g) ?? []).length, 2);
    // A westerly (from 270) has its staff pointing west of the station.
    assert.ok(Number(geometry(20).lines.match(/L(-?[\d.]+) /)[1]) < 0);
    assert.equal(runsPath([[{ x: 1, y: 2 }], [{ x: 1, y: 2 }, { x: 3, y: 4 }]]), 'M1.0 2.0L3.0 4.0');
});

// ── the handoffs ──

test('a held point opens a sounding for the panel model, run and valid time; a model without profiles says why', () => {
    const point = { lat: 35.2, lng: -97.4 };
    const valid = Date.UTC(2026, 9, 29, 12);
    const init = Date.UTC(2026, 9, 29, 6);
    const ok = viewerSounding({ model: allowed, run: 'latest', field: 'F', initMs: init }, point, valid);
    assert.equal(ok.ok, true);
    assert.match(ok.href, /^\/sounding\?lat=35\.200&lon=-97\.400&model=/);
    assert.match(ok.href, /valid=2026102912/);
    assert.match(ok.href, /run=2026102906/);
    assert.match(ok.href, /from=models/);
    assert.equal(viewerSounding({ model: allowed, run: 'latest', field: 'F', initMs: null }, null, valid), null);
    const no = viewerSounding({ model: blocked, run: 'latest', field: 'F', initMs: init }, point, valid);
    assert.equal(no.ok, false);
    assert.match(no.reason, /no pressure levels|not available/);
});

test('the map popup link names the model and keeps the frame only when it belongs to the run', () => {
    const init = Date.UTC(2026, 9, 29, 6);
    const link = mapSoundingLink({ modelId: allowed, runInitMs: init, modelTimestamp: '20261029-120000', lat: 35.2, lon: -97.4 });
    assert.ok(link);
    assert.equal(link.label, `${getDataset(allowed).shortLabel} sounding`);
    assert.match(link.href, /valid=2026102912/);
    assert.match(link.href, /from=map/);
    const observed = mapSoundingLink({ modelId: allowed, runInitMs: init, modelTimestamp: '20261029-000000', lat: 35.2, lon: -97.4 });
    assert.doesNotMatch(observed.href, /valid=/);
    const fallback = mapSoundingLink({ modelId: blocked, runInitMs: init, modelTimestamp: null, lat: 35.2, lon: -97.4 });
    assert.ok(fallback, 'another map model with profiles stands in');
    assert.doesNotMatch(fallback.href, new RegExp(`model=${blocked}\\b`));
});
