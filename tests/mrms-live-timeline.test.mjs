import test from 'node:test';
import assert from 'node:assert/strict';
import { timestampToMs } from '@edgewarn/web-utils/time';
import {
    MRMS_LIVE_CLOCK_PRODUCT,
    fetchMrmsLiveFrames as fetchProductLiveFrames,
    refreshMrmsLiveFrames as refreshProductLiveFrames,
} from '../src/components/Map/layers/mrms/mrmsLiveTimeline.ts';
import { LIVE_WINDOW_MS as MRMS_LIVE_WINDOW_MS, trimToLiveWindow } from '../src/components/Map/layers/liveWindow.ts';
import { fetchMrmsTimelineFor } from '../src/components/Map/layers/mrms/mrmsSource.ts';
import { keyFor, makeS3, makeTimestamps } from './fixtures/mrms/s3-sim.mjs';

// Without EdgeWARN Core the interactive map's live timeline is the last 6 hours of the shown product's scans (here
// the default, MRMS composite reflectivity), the span Core keeps its own frames for. These run the real listing code
// against a simulated NOAA bucket.

const CLOCK = MRMS_LIVE_CLOCK_PRODUCT;
const fetchMrmsLiveFrames = (now, opts, product = CLOCK) => fetchProductLiveFrames(product, now, opts);
const refreshMrmsLiveFrames = (existing, now, opts, product = CLOCK) => refreshProductLiveFrames(product, existing, now, opts);
const HOUR = 3_600_000;
const span = (frames) => timestampToMs(frames.at(-1)) - timestampToMs(frames[0]);

/** A bucket with a scan every 2 minutes (and a few odd seconds, as MRMS has) from `from` to `to`. */
function bucket(from, to, product = CLOCK) {
    const stamps = makeTimestamps(from, to).map((stamp, i) => (i % 7 === 3 ? `${stamp.slice(0, 13)}36` : stamp));
    return { stamps, ...makeS3(stamps.map((stamp) => keyFor(product, stamp))) };
}

test('the clock is the composite reflectivity Core itself runs on, and the window is Core\'s 360 minutes', () => {
    assert.equal(CLOCK, 'MergedReflectivityQCComposite_00.50');
    assert.equal(MRMS_LIVE_WINDOW_MS, 360 * 60_000);
});

test('the live frames are every scan in the 6 hours up to the newest one, across UTC hours and midnight', async () => {
    const now = new Date('2026-10-11T02:05:30Z');
    const { stamps, fetcher, requests } = bucket(new Date('2026-10-10T16:00:00Z'), new Date('2026-10-11T02:04:00Z'));
    const frames = await fetchMrmsLiveFrames(now, { fetcher });

    assert.equal(frames.at(-1), stamps.at(-1), 'ends on the newest scan');
    // The first scan at or after 6 hours before the newest (20:04, which came in at 20:04:36).
    assert.equal(frames[0], '20261010-200436', 'starts 6 hours before it');
    assert.ok(span(frames) <= MRMS_LIVE_WINDOW_MS && span(frames) > MRMS_LIVE_WINDOW_MS - 2 * 60_000);
    assert.deepEqual(frames, stamps.filter((stamp) => stamp >= '20261010-200400'));
    assert.deepEqual(frames, [...frames].sort());
    assert.equal(new Set(frames).size, frames.length);
    // Seven hours back plus the next one, each listed once; nothing outside them.
    assert.equal(requests.length, 9);
    assert.ok(requests.every((query) => query.includes(encodeURIComponent(`CONUS/${CLOCK}/`))));
});

test('a late feed still shows 6 hours, ending on its newest scan, not on the device clock', async () => {
    // NOAA's newest scan is 50 minutes old.
    const now = new Date('2026-10-11T12:50:00Z');
    const { fetcher } = bucket(new Date('2026-10-11T04:00:00Z'), new Date('2026-10-11T12:00:00Z'));
    const frames = await fetchMrmsLiveFrames(now, { fetcher });
    assert.equal(frames.at(-1), '20261011-120000');
    assert.equal(frames[0], '20261011-060000');
});

test('a device clock that runs slow still finds the newest scans in the next UTC hour', async () => {
    const { fetcher } = bucket(new Date('2026-10-11T05:00:00Z'), new Date('2026-10-11T12:40:00Z'));
    const frames = await fetchMrmsLiveFrames(new Date('2026-10-11T11:55:00Z'), { fetcher });
    assert.equal(frames.at(-1), '20261011-124000');
    assert.equal(span(frames), MRMS_LIVE_WINDOW_MS);
});

