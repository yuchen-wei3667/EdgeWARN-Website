import assert from 'node:assert/strict';
import test from 'node:test';
import { OmColumnSource, profileTarget, roundValidTime, spatialRunUrl } from '../../src/utils/sounding/sources/omPointReader.ts';
import { ColumnError } from '../../src/utils/sounding/sources/types.ts';
import { analyzeSounding } from '@edgewarn/web-utils/met';
import { dewpointFromRelativeHumidity, saturationVapourPressure } from '@edgewarn/web-utils/met';
import { DENVER, HRRR, HRRR_PROVIDER_DIR, IFS, NEW_YORK, NORMAN, VALID_21Z, VALID_22Z, latestJson, replayFetch } from './omFixture.mjs';

/**
 * The Open-Meteo point source against real recorded bytes (HRRR 19Z run, Norman and Denver). What was read is checked
 * against the request log, so a regression that fetched the whole run, another model or another source shows up here.
 */
const INIT = HRRR.initMs;
const read = (source, extra = {}, point = NORMAN) =>
    source.readSeries({ model: 'hrrr', ...point, run: INIT, validTimes: [VALID_21Z], ...extra }, { signal: new AbortController().signal });

test('a point resolves to the provider model, its grid and the nearest cell', () => {
    const norman = profileTarget('hrrr', NORMAN.lat, NORMAN.lon);
    assert.equal(norman.slug, 'ncep_hrrr_conus');
    assert.deepEqual([norman.cell.i, norman.cell.j], [901, 407]);
    assert.ok(Math.abs(norman.cell.lat - 35.2076) < 1e-3 && Math.abs(norman.cell.lon + 97.4398) < 1e-3);
    // Open-Meteo's global grid runs south to north from -180, not like the dataset's own.
    const ifs = profileTarget('ecmwf-ifs', DENVER.lat, DENVER.lon);
    assert.deepEqual([ifs.cell.i, ifs.cell.j], [300, 519]);
    assert.equal(ifs.projection.rotation(ifs.cell.lat, ifs.cell.lon), 0);
    assert.ok(norman.projection.rotation(DENVER.lat, DENVER.lon) !== 0, 'the HRRR grid is turned');
});

test('a 15-minute model borrows its hourly parent and says which hour', () => {
    const target = profileTarget('hrrr-subh', NORMAN.lat, NORMAN.lon);
    assert.equal(target.dataset.id, 'hrrr');
    assert.equal(target.requested.id, 'hrrr-subh');
    assert.equal(target.roundMinutes, 60);
    assert.equal(roundValidTime(VALID_21Z + 15 * 60_000, 60), VALID_21Z);
    assert.equal(roundValidTime(VALID_21Z + 45 * 60_000, 60), VALID_22Z);
});

test('models without a usable profile are unsupported, with the reason', () => {
    for (const [model, lat, lon, reason] of [
        ['nbm', 40, -100, /no pressure levels/],
        ['hrrr', 51.5, -0.1, /outside the HRRR domain/],
        ['not-a-model', 40, -100, /Unknown model/],
    ]) {
        assert.throws(() => profileTarget(model, lat, lon), (e) => e instanceof ColumnError && e.kind === 'unsupported' && reason.test(e.message), model);
    }
});

test('the run directory follows the data_spatial layout', () => {
    assert.equal(spatialRunUrl('ncep_hrrr_conus', INIT), HRRR_PROVIDER_DIR);
});

test('one valid time is read from its own file only, and the byte accounting is exact', async () => {
    const { fetch, state } = replayFetch();
    const series = await read(new OmColumnSource({ fetch }));
    assert.equal(series.columns.length, 1);
    assert.equal(series.columns[0].validMs, VALID_21Z);
    assert.equal(series.type, 'open-meteo');
    assert.equal(series.model, 'hrrr');
    assert.equal(series.initMs, INIT);
    assert.equal(series.complete, true);
    assert.equal(series.validTimes.length, 19, 'the run lists 19 steps; only one was read');
    assert.ok(series.validTimes.includes(VALID_22Z));
    const files = new Set(state.log.map((l) => l.split(' ')[0]).filter((f) => f.endsWith('.om')));
    assert.deepEqual([...files].sort(), ['2026-10-29T2100.om', 'HSURF.om'], state.log.slice(0, 8).join('\n'));
    assert.equal(series.provenance.bytes, state.bytes, 'provenance counts exactly the body bytes received');
    assert.ok(state.bytes < 250_000, `${state.bytes} bytes`);
    assert.ok(series.provenance.urls.some((u) => u.endsWith('/meta.json')) && series.provenance.urls.some((u) => u.endsWith('HSURF.om')));
    assert.deepEqual(series.notes, []);
});

