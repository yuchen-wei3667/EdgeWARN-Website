import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelCancelled, ModelFetcher } from '@edgewarn/web-utils/models';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'models');
const TMP = new Uint8Array(readFileSync(path.join(FIX, 't12z-f00-tmp2m.grib2')));

/** A cache double that records puts and serves nothing. */
function fakeCache() {
    const puts = [];
    return { puts, configure() {}, get: async () => null, put: async (key, bytes) => { puts.push({ key, bytes: bytes.byteLength }); } };
}

/** Waits until `fn` is true, failing after `ms` so a broken pipe cannot hang the suite. */
function until(fn, ms = 2000) {
    const t0 = Date.now();
    return new Promise((resolve, reject) => {
        const poll = () => {
            if (fn()) return resolve();
            if (Date.now() - t0 > ms) return reject(new Error('condition not met in time'));
            setTimeout(poll, 2);
        };
        poll();
    });
}

test('cancelling a running job aborts its fetch signal and nothing reaches the cache', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const signals = [];
    const fetch = async (u, init = {}) => {
        if (String(u).endsWith('.idx')) return new Response('1:0:d=2026101212:TMP:2 m above ground:anl:\n');
        signals.push(init.signal ?? null);
        await gate; // the download is in flight; this double ignores the signal, as a busy connection effectively does
        return new Response(TMP, { status: 206 });
    };
    const cache = fakeCache();
    const posted = [];
    const runner = new ModelJobRunner({ post: (m) => posted.push(m), cache, fetch });
    const job = runner.handle({ type: 'decode', jobId: 1, model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: Date.UTC(2026, 9, 12, 12), minutes: 0, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    await until(() => signals.length > 0);
    await runner.handle({ type: 'cancel', jobId: 1 });
    assert.equal(signals[0].aborted, true, 'the cancel aborts the fetch signal');
    release();
    await job;
    assert.deepEqual(posted, [], 'a cancelled job posts nothing');
    // The inventory was read in full before the cancel, so it is kept; the aborted message read is not.
    assert.deepEqual(cache.puts.filter((p) => !p.key.endsWith('.idx@text')), [], 'an aborted read is never written to the cache');
});

test('a shared read continues for its other consumer when one consumer aborts', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const signals = [];
    const fetch = async (_u, init = {}) => { signals.push(init.signal ?? null); await gate; return new Response(new Uint8Array(8), { status: 206 }); };
    const cache = fakeCache();
    const fetcher = new ModelFetcher({ cache, fetch, concurrency: 4 });
    const a = new AbortController(), b = new AbortController();
    const checkOf = (c) => () => { if (c.signal.aborted) throw new ModelCancelled(); };
    const ranges = [{ url: 'https://source.test/frame', start: 0, end: 7 }];
    const pa = fetcher.readRanges(ranges, checkOf(a), undefined, a.signal);
    const pb = fetcher.readRanges(ranges, checkOf(b), undefined, b.signal);
    await until(() => signals.length > 0);
    a.abort();
    assert.equal(signals[0].aborted, false, "one consumer's abort does not end a read another consumer still wants");
    release();
    const result = await pb;
    assert.equal(result.bytes.length, 1);
    assert.equal(result.bytes[0].length, 8, 'the surviving consumer receives the bytes');
    await assert.rejects(pa, ModelCancelled);
    assert.deepEqual(cache.puts.map((p) => p.bytes), [8], 'the surviving read is still cached');
});

test('aborting every consumer aborts the shared fetch and the read rejects as cancelled', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const signals = [];
    const fetch = async (_u, init = {}) => {
        signals.push(init.signal ?? null);
        const aborted = new Promise((_, reject) => init.signal?.addEventListener('abort',
            () => reject(new DOMException('The operation was aborted.', 'AbortError')), { once: true }));
        await Promise.race([gate, aborted]);
        return new Response(new Uint8Array(8), { status: 206 });
    };
    const cache = fakeCache();
    const fetcher = new ModelFetcher({ cache, fetch, concurrency: 4 });
    const a = new AbortController(), b = new AbortController();
    const checkOf = (c) => () => { if (c.signal.aborted) throw new ModelCancelled(); };
    const ranges = [{ url: 'https://source.test/frame', start: 0, end: 7 }];
    const pa = fetcher.readRanges(ranges, checkOf(a), undefined, a.signal);
    const pb = fetcher.readRanges(ranges, checkOf(b), undefined, b.signal);
    await until(() => signals.length > 0);
    a.abort();
    b.abort();
    assert.equal(signals[0].aborted, true, 'the shared fetch signal aborts');
    await assert.rejects(pa, ModelCancelled);
    await assert.rejects(pb, ModelCancelled);
    assert.deepEqual(cache.puts, [], 'an aborted read is never written to the cache');
    release();
});

test('a job cancelled before its first fetch still posts nothing and aborts cleanly', async () => {
    const signals = [];
    const fetch = async (u, init = {}) => {
        if (String(u).endsWith('.idx')) return new Response('1:0:d=2026101212:TMP:2 m above ground:anl:\n');
        signals.push(init.signal ?? null);
        return new Response(TMP, { status: 206 });
    };
    const cache = fakeCache();
    const posted = [];
    const runner = new ModelJobRunner({ post: (m) => posted.push(m), cache, fetch });
    const job = runner.handle({ type: 'decode', jobId: 2, model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: Date.UTC(2026, 9, 12, 12), minutes: 0, level: 2, tiles: [{ tx: 0, ty: 0 }] });
    await runner.handle({ type: 'cancel', jobId: 2 });
    await job;
    assert.deepEqual(posted, []);
    assert.deepEqual(cache.puts, []);
    assert.equal(signals.filter((s) => s?.aborted === false).length, 0, 'no range request ran to completion after the cancel');
});

test('a read requested after every earlier consumer aborted starts a fresh fetch instead of joining the dead one', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const fetch = async (_u, init = {}) => {
        if (init.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
        return new Response(new Uint8Array(4), { status: 206 });
    };
    const fetcher = new ModelFetcher({ cache: fakeCache(), fetch, concurrency: 1 });
    const busy = fetcher.slot(() => gate); // holds the only fetch place so both reads wait for it
    const ranges = [{ url: 'https://source.test/frame', start: 0, end: 3 }];
    const a = new AbortController(), b = new AbortController();
    const checkOf = (c) => () => { if (c.signal.aborted) throw new ModelCancelled(); };
    const pa = fetcher.readRanges(ranges, checkOf(a), undefined, a.signal);
    pa.catch(() => {});
    await new Promise((r) => setTimeout(r, 5));
    a.abort();
    await new Promise((r) => setTimeout(r, 5));
    const pb = fetcher.readRanges(ranges, checkOf(b), undefined, b.signal);
    release();
    await busy;
    const result = await pb;
    assert.equal(result.bytes[0].length, 4, 'the live consumer gets bytes');
    assert.equal(b.signal.aborted, false);
    await assert.rejects(pa, ModelCancelled);
});
