import assert from 'node:assert/strict';
import test from 'node:test';
import { soundingCsv } from '@edgewarn/web-utils/met';
import { OmColumnSource } from '../../src/utils/sounding/sources/omPointReader.ts';
import { HRRR, NORMAN, VALID_21Z, replayFetch } from './omFixture.mjs';

/** The export of a real recorded column: stable header, provenance first, one row per level, empty for what is missing. */

const read = async () => {
    const { fetch } = replayFetch();
    return new OmColumnSource({ fetch }).readSeries({ model: 'hrrr', ...NORMAN, run: HRRR.initMs, validTimes: [VALID_21Z], vertical: false }, { signal: new AbortController().signal });
};

test('the file leads with provenance and credit, then a stable header, then a row per level', async () => {
    const series = await read();
    const csv = soundingCsv(series, series.columns[0]);
    const lines = csv.trimEnd().split('\n');
    const header = lines.findIndex((l) => !l.startsWith('#'));
    assert.match(lines[0], /Weather data by Open-Meteo\.com \(CC BY 4\.0\)/);
    assert.ok(lines.includes('# model: hrrr') && lines.includes('# run: 2026-10-29T19:00Z') && lines.includes('# valid: 2026-10-29T21:00Z'));
    assert.ok(lines.some((l) => l.startsWith('# cell: i=901 j=407')));
    assert.ok(lines.some((l) => l.startsWith('# read: https://openmeteo.s3.amazonaws.com/data_spatial/ncep_hrrr_conus/')));
    assert.equal(lines[header], 'p_hpa,z_m_msl,z_m_agl,t_c,td_c,tv_c,tw_c,theta_k,theta_e_k,u_ms,v_ms,speed_ms,direction_deg');
    assert.equal(lines.length - header - 1, series.columns[0].p.length);
    const first = lines[header + 1].split(',');
    assert.equal(first.length, 13);
    assert.equal(first[2], '0', 'height above ground is zero at the surface row');
    assert.ok(Math.abs(Number(first[0]) - series.columns[0].p[0]) < 1e-3);
});

test('a missing value is an empty cell and vertical velocity adds a column only when the column has it', async () => {
    const series = await read();
    const column = { ...series.columns[0], td: Float32Array.from(series.columns[0].td, (v, k) => (k === 3 ? Number.NaN : v)) };
    const rows = soundingCsv(series, column).trimEnd().split('\n').filter((l) => !l.startsWith('#'));
    assert.equal(rows[0].split(',').length, 13);
    assert.equal(rows[4].split(',')[4], '', 'the dewpoint cell');
    assert.equal(rows[4].split(',')[8], '', 'and the theta-e that needs it');
    const withW = { ...series.columns[0], vertical: { units: 'm/s', values: Float32Array.from(series.columns[0].p, () => 0.25) } };
    const wRows = soundingCsv(series, withW).trimEnd().split('\n').filter((l) => !l.startsWith('#'));
    assert.ok(wRows[0].endsWith(',w_ms') && wRows[1].endsWith(',0.25'));
});