test('the column starts at the surface, rises strictly, and its values are physical', async () => {
    const { fetch } = replayFetch();
    const series = await read(new OmColumnSource({ fetch }));
    const c = series.columns[0];
    // 1000 hPa is below the 359 m terrain (976 hPa): 36 pressure levels (975 to 100) plus the surface row.
    assert.equal(c.p.length, 37);
    assert.equal(c.p[1], 975);
    assert.equal(c.z[0], 359, 'model terrain at Norman');
    assert.ok(c.p[0] > 970 && c.p[0] < 982, `surface pressure ${c.p[0]}`);
    for (let k = 1; k < c.p.length; k++) {
        assert.ok(c.p[k] < c.p[k - 1] && c.z[k] > c.z[k - 1], `level ${k}`);
        assert.ok(Number.isFinite(c.t[k]) && Number.isFinite(c.u[k]) && Number.isFinite(c.v[k]));
        assert.ok(c.td[k] <= c.t[k] + 1e-3, 'dewpoint never above temperature');
    }
    assert.equal(c.p.at(-1), 100);
    assert.deepEqual(c.surface, { p: c.p[0], z: c.z[0], t: c.t[0], td: c.td[0], u: c.u[0], v: c.v[0] });
    // The whole science core runs on it.
    const analysis = analyzeSounding(c);
    assert.ok(analysis.thermo.pw > 5 && analysis.thermo.pw < 80, `PW ${analysis.thermo.pw}`);
});

test('levels below the terrain are removed and the surface pressure follows the terrain', async () => {
    const { fetch } = replayFetch();
    const series = await read(new OmColumnSource({ fetch }), {}, DENVER);
    const c = series.columns[0];
    assert.equal(c.z[0], 1602);
    assert.ok(c.p[0] > 830 && c.p[0] < 848, `Denver surface pressure ${c.p[0]}`);
    assert.equal(c.p.length, 31, '30 levels above the ground plus the surface row');
    assert.ok(c.p[1] < c.p[0] && c.p[1] <= 825, 'the 850 hPa level is below the ground at Denver');
});

test('the dewpoint comes from temperature and humidity through the shared function', () => {
    for (const [t, rh] of [[25, 60], [-5, 90], [30, 10], [0, 100]]) {
        const td = dewpointFromRelativeHumidity(t, rh);
        assert.ok(Math.abs(saturationVapourPressure(td) - rh / 100 * saturationVapourPressure(t)) < 1e-9, `${t} C ${rh}%`);
    }
    assert.ok(Number.isNaN(dewpointFromRelativeHumidity(10, 0)) && Number.isNaN(dewpointFromRelativeHumidity(10, Number.NaN)));
});

test('two valid times read two files, in order, and the second skips the discovery the first paid for', async () => {
    const { fetch, state } = replayFetch();
    const both = await read(new OmColumnSource({ fetch }), { validTimes: [VALID_22Z, VALID_21Z] });
    assert.deepEqual(both.columns.map((c) => c.validMs), [VALID_21Z, VALID_22Z]);
    const files = new Set(state.log.map((l) => l.split(' ')[0]).filter((f) => f.endsWith('.om')));
    assert.deepEqual([...files].sort(), ['2026-10-29T2100.om', '2026-10-29T2200.om', 'HSURF.om']);
    const one = replayFetch();
    const single = await read(new OmColumnSource({ fetch: one.fetch }));
    // Measured: a new valid time is not free (about as many requests as the first), but it needs fewer bytes.
    assert.ok(both.provenance.bytes < 2 * single.provenance.bytes, `${both.provenance.bytes} bytes for two times against ${single.provenance.bytes} for one`);
});

test('reading the same cell and time again makes no request and returns the same values', async () => {
    const { fetch, state } = replayFetch();
    const source = new OmColumnSource({ fetch });
    const first = await read(source);
    const before = state.requests;
    const again = await read(source);
    // Only the (cached) run description may be revalidated; no byte of a field is read twice.
    assert.equal(again.provenance.bytes, 0);
    assert.equal(state.requests, before);
    assert.deepEqual(Array.from(again.columns[0].t), Array.from(first.columns[0].t));
    assert.deepEqual(Array.from(again.columns[0].u), Array.from(first.columns[0].u));
});

