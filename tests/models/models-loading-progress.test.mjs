import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelTilePipeline } from '../../src/components/Map/layers/models/ModelTilePipeline.ts';
import { getDataset } from '@edgewarn/web-utils/models';
import { MODEL_CONFIGS } from '@edgewarn/web-utils/models';
import { fieldsForModel, getModelField, inputsFor, resolveLevel, resolveVariable } from '@edgewarn/web-utils/models';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { modelLoadingStatus } from '../../src/components/Map/layers/models/modelLoadingStatus.ts';
import { buildLambertGrib, buildLatLonGrib, buildMercatorGrib, buildPolarStereoGrib } from '../fixtures/models/lcc-grib-builder.mjs';

const GRID_BUILDERS = { lambert: buildLambertGrib, latlon: buildLatLonGrib, polarStereo: buildPolarStereoGrib, mercator: buildMercatorGrib };

const frame = { model: 'gfs', product: 'mean', fieldId: 'HRRR_IVT', initMs: Date.UTC(2026, 9, 12, 12), minutes: 720 };

function harness(jobsPerWorker = 2) {
    const worker = { sent: [], onmessage: null, onerror: null,
        postMessage(m) { this.sent.push(m); }, terminate() {} };
    const pipeline = new ModelTilePipeline({ createWorker: () => worker, workerCount: 1, jobsPerWorker,
        gpuTileBytes: 1e6, schedule() {},
        config: { idxEntries: 4, memoryCacheBytes: 1e6, messageCacheBytes: 0, messageCacheMaxAgeMs: 0, fetchConcurrency: 2 },
    });
    const messages = [];
    pipeline.onLoading((id, message) => messages.push({ id, message }));
    const request = (levels, ref = frame) => {
        const sub = pipeline.request({ frame: ref, tiles: levels.map(level => ({ level, tx: 0, ty: 0 })), priority: 0 });
        pipeline.flush();
        return sub;
    };
    const jobs = () => worker.sent.filter(m => m.type === 'decode');
    const loading = (job, message) => worker.onmessage({ data: { type: 'loading', jobId: job.jobId, message } });
    const finish = job => {
        worker.onmessage({ data: { type: 'tile', jobId: job.jobId, key: { level: job.level, tx: 0, ty: 0 },
            grid: getDataset(job.model).grid, width: 1, height: 1, channels: 1, data: new ArrayBuffer(2) } });
        worker.onmessage({ data: { type: 'done', jobId: job.jobId, bytesFetched: 0, messages: 25, ms: 1 } });
    };
    return { pipeline, messages, request, jobs, loading, finish };
}

test('overlapping resolutions show both detailed counters without overwriting one another', () => {
    const h = harness();
    h.request([0, 2]);
    const [fine, coarse] = h.jobs();
    h.loading(fine, 'Loading forecast inputs: 24 of 25');
    assert.equal(h.messages.at(-1).message, 'Overview: Waiting to load · Full detail: Loading forecast inputs: 24 of 25');
    h.loading(coarse, 'Decoding forecast inputs: 1 of 25');
    assert.equal(h.messages.at(-1).message, 'Overview: Decoding forecast inputs: 1 of 25 · Full detail: Loading forecast inputs: 24 of 25');
    h.loading(fine, 'Preparing map tiles');
    h.finish(fine);
    h.loading(coarse, 'Loading forecast inputs: 3 of 25');
    assert.equal(h.messages.at(-1).message, 'Overview: Loading forecast inputs: 3 of 25 · Full detail: Ready for rendering');
    h.finish(coarse);

    // A later, independent refinement gets its own detailed progress again.
    h.request([1]);
    h.loading(h.jobs().at(-1), 'Loading forecast inputs: 2 of 25');
    assert.equal(h.messages.at(-1).message, 'Loading forecast inputs: 2 of 25');
    h.pipeline.dispose();
});

