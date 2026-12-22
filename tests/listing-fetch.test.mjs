import assert from 'node:assert/strict';
import test from 'node:test';
import { dropLiveListings, listingFetch } from '../src/utils/helpers/listingFetch.ts';

const page = (age) => `<ListBucketResult><Contents><Key>k</Key><LastModified>${new Date(Date.now() - age).toISOString()}</LastModified></Contents></ListBucketResult>`;
const HOUR = 3_600_000;

/** Replaces fetch and the clock for one test. */
async function withFetch(answer, body) {
    const original = globalThis.fetch, clock = Date.now;
    const calls = [];
    let shift = 0;
    Date.now = () => clock() + shift;
    globalThis.fetch = async (url) => { calls.push(url); return answer(url, calls.length); };
    try { await body(calls, (ms) => { shift += ms; }); } finally { globalThis.fetch = original; Date.now = clock; }
}

test('callers that list the same hour at once share one request, and each reads the whole answer', async () => {
    await withFetch(() => new Response(page(0)), async (calls) => {
        const got = await Promise.all([1, 2, 3].map(async () => (await listingFetch('https://b/?same')).text()));
        assert.equal(calls.length, 1);
        assert.ok(got.every((xml) => xml === got[0] && xml.includes('<Key>k</Key>')));
    });
});

test('an hour still filling is listed again after a few seconds; a past hour is not', async () => {
    await withFetch((url) => new Response(page(url.endsWith('past') ? 3 * HOUR : 60_000)), async (calls, wait) => {
        for (const url of ['https://b/?past', 'https://b/?live']) await listingFetch(url);
        wait(11_000);
        for (const url of ['https://b/?past', 'https://b/?live']) await listingFetch(url);
        assert.deepEqual(calls, ['https://b/?past', 'https://b/?live', 'https://b/?live']);
    });
});

test('once a newer scan is known, the hours still filling are listed again at once; past hours stay', async () => {
    await withFetch((url) => new Response(page(url.endsWith('old') ? 3 * HOUR : 60_000)), async (calls) => {
        const urls = ['https://b/?old', 'https://b/?new'];
        for (const url of urls) await listingFetch(url);
        const underWay = listingFetch('https://b/?slow');
        dropLiveListings();
        await underWay;
        for (const url of [...urls, 'https://b/?slow']) await listingFetch(url);
        assert.deepEqual(calls, [...urls, 'https://b/?slow', 'https://b/?new', 'https://b/?slow']);
    });
});

test('an empty hour is listed again: it may be the next one', async () => {
    await withFetch(() => new Response('<ListBucketResult></ListBucketResult>'), async (calls, wait) => {
        await listingFetch('https://b/?empty');
        wait(11_000);
        await listingFetch('https://b/?empty');
        assert.equal(calls.length, 2);
    });
});

test('errors pass through and are not kept', async () => {
    await withFetch((_url, n) => { if (n === 1) throw new TypeError('network'); return n === 2 ? new Response('slow down', { status: 503 }) : new Response(page(0)); }, async (calls) => {
        await assert.rejects(listingFetch('https://b/?err'), TypeError);
        assert.equal((await listingFetch('https://b/?err')).status, 503);
        assert.equal((await listingFetch('https://b/?err')).status, 200);
        assert.equal(calls.length, 3);
    });
});

test('a listing that stalls times out, and the next caller sends a new request', async (t) => {
    const stall = new AbortController();
    t.mock.method(AbortSignal, 'timeout', () => stall.signal);
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (_url, init) => (++calls > 1 ? Promise.resolve(new Response(page(0)))
        : new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)); }));
    try {
        const stuck = listingFetch('https://b/?stall');
        stall.abort(new DOMException('timed out', 'TimeoutError'));
        await assert.rejects(stuck, { name: 'TimeoutError' });
        assert.equal((await listingFetch('https://b/?stall')).status, 200);
        assert.equal(calls, 2);
    } finally { globalThis.fetch = original; }
});

test('one caller aborting leaves the listing to the others', async () => {
    let answer;
    await withFetch(() => new Promise((r) => { answer = () => r(new Response(page(0))); }), async (calls) => {
        const stop = new AbortController();
        const first = listingFetch('https://b/?abort', { signal: stop.signal });
        const second = listingFetch('https://b/?abort', { signal: new AbortController().signal });
        stop.abort();
        await assert.rejects(first, { name: 'AbortError' });
        answer();
        assert.equal((await second).status, 200);
        assert.equal(calls.length, 1);
    });
});
