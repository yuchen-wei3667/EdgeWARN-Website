/**
 * Fidelity of the Open-Meteo sounding column against the model's own GRIB2 at the same cell, run and valid time.
 * The native values are read through the repo's own decoder, so a difference is the
 * copy's (or the surface-pressure estimate's), not a reader's. Native reads happen here only, never in the sounding path.
 *
 *   node --import ./tests/setup.mjs scripts/dev/sounding/fidelity.mjs \
 *     --model=hrrr --run=2026-10-29T19:00 --valid=2026-10-29T21:00 --lat=35.22 --lon=-97.44 [--lat=39.74 --lon=-104.99]
 *
 * Needs network. The gate: a model whose temperature differs by more than 0.3 degC or height by more than
 * 5 m at the same cell keeps its soundings disabled. Native heights are float16 (about 4 m at 5 800 m), so 5 m is near the
 * storage limit. Winds are compared as vector differences after the native grid-relative components are rotated.
 */
import { parseArgs } from 'node:util';
import { getDataset } from '@edgewarn/web-utils/models';
import { getModelField } from '@edgewarn/web-utils/models';
import { ModelFetcher } from '@edgewarn/web-utils/models';
import { ModelMessageCache } from '../../../src/utils/models/messageCache.ts';
import { loadSourceAdapter } from '@edgewarn/web-utils/models';
import { projectionFor, snapToCell } from '@edgewarn/web-utils/models';
import { fromHalf } from '@edgewarn/web-utils/grib2';
import { dewpointFromRelativeHumidity } from '@edgewarn/web-utils/met';
import { OmColumnSource, profileTarget } from '../../../src/utils/sounding/sources/omPointReader.ts';

const { values: args } = parseArgs({ options: {
    model: { type: 'string' }, run: { type: 'string' }, valid: { type: 'string' }, lat: { type: 'string', multiple: true }, lon: { type: 'string', multiple: true },
} });
if (!args.model || !args.run || !args.valid || !args.lat?.length || args.lat.length !== args.lon?.length) throw new Error('--model, --run, --valid and matching --lat/--lon are required');
const initMs = Date.parse(`${args.run}Z`);
const validMs = Date.parse(`${args.valid}Z`);
const minutes = (validMs - initMs) / 60_000;

const K_TO_C = { offset: -273.15 };
const dataset = getDataset(args.model);
const native = dataset.profiles?.native;
if (!native) throw new Error(`${args.model} has no native profile config`);
const proj = projectionFor(dataset.grid);
const adapter = await loadSourceAdapter(dataset.source);
const fetcher = new ModelFetcher({ cache: new ModelMessageCache({ memoryBytes: 256e6, maxBytes: 0, maxAgeMs: 0, storage: null }) });
const def = getModelField(dataset.defaultField.id ?? dataset.defaultField);

/** One native component at the cell, in the unit its transform leaves it in. */
const grids = new Map();
async function nativeGrid(file, variable, level, transform) {
    const key = `${file}|${variable}|${level}`;
    if (!grids.has(key)) {
        const selector = { file, variable, level, timing: 'instant', ...(transform ? { transform } : {}) };
        grids.set(key, adapter.readInputs({
            dataset, model: args.model, product: dataset.ensembles[0], def, selectors: [selector], initMs, minutes, step: dataset.fileIndexOf(minutes), level: 0, reducer: 'mean',
        }, { fetcher, check: () => {} }).then((r) => r.levels[0].data));
    }
    return grids.get(key);
}
const valueAt = async (cell, file, variable, level, transform) => fromHalf((await nativeGrid(file, variable, level, transform))[cell.j * proj.nx + cell.i]);

const stats = (list) => {
    const finite = list.filter(Number.isFinite).map(Math.abs).sort((a, b) => a - b);
    return finite.length ? { n: finite.length, median: finite[finite.length >> 1], max: finite.at(-1) } : { n: 0 };
};
const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1000) / 1000 : v]));