test('queued resolution work is included even when only one job may run at once', () => {
    const h = harness(1);
    h.request([0, 2]);
    assert.equal(h.jobs().length, 1);
    h.loading(h.jobs()[0], 'Decoding forecast inputs: 25 of 25');
    h.finish(h.jobs()[0]);
    assert.equal(h.jobs().length, 2);
    h.loading(h.jobs()[1], 'Loading forecast inputs: 0 of 25');
    assert.equal(h.messages[0].message, 'Overview: Waiting to load · Full detail: Decoding forecast inputs: 25 of 25');
    assert.equal(h.messages.at(-1).message, 'Overview: Loading forecast inputs: 0 of 25 · Full detail: Ready for rendering');
    h.pipeline.dispose();
});

test('unrelated frames retain their own detailed progress', () => {
    const h = harness();
    h.request([2]);
    h.request([2], { ...frame, minutes: 1440 });
    for (const job of h.jobs()) h.loading(job, 'Loading forecast inputs: 8 of 25');
    assert.equal(new Set(h.messages.map(m => m.id)).size, 2);
    assert.ok(h.messages.every(m => m.message === 'Loading forecast inputs: 8 of 25'));
    h.pipeline.dispose();
});

test('cancelling a frame clears its combined status and ignores late worker updates', () => {
    const h = harness();
    const sub = h.request([0, 2]);
    const old = h.jobs()[0];
    h.loading(old, 'Loading forecast inputs: 5 of 25');
    sub.cancel();
    const afterCancel = h.messages.length;
    h.loading(old, 'Decoding forecast inputs');
    assert.equal(h.messages.length, afterCancel);
    h.request([0]);
    h.loading(h.jobs().at(-1), 'Loading forecast inputs: 1 of 25');
    assert.equal(h.messages.at(-1).message, 'Loading forecast inputs: 1 of 25');
    h.pipeline.dispose();
});

async function runField(config, fieldId) {
    const dataset = getDataset(config.id);
    const saved = { grid: dataset.grid, factors: dataset.factors };
    dataset.grid = { ...saved.grid, nx: 4, ny: 3,
        ...(saved.grid.projection === 'lambert' ? { lov: 256 } : {}) };
    dataset.factors = [1, 2, 4];
    try {
        const product = dataset.ensemble ? 'member' : 'mean';
        const member = dataset.ensemble ? 1 : undefined;
        const def = getModelField(fieldId);
        const selectors = inputsFor(def, config.id);
        const build = GRID_BUILDERS[dataset.grid.projection];
        const message = build(new Array(12).fill(300), 4, 3, { grid: dataset.grid, scanMode: dataset.grid.scanMode,
            shape: 1, radius: dataset.grid.radiusM });
        const bytes = Buffer.concat(selectors.map(() => message));
        const inventory = selectors.map((selector, i) => {
            const variable = resolveVariable(dataset, selector.variable, selector.exact, selector.level);
            const level = resolveLevel(dataset, selector.level, selector.exact, selector.variable);
            const extra = selector.extra ?? dataset.qualifiers[product] ?? dataset.defaultExtra;
            if (dataset.source.dialect === 'ecmwf') {
                const pressure = /^(\d+) mb$/.exec(level);
                return JSON.stringify({ param: variable, levtype: pressure ? 'pl' : 'sfc', levelist: pressure?.[1],
                    step: 6, type: member ? 'pf' : 'fc', number: member, _offset: i * message.length, _length: message.length });
            }
            return `${i + 1}:${i * message.length}:d=2026101212:${variable}:${level}:6 hour fcst:${extra === 'any' || extra === 'none' ? '' : `${extra}:`}`;
        }).join('\n');
        const messages = [];
        const runner = new ModelJobRunner({ post: message => messages.push(message),
            cache: new ModelMessageCache({ memoryBytes: 1e6, maxBytes: 0, maxAgeMs: 900_000, storage: null }),
            fetch: async (url, init) => {
                if (/\.(idx|index)$/.test(url)) return new Response(inventory);
                const [, start, end] = /^bytes=(\d+)-(\d*)$/.exec(init.headers.Range);
                return new Response(bytes.slice(Number(start), end ? Number(end) + 1 : undefined), { status: 206 });
            },
        });
        await runner.handle({ type: 'decode', jobId: 1, model: config.id, product, member, fieldId: def.id,
            initMs: Date.UTC(2026, 9, 12, 12), minutes: 360, level: 0, tiles: [{ tx: 0, ty: 0 }] });
        assert.equal(messages.at(-1).type, 'done', JSON.stringify(messages.at(-1)));
        return messages.filter(m => m.type === 'loading').map(m => m.message);
    } finally { Object.assign(dataset, saved); }
}

