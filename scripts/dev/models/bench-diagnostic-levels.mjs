/**
 * Time one diagnostic frame across every level of detail through the real job runner (in Node). A first
 * pass warms the message cache so the timed passes measure decode + combine + tiling, not the network;
 * each timed pass uses a fresh runner, like a fresh worker would. Usage:
 *   node --import ./tests/setup.mjs scripts/dev/models/bench-diagnostic-levels.mjs [modelId] [fieldId] [passes]
 */
import { performance } from 'node:perf_hooks';
import { ModelJobRunner } from '../../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../../src/utils/models/messageCache.ts';
import { chooseModelStep, findNewestRun, rangeProbe } from '@edgewarn/web-utils/models';
import { getDataset } from '@edgewarn/web-utils/models';
import { getModelField } from '@edgewarn/web-utils/models';
import { levelLayout } from '@edgewarn/web-utils/models';

const [modelId = 'hrrr', fieldId = 'HRRR_FGEN_700MB', passesArg = '5'] = process.argv.slice(2);
const passes = Number(passesArg);
const dataset = getDataset(modelId);
const product = getModelField(fieldId)?.product ?? dataset.ensembles[0];
const run = await findNewestRun(Date.now(), rangeProbe, undefined, dataset);
if (!run) throw new Error(`No ${dataset.label} run found`);
const src = chooseModelStep(Date.now(), { nowMs: Date.now(), newest: run, selected: run, forecastOnly: false }, dataset);
const minutes = src ? src.minutes : dataset.minStep * 60;
const { grid, factors } = dataset;
// Coarsest first, as the map asks for them.
const levels = [...factors.keys()].reverse();
const cache = new ModelMessageCache({ memoryBytes: 512e6, maxBytes: 0, maxAgeMs: 0, storage: null });

async function pass() {
    const out = [];
    const runner = new ModelJobRunner({ post: (m) => out.push(m), cache });
    const ms = {};
    const cpu0 = process.cpuUsage();
    let jobId = 0;
    const start = performance.now();
    for (const level of levels) {
        const layout = levelLayout(level, grid.nx, grid.ny, factors);
        const tiles = [];
        for (let ty = 0; ty < layout.tilesY && tiles.length < 4; ty++) for (let tx = 0; tx < layout.tilesX && tiles.length < 4; tx++) tiles.push({ tx, ty });
        const t0 = performance.now();
        await runner.handle({ type: 'decode', jobId: ++jobId, model: modelId, product, fieldId, initMs: run.initMs, minutes, level, tiles });
        ms[`L${level}`] = performance.now() - t0;
    }
    const err = out.find((m) => m.type === 'error');
    if (err) throw new Error(err.message);
    ms.total = performance.now() - start;
    const used = process.cpuUsage(cpu0);
    ms.cpu = (used.user + used.system) / 1000;
    return { ms, runner };
}

await pass(); // warm the message cache
globalThis.gc?.();
const base = process.memoryUsage();
const results = [];
let held;
for (let i = 0; i < passes; i++) {
    const got = await pass();
    results.push(got.ms);
    held = got.runner;
}
// Whatever a finished runner still holds (the cached full-resolution grids) shows as retained buffers.
globalThis.gc?.();
const after = process.memoryUsage();
const median = (key) => results.map((r) => r[key]).sort((a, b) => a - b)[Math.floor(results.length / 2)];
console.log(`${dataset.label} ${fieldId} run ${new Date(run.initMs).toISOString().slice(0, 13)}Z +${minutes / 60}h, ${passes} passes, median ms`);
console.log(Object.keys(results[0]).map((k) => `${k} ${median(k).toFixed(0)}`).join('  '));
const mb = (n) => (n / 1e6).toFixed(1);
console.log(`retained by finished runner: +${mb(after.arrayBuffers - base.arrayBuffers)} MB buffers, +${mb(after.heapUsed - base.heapUsed)} MB heap; peak RSS ${mb(process.resourceUsage().maxRSS * 1024)} MB`);
void held;