test('another cell of the same file reuses what was learned about the file', async () => {
    const { fetch, state } = replayFetch();
    const source = new OmColumnSource({ fetch });
    const norman = await read(source);
    const afterNorman = state.requests;
    const denver = await read(source, {}, DENVER);
    assert.ok(denver.columns[0].p.length < norman.columns[0].p.length);
    // Measured: the second cell skips the file's discovery (about half the bytes) but still reads each variable's chunk.
    assert.ok(denver.provenance.bytes < norman.provenance.bytes, `${denver.provenance.bytes} against ${norman.provenance.bytes}`);
    assert.ok(state.requests - afterNorman < afterNorman, 'no second discovery');
});

test('a sub-hourly request is the parent hour, and the series says so', async () => {
    const { fetch } = replayFetch();
    const series = await new OmColumnSource({ fetch }).readSeries(
        { model: 'hrrr-subh', ...NORMAN, run: INIT, validTimes: [VALID_21Z + 15 * 60_000] }, { signal: new AbortController().signal },
    );
    assert.equal(series.model, 'hrrr');
    assert.equal(series.columns[0].validMs, VALID_21Z);
    assert.match(series.notes.join('\n'), /HRRR 15-min has no pressure levels.*HRRR at 2026-10-29 21:00Z/);
});

test('a run the copy lacks falls back to its newest run with a visible note, never silently', async () => {
    const { fetch } = replayFetch();
    const series = await new OmColumnSource({ fetch }).readSeries(
        { model: 'hrrr', ...NORMAN, run: INIT - 3_600_000, validTimes: [VALID_21Z] }, { signal: new AbortController().signal },
    );
    assert.equal(series.initMs, INIT);
    assert.match(series.notes[0], /no 2026-10-29 18:00Z run of HRRR; showing its 2026-10-29 19:00Z run/);
});

test('a requested run that is also the newest, but absent, is unavailable', async () => {
    const { fetch } = replayFetch({ latest: latestJson('2026-10-29T18:00:00Z') });
    await assert.rejects(
        new OmColumnSource({ fetch }).readSeries({ model: 'hrrr', ...NORMAN, run: INIT - 3_600_000, validTimes: [VALID_21Z] }, { signal: new AbortController().signal }),
        (e) => e instanceof ColumnError && e.kind === 'unavailable' && /no HRRR run at 2026-10-29 18:00Z/.test(e.message),
    );
});

test('"latest" asks latest.json first and reads that run', async () => {
    const { fetch, state } = replayFetch();
    const series = await new OmColumnSource({ fetch }).readSeries({ model: 'hrrr', ...NORMAN, run: 'latest', validTimes: [VALID_21Z] }, { signal: new AbortController().signal });
    assert.match(state.log[0], /latest\.json$/);
    assert.equal(series.initMs, INIT);
    assert.equal(series.columns.length, 1);
});

test('no valid times means the first listed step only, never the whole run', async () => {
    // The recording holds 21Z and 22Z; the first listed step (19Z) is not in it, so asking for it must request exactly that file.
    const { fetch, state } = replayFetch();
    await assert.rejects(new OmColumnSource({ fetch }).readSeries({ model: 'hrrr', ...NORMAN, run: INIT, validTimes: null }, { signal: new AbortController().signal }), ColumnError);
    const files = new Set(state.log.map((l) => l.split(' ')[0]).filter((f) => f.endsWith('.om') && f !== 'HSURF.om'));
    assert.deepEqual([...files], ['2026-10-29T1900.om']);
});

test('a valid time the run does not list is unavailable and costs no field read', async () => {
    const { fetch, state } = replayFetch();
    await assert.rejects(
        read(new OmColumnSource({ fetch }), { validTimes: [VALID_21Z + 30 * 60_000] }),
        (e) => e instanceof ColumnError && e.kind === 'unavailable' && /does not list 2026-10-29 21:30Z/.test(e.message),
    );
    assert.ok(state.log.every((l) => l.endsWith('meta.json')), state.log.join('\n'));
    await assert.rejects(read(new OmColumnSource({ fetch }), { validTimes: [VALID_21Z + 30 * 86_400_000] }), (e) => e.kind === 'unavailable');
});

test('a step whose file is not there is unavailable, not a profile of NaNs', async () => {
    // Listed in meta.json, but the file answers 404 (Open-Meteo lists a step before every object is visible).
    const { fetch } = replayFetch({ responses: Object.fromEntries(Object.entries(HRRR.responses).filter(([key]) => !key.includes('2026-10-29T2100.om'))) });
    await assert.rejects(read(new OmColumnSource({ fetch })), (e) => e instanceof ColumnError && e.kind === 'unavailable' && /could not be read/.test(e.message));
});

