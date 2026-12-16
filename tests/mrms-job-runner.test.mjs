import test from 'node:test';
import assert from 'node:assert/strict';
import { MrmsJobRunner, isRetryable } from '../src/utils/mrms/jobRunner.ts';
import { MrmsHttpError } from '@edgewarn/web-utils/mrms';
import { buildPngGrib, chunkedStream, seededValues } from './fixtures/mrms/grib2-builder.mjs';
import { until } from './fixtures/mrms/fake-caches.mjs';

const R = -1000;
const NI = 300, NJ = 1600;
const values = seededValues(NI * NJ, 16, 5); // noise keeps the PNG ~ raw size, so byte gating tracks rows
const FILE = buildPngGrib({ values, ni: NI, nj: NJ, R });

function harness(open) {
    const posted = [];
    const runner = new MrmsJobRunner({ post: (m, t) => posted.push({ m, t }), open, now: () => 0 });
    const of = (type) => posted.filter((p) => p.m.type === type).map((p) => p.m);
    return { runner, posted, of };
}
const req = (over = {}) => ({ type: 'decode', jobId: 1, url: 'u', product: 'P', timestamp: 't', tiles: [{ level: 0, tx: 0, ty: 0 }], pool: 'max', sentinels: [-999, -99, -3], ...over });
const openFile = (buf = FILE, extra = {}) => async (_url, { signal }) => {
    const { stream, state } = chunkedStream(buf, 4096);
    signal.addEventListener('abort', () => stream.cancel().catch(() => {}));
    return { body: stream, fromCache: false, ...extra, state };
};

test('decodes a job, transfers each tile buffer and stops reading after the last wanted row', async () => {
    const { runner, posted, of } = harness(openFile());
    await runner.handle(req());
    const tiles = of('tile');
    assert.equal(tiles.length, 1);
    const t = tiles[0];
    assert.deepEqual(t.key, { level: 0, tx: 0, ty: 0 });
    assert.equal(t.width, 514);
    assert.equal(t.grid.ni, NI);
    assert.equal(t.grid.nj, NJ);
    assert.equal(t.grid.R, R);
    assert.ok(posted.find((p) => p.m.type === 'tile').t[0] === t.data, 'buffer is in the transfer list');
    const [done] = of('done');
    assert.equal(done.rowsRead, 513); // rows 0..512 cover the tile and its bottom halo row
    assert.equal(done.fromCache, false);
    assert.ok(done.bytesRead < FILE.length / 2);
    assert.equal(runner.activeJobs, 0);
});

test('reports fromCache and bytes from the source', async () => {
    const { runner, of } = harness(openFile(FILE, { fromCache: true }));
    await runner.handle(req());
    assert.equal(of('done')[0].fromCache, true);
});

test('cancel aborts the pass without a reply', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const open = async (_u, { signal }) => {
        let pos = 0;
        const body = new ReadableStream({
            async pull(c) {
                if (pos > 20000) await gate;
                if (signal.aborted) { c.error(new DOMException('Aborted', 'AbortError')); return; }
                c.enqueue(FILE.subarray(pos, pos + 4096)); pos += 4096;
            },
        }, { highWaterMark: 0 });
        signal.addEventListener('abort', () => release());
        return { body, fromCache: false };
    };
    const { runner, posted } = harness(open);
    const run = runner.handle(req({ tiles: [{ level: 0, tx: 0, ty: 1 }] }));
    await until(() => runner.activeJobs === 1);
    runner.handle({ type: 'cancel', jobId: 1 });
    await run;
    assert.equal(runner.activeJobs, 0);
    assert.equal(posted.filter((p) => p.m.type === 'done' || p.m.type === 'error').length, 0);
});

test('extend: tiles whose rows have not passed join the running pass; the rest are rejected', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let delivered = 0;
    const open = async () => {
        let pos = 0;
        const body = new ReadableStream({
            async pull(c) {
                if (pos >= 400_000 && delivered === 0) { delivered = 1; await gate; }
                if (pos >= FILE.length) { c.close(); return; }
                c.enqueue(new Uint8Array(FILE.subarray(pos, pos + 4096))); pos += 4096;
            },
        }, { highWaterMark: 0 });
        return { body, fromCache: false };
    };
    const { runner, of } = harness(open);
    const run = runner.handle(req({ tiles: [{ level: 0, tx: 0, ty: 0 }, { level: 0, tx: 0, ty: 3 }] }));
    await until(() => of('tile').length === 1); // tile ty=0 completes, the pass then stalls at the gate
    runner.handle({ type: 'extend', jobId: 1, seq: 7, tiles: [{ level: 0, tx: 0, ty: 1 }, { level: 0, tx: 0, ty: 2 }] });
    const [reply] = of('extended');
    assert.equal(reply.seq, 7);
    assert.deepEqual(reply.rejected, [{ level: 0, tx: 0, ty: 1 }], 'rows 511.. have already passed');
    assert.deepEqual(reply.accepted, [{ level: 0, tx: 0, ty: 2 }]);
    release();
    await run;
    assert.deepEqual(of('tile').map((t) => t.key.ty).sort(), [0, 2, 3]);
    assert.equal(of('done').length, 1);
});

test('extend after the job finished rejects everything', async () => {
    const { runner, of } = harness(openFile());
    await runner.handle(req());
    runner.handle({ type: 'extend', jobId: 1, seq: 1, tiles: [{ level: 0, tx: 0, ty: 1 }] });
    assert.deepEqual(of('extended')[0], { type: 'extended', jobId: 1, seq: 1, accepted: [], rejected: [{ level: 0, tx: 0, ty: 1 }] });
});

test('classifies failures: 404 and corrupt data are final, 5xx and network errors are retryable', async () => {
    const cases = [
        [async () => { throw new MrmsHttpError(404, 'u'); }, false],
        [async () => { throw new MrmsHttpError(503, 'u'); }, true],
        [async () => { throw new MrmsHttpError(429, 'u'); }, true],
        [async () => { throw new TypeError('Failed to fetch'); }, true],
        [async () => ({ body: chunkedStream(Buffer.from('definitely not grib data here')).stream, fromCache: false }), false],
        [async () => ({ body: chunkedStream(FILE.subarray(0, 5000)).stream, fromCache: false }), false],
    ];
    for (const [open, retryable] of cases) {
        const { runner, of } = harness(open);
        await runner.handle(req());
        const [error] = of('error');
        assert.ok(error, 'an error message is posted');
        assert.equal(error.retryable, retryable, error.message);
        assert.equal(runner.activeJobs, 0);
    }
    assert.equal(isRetryable(new Error('x')), false);
});

test('config messages reach the cache', () => {
    let seen = null;
    const runner = new MrmsJobRunner({ post() {}, open: openFile(), configure: (b, a) => { seen = [b, a]; } });
    runner.handle({ type: 'config', gzCacheBytes: 5, gzCacheMaxAgeMs: 6 });
    assert.deepEqual(seen, [5, 6]);
});
