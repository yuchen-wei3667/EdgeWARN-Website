import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runNexradJob } from '../src/utils/nexrad/jobRunner.ts';
import { CacheStoragePrefixStore } from '../src/utils/nexrad/prefixCache.ts';

const synthetic = new Uint8Array(readFileSync(new URL('./fixtures/nexrad/synthetic.ar2v', import.meta.url)));
const view = new DataView(synthetic.buffer);
const bounds = [0, 24];
for (let p = 24; p < synthetic.length;) { p += 4 + Math.abs(view.getInt32(p)); bounds.push(p); }

/** Minimal Cache Storage: one named cache of Responses. */
function fakeStorage() {
    const entries = new Map();
    const cache = {
        async match(url) { const r = entries.get(url); return r ? r.clone() : undefined; },
        async put(url, response) { entries.set(url, response); },
        async delete(url) { return entries.delete(url); },
        async keys() { return [...entries.keys()].map((url) => ({ url })); },
    };
    return { entries, storage: { open: async () => cache, keys: async () => [], delete: async () => true } };
}
const store = (fake, extra = {}) => new CacheStoragePrefixStore({ maxBytes: 1e6, maxAgeMs: 6 * 3_600_000, storage: fake.storage, ...extra });

const archiveFetch = (stats) => async (url, init = {}) => {
    const range = init.headers?.Range;
    stats.requests.push(range ?? 'full');
    const start = range ? Number(/bytes=(\d+)-/.exec(range)[1]) : 0;
    if (start >= synthetic.length) return new Response('', { status: 416 });
    let pos = start;
    const body = new ReadableStream({
        pull(controller) {
            if (pos >= synthetic.length) return controller.close();
            const slice = synthetic.slice(pos, pos + 700);
            pos += slice.length;
            stats.pulled += slice.length;
            controller.enqueue(slice);
        },
    });
    return new Response(body, { status: range ? 206 : 200 });
};
const job = (moments, id = 1) => ({ jobId: id, site: 'KTLX', volumeId: 'v', source: { kind: 'archive', key: 'k/v' }, moments, elevation: { angle: 0.5 } });
async function run(moments, prefixes, stats) {
    const messages = [];
    await runNexradJob(job(moments), { fetcher: archiveFetch(stats), signal: new AbortController().signal, post: (m) => messages.push(m), prefixes });
    return messages;
}
const fieldsOf = (messages) => messages.filter((m) => m.type === 'revision').map((m) => [m.moment, m.component, m.field.rows, m.field.gates, Array.from(m.field.data.slice(0, 40)).join(',')]);

test('a second job on the same volume reads the cached prefix and fetches only the rest', async () => {
    const fake = fakeStorage();
    const prefixes = store(fake);
    const a = { requests: [], pulled: 0 };
    const first = await run(['ZDR'], prefixes, a); // S only
    assert.deepEqual(a.requests, ['full']);
    await new Promise((r) => setTimeout(r, 5)); // the cache write is off the job's critical path
    const cachedBytes = [...fake.entries.values()][0];
    assert.ok(Number(cachedBytes.headers.get('x-nexrad-bytes')) >= bounds[3]);

    const b = { requests: [], pulled: 0 };
    const second = await run(['VEL'], prefixes, b); // needs D too: one more record
    assert.equal(b.requests.length, 1);
    assert.match(b.requests[0], /^bytes=\d+-$/);
    assert.ok(b.pulled < synthetic.length - bounds[3] + 1);
    assert.equal(second.find((m) => m.type === 'revision').component, 'D');
    assert.equal(first.find((m) => m.type === 'revision').moment, 'ZDR');
    await new Promise((r) => setTimeout(r, 5));
    // the longer prefix replaced the shorter one
    assert.ok(Number([...fake.entries.values()][0].headers.get('x-nexrad-bytes')) >= bounds[4]);
});

test('a job the cached prefix already covers makes no request, and decodes the same fields', async () => {
    const fake = fakeStorage();
    const prefixes = store(fake);
    const cold = await run(['REF'], prefixes, { requests: [], pulled: 0 });
    await new Promise((r) => setTimeout(r, 5));
    const stats = { requests: [], pulled: 0 };
    const warm = await run(['REF'], prefixes, stats);
    assert.deepEqual(stats.requests, []);
    assert.deepEqual(fieldsOf(warm), fieldsOf(cold));
    assert.equal(warm[warm.length - 1].type, 'done');
});

test('a damaged entry is dropped and the file is read from the start', async () => {
    const fake = fakeStorage();
    const prefixes = store(fake);
    await fake.storage.open().then((c) => c.put('k/v'.length ? 'https://unidata-nexrad-level2.s3.amazonaws.com/k/v' : '', new Response(new Uint8Array(300).fill(1), { headers: { 'x-nexrad-bytes': '300', 'x-nexrad-cached-at': String(Date.now()) } })));
    const stats = { requests: [], pulled: 0 };
    const messages = await run(['ZDR'], prefixes, stats);
    assert.equal(messages.filter((m) => m.type === 'error').length, 0);
    assert.equal(messages.filter((m) => m.type === 'revision').length, 1);
    assert.ok(stats.requests.includes('full'));
    await new Promise((r) => setTimeout(r, 5));
    const kept = await prefixes.get('https://unidata-nexrad-level2.s3.amazonaws.com/k/v');
    assert.ok(kept.length > 300 && kept[0] === synthetic[0], 'the damaged entry was replaced by a good prefix');
});

test('entries expire after the maximum age and are evicted oldest-first to stay in budget', async () => {
    const fake = fakeStorage();
    let now = 1_000;
    const prefixes = new CacheStoragePrefixStore({ maxBytes: 250, maxAgeMs: 10_000, storage: fake.storage, now: () => now });
    await prefixes.put('a', new Uint8Array(100));
    now += 10;
    await prefixes.put('b', new Uint8Array(100));
    now += 10;
    await prefixes.put('c', new Uint8Array(100)); // over budget: the oldest goes
    assert.deepEqual([...fake.entries.keys()].filter(key => !key.startsWith('https://edgewarn-cache-metadata.invalid/')).sort(), ['b', 'c']);
    now += 20_000;
    assert.equal(await prefixes.get('b'), null); // expired
    assert.equal([...fake.entries.keys()].includes('b'), false);
    // Expired longer prefixes can be replaced; live longer prefixes and the byte cap are respected.
    await prefixes.put('c', new Uint8Array(50));
    assert.equal(Number(fake.entries.get('c').headers.get('x-nexrad-bytes')), 50);
    await prefixes.put('c', new Uint8Array(25));
    assert.equal(Number(fake.entries.get('c').headers.get('x-nexrad-bytes')), 50);
    await prefixes.put('big', new Uint8Array(1000));
    assert.equal(fake.entries.has('big'), false);
});

test('without Cache Storage the jobs still run', async () => {
    const prefixes = new CacheStoragePrefixStore({ maxBytes: 1000, maxAgeMs: 1000, storage: undefined });
    assert.equal(await prefixes.get('x'), null);
    await prefixes.put('x', new Uint8Array(10));
    const messages = await run(['ZDR'], prefixes, { requests: [], pulled: 0 });
    assert.equal(messages[messages.length - 1].type, 'done');
});
