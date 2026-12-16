import test from 'node:test';
import assert from 'node:assert/strict';
import { toS3ProductList, fetchMrmsTimeline, fetchMrmsTimelineNear, refreshMrmsTimeline, canonicalProductId, pickMrmsFrame } from '../src/components/Map/layers/mrms/mrmsSource.ts';
import { findClosestTimestamp } from '@edgewarn/web-utils/time';
import { DEFAULT_MRMS_PRODUCT, getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { keyFor, makeS3, makeTimestamps } from './fixtures/mrms/s3-sim.mjs';

const P = 'PrecipRate_00.00';
const NOW = new Date('2026-10-11T12:00:00Z');

test('canonicalProductId maps legacy ids to S3 ids and passes S3 and unknown ids through', () => {
    assert.equal(canonicalProductId('MRMS_PrecipRate'), 'PrecipRate_00.00');
    assert.equal(canonicalProductId('PrecipRate_00.00'), 'PrecipRate_00.00');
    assert.equal(canonicalProductId('GOES_C13'), 'GOES_C13');
});

test('toS3ProductList swaps legacy MRMS ids, dedupes, and keeps non-MRMS ids', () => {
    const out = toS3ProductList(['MRMS_MergedReflectivityQC', 'MRMS_PrecipRate', 'GOES_C13', 'MRMS_MergedReflectivityQC']);
    assert.ok(out.includes(DEFAULT_MRMS_PRODUCT));
    assert.ok(getMrmsProduct(out[1]));
    assert.ok(out.includes('GOES_C13'));
    assert.equal(new Set(out).size, out.length);
    assert.ok(!out.some((id) => id.startsWith('MRMS_')));
});

test('fetchMrmsTimeline returns the 4 newest files, reaching into yesterday only when needed', async () => {
    const now = new Date('2026-10-11T00:03:00Z');
    const stamps = makeTimestamps(new Date('2026-10-10T20:00:00Z'), now);
    const { fetcher, requests } = makeS3(stamps.map((t) => keyFor(P, t)));
    const out = await fetchMrmsTimeline(P, now, fetcher);
    assert.equal(out.length, 4);
    assert.equal(out.at(-1), stamps.at(-1));
    assert.deepEqual(out, stamps.slice(-4));
    assert.equal(requests.length, 2); // today had 2 files, so yesterday was listed too

    const midday = new Date('2026-10-11T12:00:00Z');
    const day = makeTimestamps(new Date('2026-10-11T00:00:00Z'), midday);
    const sim = makeS3(day.map((t) => keyFor(P, t)));
    assert.equal((await fetchMrmsTimeline(P, midday, sim.fetcher)).length, 4);
    assert.equal(sim.requests.length, 1);
});

test('refreshMrmsTimeline appends only new frames and keeps 4', async () => {
    const all = makeTimestamps(new Date('2026-10-11T10:00:00Z'), NOW);
    const existing = all.slice(0, 40).slice(-4);
    const { fetcher } = makeS3(all.map((t) => keyFor(P, t)));
    const merged = await refreshMrmsTimeline(P, existing, NOW, fetcher);
    assert.equal(merged.length, 4);
    assert.equal(merged.at(-1), all.at(-1));
    assert.deepEqual(await refreshMrmsTimeline(P, all.slice(-4), NOW, fetcher), all.slice(-4));
    assert.equal((await refreshMrmsTimeline(P, [], NOW, fetcher)).length, 4);
});

test('pickMrmsFrame uses the closest scan even outside the old ten-minute tolerance', () => {
    const frames = ['20261011-115840', '20261011-120040', '20261011-120240', '20261011-120440'];
    assert.equal(pickMrmsFrame('20261011-120200', frames), '20261011-120240');
    assert.equal(pickMrmsFrame('20261011-090000', frames), '20261011-115840');
    assert.equal(pickMrmsFrame('20261011-120019', frames), '20261011-120040');
    assert.equal(pickMrmsFrame('20261011-090000', []), null);
});

test('historical MRMS windows follow the selected time, include both sides, and cross midnight', async () => {
    const stamps = makeTimestamps(new Date('2026-10-10T22:00:00Z'), new Date('2026-10-11T12:00:00Z'));
    const { fetcher, requests } = makeS3(stamps.map((stamp) => keyFor(P, stamp)), { pageSize: 7 });
    const midnight = await fetchMrmsTimelineNear(P, new Date('2026-10-11T00:00:30Z'), { fetcher });
    assert.deepEqual(midnight, ['20261010-235800', '20261011-000000', '20261011-000200', '20261011-000400']);
    assert.equal(pickMrmsFrame('20261011-000030', midnight), '20261011-000000');
    const earlier = await fetchMrmsTimelineNear(P, new Date('2026-10-10T22:20:45Z'), { fetcher });
    assert.deepEqual(earlier, ['20261010-221800', '20261010-222000', '20261010-222200', '20261010-222400']);
    assert.equal(pickMrmsFrame('20261010-222045', earlier), '20261010-222000');
    assert.ok(requests.every((url) => new URL(`https://s3.test/${url}`).searchParams.get('prefix').includes(`/MRMS_${P}_`)), 'hour prefixes avoid full-day listings');
});

test('MRMS scrubs respect cancellation even if a fetch implementation completes after abort', async () => {
    const controller = new AbortController();
    const { fetcher } = makeS3([keyFor(P, '20261011-120000')]);
    const pending = fetchMrmsTimelineNear(P, NOW, { fetcher, signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
});

test('findClosestTimestamp matches the timeline cursor to S3 second-resolution stamps', () => {
    const frames = ['20261011-115840', '20261011-120040', '20261011-120240'];
    assert.equal(findClosestTimestamp('20261011-120000', frames), '20261011-120040');
    assert.equal(findClosestTimestamp('20261011-120200', frames), '20261011-120240');
    assert.equal(findClosestTimestamp('20261011-140000', frames), null);
});