test('a copy without the surface inputs is unsupported and says which', async () => {
    const strip = (names) => async (url, res) => {
        if (!url.endsWith('/meta.json')) return res;
        const meta = await res.json();
        return new Response(JSON.stringify({ ...meta, variables: meta.variables.filter((v) => !names.includes(v)) }), { status: 200 });
    };
    const noRh = replayFetch({ edit: strip(['relative_humidity_2m']) });
    await assert.rejects(read(new OmColumnSource({ fetch: noRh.fetch })), (e) => e instanceof ColumnError && e.kind === 'unsupported' && /no relative_humidity_2m/.test(e.message));
    const noWinds = replayFetch({ edit: strip(Array.from({ length: 40 }, (_, k) => `wind_u_component_${1000 - 25 * k}hPa`)) });
    await assert.rejects(read(new OmColumnSource({ fetch: noWinds.fetch })), (e) => e.kind === 'unsupported' && /0 usable pressure levels.*wind_u_component/.test(e.message));
});

test('a level the copy lacks is left out and named', async () => {
    const edit = async (url, res) => {
        if (!url.endsWith('/meta.json')) return res;
        const meta = await res.json();
        return new Response(JSON.stringify({ ...meta, variables: meta.variables.filter((v) => v !== 'relative_humidity_500hPa') }), { status: 200 });
    };
    const { fetch } = replayFetch({ edit });
    const series = await read(new OmColumnSource({ fetch }));
    assert.equal(series.columns[0].p.length, 36, 'one fewer than the 37 of an unedited copy');
    assert.ok(!Array.from(series.columns[0].p).includes(500));
    assert.match(series.notes.join('\n'), /lacks fields at 500 hPa/);
});

test('cancelling mid-read rejects with the abort and leaves nothing half-read', async () => {
    const { fetch } = replayFetch();
    const controller = new AbortController();
    const source = new OmColumnSource({ fetch });
    const pending = source.readSeries({ model: 'hrrr', ...NORMAN, run: INIT, validTimes: [VALID_21Z] }, {
        signal: controller.signal, progress: (p) => { if (p.phase === 'fetch') controller.abort(); },
    });
    await assert.rejects(pending, (e) => !(e instanceof ColumnError));
    // The same source still works afterwards.
    assert.equal((await read(source)).columns.length, 1);
});

test('fetch progress is reported as variables are read', async () => {
    const { fetch } = replayFetch();
    const seen = [];
    await new OmColumnSource({ fetch }).readSeries({ model: 'hrrr', ...NORMAN, run: INIT, validTimes: [VALID_21Z] }, {
        signal: new AbortController().signal, progress: (p) => seen.push(p),
    });
    const fetching = seen.filter((p) => p.phase === 'fetch');
    assert.equal(fetching.length, 37 * 5 + 4, 'one update per variable read');
    assert.equal(fetching.at(-1).done, fetching.at(-1).total);
    assert.equal(fetching[0].total, 37 * 5 + 4);
});

test('a global lat/lon model reads through its own grid: south to north cells, no wind rotation, low levels under the ground dropped', async () => {
    const { fetch } = replayFetch({ responses: IFS.responses, latest: latestJson('2026-10-29T12:00:00Z') });
    const source = new OmColumnSource({ fetch });
    const request = (point) => source.readSeries({ model: 'ecmwf-ifs', ...point, run: IFS.initMs, validTimes: IFS.validTimes }, { signal: new AbortController().signal });
    const denver = await request(DENVER);
    assert.deepEqual([denver.cell.i, denver.cell.j], [300, 519]);
    assert.equal(denver.model, 'ecmwf-ifs');
    const d = denver.columns[0];
    assert.equal(d.z[0], 1579, 'Open-Meteo terrain of the 0.25 degree cell');
    assert.ok(d.p[0] > 840 && d.p[0] < 850, `${d.p[0]}`);
    assert.deepEqual(Array.from(d.p).slice(1), [700, 600, 500, 400, 300, 250, 200, 150, 100].filter((p) => p < d.p[0]), '1000, 925 and 850 hPa are under Denver');
    const york = (await request(NEW_YORK)).columns[0];
    assert.equal(york.p.length, 13, 'the surface plus all twelve levels');
    assert.ok(york.p[0] > 1018 && york.p[0] < 1028, `${york.p[0]}`);
    assert.ok(analyzeSounding(york).thermo.pw > 5);
});
