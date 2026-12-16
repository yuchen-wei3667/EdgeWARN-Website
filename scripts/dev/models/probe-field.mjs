/**
 * Fetch one model field through the worker's job runner (in Node) for a sample viewport and report
 * what was downloaded and which tiles came back. Exercises the real component fetch: the `.idx` picks
 * the byte range, and only those messages come down. Usage:
 *   node --import ./tests/setup.mjs scripts/dev/models/probe-field.mjs [modelId] [fieldId] [west,south,east,north] [zoom]
 *   node --import ./tests/setup.mjs scripts/dev/models/probe-field.mjs --list    (the registered model ids)
 */
import { ModelJobRunner } from '../../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../../src/utils/models/messageCache.ts';
import { chooseModelStep, findNewestRun, rangeProbe } from '@edgewarn/web-utils/models';
import { projectionFor } from '@edgewarn/web-utils/models';
import { fromHalf } from '@edgewarn/web-utils/grib2';
import { getDataset, isModelId, MODEL_IDS } from '@edgewarn/web-utils/models';
import { getModelField } from '@edgewarn/web-utils/models';
import { chooseModelLevel, visibleModelTiles } from '../../../src/components/Map/layers/models/modelGeometry.ts';
import { levelLayout } from '@edgewarn/web-utils/models';

const args = process.argv.slice(2);
if (args.includes('--list')) {
    console.log(`registered models: ${MODEL_IDS.join(', ')}`);
    process.exit(0);
}
const [modelArg = 'hrrr'] = args;
const model = isModelId(modelArg) ? modelArg : 'hrrr';
const dataset = getDataset(model);
const [fieldId = 'HRRR_REFC', bbox = '-100,33,-94,38', zoomArg = '6'] = isModelId(modelArg) ? args.slice(1) : args;
// A probability field belongs to the `prob` product; everything else to the dataset's first.
const product = getModelField(fieldId)?.product ?? dataset.ensembles[0];
const [west, south, east, north] = bbox.split(',').map(Number);
const zoom = Number(zoomArg);

const run = await findNewestRun(Date.now(), rangeProbe, undefined, dataset);
if (!run) throw new Error(`No ${dataset.label} run found`);

// Tiles are planned on the dataset's declared grid; the job runner refuses a file on another one.
const { grid, factors } = dataset;
const proj = projectionFor(grid);
const level = chooseModelLevel(zoom, (south + north) / 2, proj.cellMetres((south + north) / 2), factors);
const tiles = visibleModelTiles(proj, { west, south, east, north }, level, factors);
const layout = levelLayout(level, grid.nx, grid.ny, factors);
const out = [];
const runner = new ModelJobRunner({ post: (m) => out.push(m), cache: new ModelMessageCache({ memoryBytes: 64e6, maxBytes: 0, maxAgeMs: 0, storage: null }) });
const t0 = Date.now();
// Resolve a valid time exactly as the timeline does, so this exercises the real snapping rather than
// a hand-picked step. The sub-hourly and ensemble objects publish no analysis, so an instant field
// asked for "now" resolves to the first step any of them actually has.
const src = chooseModelStep(Date.now(), { nowMs: Date.now(), newest: run, selected: run, forecastOnly: false }, dataset);
const minutes = src ? src.minutes : dataset.minStep * 60;
await runner.handle({
    type: 'decode', jobId: 1, model, product, fieldId, initMs: run.initMs, minutes, level,
    tiles: tiles.map(({ tx, ty }) => ({ tx, ty })),
});
const got = out.filter((m) => m.type === 'tile');
const err = out.find((m) => m.type === 'error');
if (err) throw new Error(err.message);
let min = Infinity, max = -Infinity;
for (const t of got) for (const h of new Uint16Array(t.data)) { const v = fromHalf(h); if (v < min) min = v; if (v > max) max = v; }
const done = out.find((m) => m.type === 'done');
console.log(`${dataset.label}${dataset.ensembles.length > 1 ? `/${product}` : ''} run ${new Date(run.initMs).toISOString().slice(0, 13)}Z +${minutes / 60}h, field ${fieldId}, zoom ${zoom} -> level L${level}`);
console.log(`viewport ${bbox}: ${tiles.length} of ${layout.tilesX * layout.tilesY} tiles requested, ${got.length} emitted: ${got.map((t) => `${t.key.tx},${t.key.ty}`).join(' ')}`);
console.log(`downloaded ${(runner.stats.bytesFetched / 1e6).toFixed(2)} MB in ${runner.stats.requests} requests (idx + ranges), ${done?.messages ?? 0} components, ${Date.now() - t0} ms`);
console.log(`tile bytes ${(got.reduce((a, t) => a + t.data.byteLength, 0) / 1e6).toFixed(2)} MB, value range ${Number.isFinite(min) ? `${min.toFixed(2)}..${max.toFixed(2)}` : 'all no-data'}`);