test('no scans at all is an error, so the map can say MRMS is unavailable', async () => {
    const { fetcher } = makeS3([]);
    await assert.rejects(fetchMrmsLiveFrames(new Date('2026-10-11T12:00:00Z'), { fetcher }), /No MergedReflectivityQCComposite_00\.50 scans/);
});

test('a cancelled listing stops without frames', async () => {
    const { fetcher } = bucket(new Date('2026-10-11T05:00:00Z'), new Date('2026-10-11T12:00:00Z'));
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(fetchMrmsLiveFrames(new Date('2026-10-11T12:00:00Z'), { fetcher, signal: controller.signal }));
});

test('the 30 s refresh adds only newer scans and drops the ones that fall out of the 6 hours', async () => {
    const { stamps, fetcher, requests } = bucket(new Date('2026-10-11T05:00:00Z'), new Date('2026-10-11T12:10:00Z'));
    const shown = trimToLiveWindow(stamps.filter((stamp) => stamp <= '20261011-120000'));
    assert.equal(shown[0], '20261011-060000');

    const refreshed = await refreshMrmsLiveFrames(shown, new Date('2026-10-11T12:11:00Z'), { fetcher });
    assert.equal(refreshed.at(-1), '20261011-121000');
    assert.equal(refreshed[0], '20261011-061000');
    assert.equal(span(refreshed), MRMS_LIVE_WINDOW_MS);
    // One start-after request for today: the refresh does not list the whole window again.
    assert.equal(requests.length, 1);
    assert.ok(requests[0].includes('start-after='));

    const unchanged = await refreshMrmsLiveFrames(refreshed, new Date('2026-10-11T12:11:30Z'), { fetcher });
    assert.deepEqual(unchanged, refreshed);
});

test('a refresh with no frames yet lists the whole window', async () => {
    const { fetcher } = bucket(new Date('2026-10-11T05:00:00Z'), new Date('2026-10-11T12:00:00Z'));
    const frames = await refreshMrmsLiveFrames([], new Date('2026-10-11T12:01:00Z'), { fetcher });
    assert.equal(span(frames), MRMS_LIVE_WINDOW_MS);
});

test('trimToLiveWindow sorts, drops duplicates and malformed stamps, and anchors on the newest', () => {
    assert.deepEqual(trimToLiveWindow([]), []);
    assert.deepEqual(trimToLiveWindow(['garbage']), []);
    assert.deepEqual(
        trimToLiveWindow(['20261011-120000', '20261011-055959', '20261011-060000', 'x', '20261011-120000', '20261011-090000']),
        ['20261011-060000', '20261011-090000', '20261011-120000'],
    );
});

test('other layers line up with the MRMS frames as they do with Core\'s: one scan per frame, within 5 minutes', async () => {
    const now = new Date('2026-10-11T12:01:00Z');
    const clock = bucket(new Date('2026-10-11T05:00:00Z'), new Date('2026-10-11T12:00:00Z'));
    const frames = await fetchMrmsLiveFrames(now, { fetcher: clock.fetcher });

    // Precipitation rate publishes on the same 2-minute cadence but 20-40 s later; rotation tracks every 2 minutes on
    // the half minute. Each frame must get the matching scan, never the newest one.
    const rateStamps = makeTimestamps(new Date('2026-10-11T05:00:30Z'), new Date('2026-10-11T12:00:30Z'));
    const rate = makeS3(rateStamps.map((stamp) => keyFor('PrecipRate_00.00', stamp)));
    const times = frames.map((frame) => new Date(timestampToMs(frame)));
    const matched = await fetchMrmsTimelineFor('PrecipRate_00.00', times, { fetcher: rate.fetcher });

    assert.ok(matched.length > 0);
    for (const scan of matched) {
        const nearest = Math.min(...frames.map((frame) => Math.abs(timestampToMs(frame) - timestampToMs(scan))));
        assert.ok(nearest <= 60_000, `${scan} is within a minute of a frame`);
    }
    assert.ok(span(matched) >= MRMS_LIVE_WINDOW_MS - 2 * HOUR / 60, 'the matched scans cover the same 6 hours');
});