// This harness generates GRIB bytes; OM worker loading is covered by models-gem.test.mjs, NetCDF by models-ukmo.test.mjs.
for (const config of MODEL_CONFIGS.filter(config => config.source?.kind !== 'om' && config.source?.kind !== 'netcdf')) {
    test(`${config.id}: ordinary fields keep the basic loading status`, async () => {
        // A model's default field is one it offers: the wave models and CFS have no 2 m temperature.
        assert.deepEqual(await runField(config, config.defaultField.id), []);
        const wind = fieldsForModel(config.id, getDataset(config.id).ensemble ? 'member' : 'mean').find(def => def.kind === 'vector');
        if (wind) assert.deepEqual(await runField(config, wind.id), []);
    });
    if (getModelField('HRRR_LAPSE_700_500').models.includes(config.id)) {
        test(`${config.id}: derived indices report download, decode, calculation and tile preparation`, async () => {
            const stages = await runField(config, 'HRRR_LAPSE_700_500');
            assert.ok(stages.includes('Loading forecast inputs: 0 of 4'));
            assert.ok(stages.includes('Decoding forecast inputs: 4 of 4'));
            assert.ok(stages.includes('Calculating 700-500 mb Lapse Rate (derived)'));
            assert.ok(stages.includes('Preparing map tiles'));
            const status = modelLoadingStatus({ phase: 'loading', message: 'Loading forecast', done: 0, total: 1 }, stages[1]);
            assert.equal(status.message, stages[1]);
        });
    }
}

test('shared loading status preserves rendering progress and terminal states', () => {
    const uploading = { phase: 'loading', done: 2, total: 9, message: null };
    assert.equal(modelLoadingStatus(uploading, 'Loading forecast inputs: 1 of 25').message, 'Preparing map: 2 of 9 tiles');
    for (const phase of ['ready', 'error', 'missing', 'idle']) {
        const status = { phase, done: 0, total: 0, message: phase === 'error' ? 'Network failed' : null };
        assert.equal(modelLoadingStatus(status, 'Decoding forecast inputs'), status);
    }
});

test('a frame keeps its source reads in one worker without blocking unrelated frames', () => {
    const workers = [];
    const pipeline = new ModelTilePipeline({ workerCount: 2, jobsPerWorker: 2, gpuTileBytes: 1e6, schedule() {},
        config: { idxEntries: 4, memoryCacheBytes: 1e6, messageCacheBytes: 0, messageCacheMaxAgeMs: 0, fetchConcurrency: 2 },
        createWorker: () => {
            const worker = { sent: [], onmessage: null, onerror: null, postMessage(m) { this.sent.push(m); }, terminate() {} };
            workers.push(worker);
            return worker;
        },
    });
    const request = (minutes, level = 0) => {
        const sub = pipeline.request({ frame: { ...frame, minutes }, tiles: [{ level, tx: 0, ty: 0 }], priority: 0 });
        pipeline.flush();
        return sub;
    };
    request(720);
    request(1440); // a frame with no worker takes the emptiest one, so this spawns the second
    const blocker = request(2160); // shares the first worker with 720
    assert.equal(workers.length, 2);
    request(720, 2);
    assert.equal(pipeline.queueDepth, 1, 'second resolution waits for its frame worker');
    request(2880);
    assert.ok(workers[1].sent.some(m => m.type === 'decode' && m.minutes === 2880), 'unrelated work uses the other worker');
    blocker.cancel();
    assert.equal(workers[0].sent.filter(m => m.type === 'decode' && m.minutes === 720).length, 2);
    assert.ok(!workers[1].sent.some(m => m.type === 'decode' && m.minutes === 720));
    pipeline.dispose();
});
