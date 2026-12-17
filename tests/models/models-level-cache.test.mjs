import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CACHE_RETENTION_MS } from '../../src/utils/helpers/expiringMap.ts';
import { ModelJobRunner } from '../../src/utils/models/jobRunner.ts';
import { ModelMessageCache } from '../../src/utils/models/messageCache.ts';
import { FakeCacheStorage } from '../fixtures/mrms/fake-caches.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'models');
const TMP = new Uint8Array(readFileSync(path.join(FIX, 't12z-f00-tmp2m.grib2')));
const IDX = '1:0:d=2026101212:TMP:2 m above ground:anl:\n';

/** Serves the 2 m temperature message and its inventory; counts every request. */
function network() {
    const calls = [];
    const fetch = async (url) => {
        calls.push(String(url));
        return String(url).endsWith('.idx') ? new Response(IDX) : new Response(TMP, { status: 206 });
    };
    return { calls, fetch };
}

function runner(storage, fetch) {
    const cache = new ModelMessageCache({ storage, memoryBytes: 64 << 20, maxBytes: 256 << 20, maxAgeMs: CACHE_RETENTION_MS });
    const posted = [];
    let jobId = 1;
    const r = new ModelJobRunner({ post: (m) => posted.push(m), cache, fetch });
    const job = async (level, tiles = [{ tx: 0, ty: 0 }]) => {
        const id = jobId++;
        await r.handle({ type: 'decode', jobId: id, model: 'hrrr', product: 'mean', fieldId: 'HRRR_TMP_2M', initMs: Date.UTC(2026, 9, 12, 12), minutes: 0, level, tiles, priority: 0 });
        const mine = posted.filter((m) => m.jobId === id);
        const error = mine.find((m) => m.type === 'error');
        if (error) throw new Error(error.message);
        return { done: mine.find((m) => m.type === 'done'), tiles: mine.filter((m) => m.type === 'tile').map((m) => new Uint16Array(m.data)) };
    };
    return { cache, job };
}

const levelKeys = (storage) => [...storage.caches.values()].flatMap((c) => [...c.entries.keys()])
    .map((url) => decodeURIComponent(url.slice('https://model-msg.invalid/'.length)))
    .filter((key) => key.startsWith('level|'));

test('a pan, readout or revisit of a frame cuts tiles from the kept level: no read, same tiles', async () => {
    const net = network();
    const { job } = runner(null, net.fetch);
    const first = await job(0, [{ tx: 0, ty: 0 }]);
    const callsAfterFirst = net.calls.length;
    const again = await job(0, [{ tx: 0, ty: 0 }, { tx: 1, ty: 0 }]);
    assert.equal(net.calls.length, callsAfterFirst, 'nothing is read again');
    assert.equal(again.done.bytesFetched, 0);
    assert.equal(again.done.messages, first.done.messages, 'the frame still names the messages it came from');
    assert.deepEqual(again.tiles[0], first.tiles[0], 'the same tile, bit for bit');
    assert.equal(again.tiles.length, 2);
});

test('a reloaded worker reads an L2 level from disk: no request, no decode, same tiles; L0 is never written to disk', async () => {
    const storage = new FakeCacheStorage();
    const before = network();
    const a = runner(storage, before.fetch);
    const l2 = await a.job(2);
    await a.job(0);
    await a.cache.flush();
    assert.deepEqual(levelKeys(storage).map((key) => key.split('|').at(-1)), ['2'], 'only the coarse level is on disk');

    const after = network();
    const b = runner(storage, after.fetch);
    const again = await b.job(2);
    assert.deepEqual(after.calls, [], 'neither the inventory nor the message is requested');
    assert.deepEqual(again.tiles[0], l2.tiles[0]);
    assert.equal(again.done.frame.provenance.reads.length, l2.done.frame.provenance.reads.length);
});

test('the disk key carries the web-utils version, so a new decoder never serves an old level', async () => {
    const storage = new FakeCacheStorage();
    const { job, cache } = runner(storage, network().fetch);
    await job(2);
    await cache.flush();
    const { version } = JSON.parse(readFileSync(new URL('../../node_modules/@edgewarn/web-utils/package.json', import.meta.url)));
    assert.ok(levelKeys(storage)[0].startsWith(`level|${version}|`));
});
