import assert from 'node:assert/strict';
import test from 'node:test';
import {
    CORE_AVAILABILITY_TEXT,
    probeCoreAvailability,
    withTimeout,
} from '../src/utils/api/coreStatus.ts';
import { EDGEWARN_CORE_STATE_HEADER } from '../src/config/api.ts';

// When EdgeWARN Core gives the map no frames, the map asks Core's health route why, and says so.

function fetcherAnswering(response) {
    const calls = [];
    const fetcher = async (url, init) => {
        calls.push({ url, init });
        if (response instanceof Error) throw response;
        return response;
    };
    return { fetcher, calls };
}

test('the texts the map shows are the ones asked for', () => {
    assert.equal(CORE_AVAILABILITY_TEXT['not-configured'], 'EdgeWARN-Core is not configured');
    assert.equal(CORE_AVAILABILITY_TEXT.unreachable, 'EdgeWARN-Core is unreachable');
    assert.equal(CORE_AVAILABILITY_TEXT['no-frames'], 'EdgeWARN-Core has no frames yet');
});

test('the proxy\'s "not configured" answer reads as not configured', async () => {
    const { fetcher, calls } = fetcherAnswering(new Response('', { status: 503, headers: { [EDGEWARN_CORE_STATE_HEADER]: 'not-configured' } }));
    assert.equal(await probeCoreAvailability('/edgewarn-api/', fetcher), 'not-configured');
    assert.equal(calls[0].url, '/edgewarn-api/health/ready');
    assert.equal(calls[0].init.cache, 'no-store');
    assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('everything else reads as unreachable', async () => {
    const answers = [
        new Response('', { status: 502, headers: { [EDGEWARN_CORE_STATE_HEADER]: 'unreachable' } }),
        new Response('', { status: 502 }),
        // Core answers its health check but gave no frames: nothing to show from it either.
        new Response('{}', { status: 200 }),
        new TypeError('Failed to fetch'),
        new DOMException('The operation timed out.', 'TimeoutError'),
    ];
    for (const answer of answers) {
        const { fetcher } = fetcherAnswering(answer);
        assert.equal(await probeCoreAvailability('https://core.example.com', fetcher), 'unreachable');
    }
});

test('a server typed into the connection panel is asked directly', async () => {
    const { fetcher, calls } = fetcherAnswering(new Response('', { status: 200 }));
    await probeCoreAvailability('https://core.example.com', fetcher);
    assert.equal(calls[0].url, 'https://core.example.com/health/ready');
});

test('withTimeout passes a quick answer through and stops waiting on a slow one', async () => {
    assert.deepEqual(await withTimeout(Promise.resolve(['20261011-120000']), 50, 'slow'), ['20261011-120000']);
    await assert.rejects(withTimeout(new Promise(() => {}), 10, 'EdgeWARN Core did not answer in time'), /did not answer in time/);
    await assert.rejects(withTimeout(Promise.reject(new Error('Failed to fetch')), 1000, 'slow'), /Failed to fetch/);
});