const source = new OmColumnSource();
const report = [];
for (let n = 0; n < args.lat.length; n++) {
    const lat = Number(args.lat[n]), lon = Number(args.lon[n]);
    const series = await source.readSeries({ model: args.model, lat, lon, run: initMs, validTimes: [validMs] }, { signal: new AbortController().signal });
    const column = series.columns[0];
    const cell = snapToCell(proj, lat, lon);
    const target = profileTarget(args.model, lat, lon);
    const angle = proj.rotation(cell.lat, cell.lon);
    // Native heights are float16: the spacing is 4 m up to 8 192 m and 8 m above it, so the 5 m gate is judged on the levels below.
    const diffs = { t: [], td: [], z: [], zLow: [], wind: [] };
    for (let k = 1; k < column.p.length; k++) {
        const level = `${column.p[k]} mb`;
        const t = await valueAt(cell, native.file, 'TMP', level, K_TO_C);
        const z = await valueAt(cell, native.file, 'HGT', level);
        const gu = await valueAt(cell, native.file, 'UGRD', level);
        const gv = await valueAt(cell, native.file, 'VGRD', level);
        let td = Number.NaN;
        if (native.moisture === 'DPT') td = await valueAt(cell, native.file, 'DPT', level, K_TO_C);
        else if (native.moisture === 'RH') td = dewpointFromRelativeHumidity(t, await valueAt(cell, native.file, 'RH', level));
        const u = gu * Math.cos(angle) + gv * Math.sin(angle);
        const v = -gu * Math.sin(angle) + gv * Math.cos(angle);
        diffs.t.push(column.t[k] - t); diffs.td.push(column.td[k] - td); diffs.z.push(column.z[k] - z);
        if (z < 8192) diffs.zLow.push(column.z[k] - z);
        diffs.wind.push(Math.hypot(column.u[k] - u, column.v[k] - v));
    }
    const surface = {};
    const sel = (variable, level) => native.surface.find((s) => s.variable === variable && s.level === level);
    const get = (variable, level, transform) => (sel(variable, level) ? valueAt(cell, sel(variable, level).file, variable, level, transform) : Promise.resolve(Number.NaN));
    const nativeP = await get('PRES', 'surface', { scale: 0.01, offset: -900 }).then((v) => v + 900);
    const gu10 = await get('UGRD', '10 m above ground'), gv10 = await get('VGRD', '10 m above ground');
    surface.pressureHpa = { om: column.p[0], native: nativeP, diff: column.p[0] - nativeP };
    surface.t2m = { om: column.t[0], native: await get('TMP', '2 m above ground', K_TO_C) };
    surface.td2m = { om: column.td[0], native: await get('DPT', '2 m above ground', K_TO_C) };
    surface.terrainM = { om: column.z[0], native: await get('HGT', 'surface') };
    surface.wind10m = { om: [column.u[0], column.v[0]], native: [gu10 * Math.cos(angle) + gv10 * Math.sin(angle), -gu10 * Math.sin(angle) + gv10 * Math.cos(angle)] };
    report.push({
        point: { lat, lon }, nativeCell: cell, omCell: series.cell, sameCell: Math.abs(cell.lat - series.cell.lat) < 1e-3 && Math.abs(cell.lon - series.cell.lon) < 1e-3,
        levels: column.p.length - 1, temperatureC: round(stats(diffs.t)), dewpointC: round(stats(diffs.td)), heightM: round(stats(diffs.z)),
        windVectorMs: round(stats(diffs.wind)), surface,
        heightBelow8192M: round(stats(diffs.zLow)),
        gate: { temperature: stats(diffs.t).max <= 0.3, height: stats(diffs.zLow).max <= 5 },
        bytesOpenMeteo: series.provenance.bytes, openMeteoSlug: target.slug,
    });
}
process.stdout.write(`${JSON.stringify({ model: args.model, run: args.run, valid: args.valid, report }, null, 2)}\n`);
