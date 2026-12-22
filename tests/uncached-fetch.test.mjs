import assert from 'node:assert/strict';
import test from 'node:test';
import { uncachedFetch } from '../src/utils/helpers/http.ts';

test('uncachedFetch keeps the request as it is and skips the HTTP cache', async () => {
    const original = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (...args) => { calls.push(args); return new Response('ok'); };
    try {
        const signal = new AbortController().signal;
        await uncachedFetch('https://x/file', { headers: { Range: 'bytes=0-9' }, signal });
        assert.deepEqual(calls, [['https://x/file', { headers: { Range: 'bytes=0-9' }, signal, cache: 'no-store' }]]);
    } finally { globalThis.fetch = original; }
});
