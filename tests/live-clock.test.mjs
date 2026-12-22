import test from 'node:test';
import assert from 'node:assert/strict';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { DEFAULT_LIVE_CLOCK, liveClockFor, liveClockKey } from '../src/components/Map/layers/liveClock.ts';
import { LIVE_WINDOW_MS } from '../src/components/Map/layers/liveWindow.ts';
import { fetchGoesLiveFrames, refreshGoesLiveFrames } from '../src/components/Map/layers/goes/goesLiveTimeline.ts';
import { fetchMrmsLiveFrames } from '../src/components/Map/layers/mrms/mrmsLiveTimeline.ts';
import { keyFor, makeS3, makeTimestamps } from './fixtures/mrms/s3-sim.mjs';

// Without EdgeWARN Core the live timeline is the scans of the product on the map, so that product has a scan of its
// own at every frame, the newest included, whatever its cadence or delay.

const C13 = 'GOES_ABI_C13_BrightnessTemp';
const span = (frames) => timestampToMs(frames.at(-1)) - timestampToMs(frames[0]);
const layers = (...visible) => Object.fromEntries(['PrecipRate_00.00', 'MergedReflectivityQCComposite_00.50', C13].map((id) => [id, { visible: visible.includes(id) }]));

test('the clock is the MRMS product on the map, else the GOES product in its sector, else composite reflectivity', () => {
    assert.deepEqual(liveClockFor(layers('PrecipRate_00.00', C13), 'east', 'C'), { kind: 'mrms', product: 'PrecipRate_00.00' });
    assert.deepEqual(liveClockFor(layers(C13), 'east', 'M1'), { kind: 'goes', product: C13, satellite: 'east', sector: 'M1' });
    assert.deepEqual(liveClockFor(layers(), 'east', 'C'), DEFAULT_LIVE_CLOCK);
    assert.equal(DEFAULT_LIVE_CLOCK.product, 'MergedReflectivityQCComposite_00.50');
});

test('products with the same scans share a clock, so switching between them lists nothing', () => {
    const composite = liveClockKey({ kind: 'mrms', product: 'MergedReflectivityQCComposite_00.50' });
    assert.equal(liveClockKey({ kind: 'mrms', product: 'PrecipTypeReflectivity' }), composite, 'PTYPE radar is drawn from the composite scans');
    assert.notEqual(liveClockKey({ kind: 'mrms', product: 'PrecipRate_00.00' }), composite);
    assert.notEqual(liveClockKey({ kind: 'goes', product: C13, satellite: 'east', sector: 'C' }), liveClockKey({ kind: 'goes', product: C13, satellite: 'east', sector: 'M1' }));
    assert.notEqual(liveClockKey({ kind: 'goes', product: C13, satellite: 'east', sector: 'C' }), liveClockKey({ kind: 'goes', product: C13, satellite: 'west', sector: 'C' }));
});

test('an MRMS product\'s frames are its own scans, not the composite\'s', async () => {
    // Precipitation rate lands on the half minute; the frames must be exactly those scans.
    const stamps = makeTimestamps(new Date('2026-10-11T05:00:30Z'), new Date('2026-10-11T12:00:30Z'));
    const { fetcher } = makeS3(stamps.map((stamp) => keyFor('PrecipRate_00.00', stamp)));
    const frames = await fetchMrmsLiveFrames('PrecipRate_00.00', new Date('2026-10-11T12:01:00Z'), { fetcher });
    assert.equal(frames.at(-1), '20261011-120030');
    assert.ok(frames.every((frame) => stamps.includes(frame)));
    assert.equal(span(frames), LIVE_WINDOW_MS);
});

/** S3 ListObjectsV2 over GOES-19 CONUS band 13 files, one scan every 5 minutes at :x1:18 and :x6:18. */
function goesBucket(from, to) {
    const keys = [];
    for (let t = from.getTime(); t <= to.getTime(); t += 5 * 60_000) {
        const d = new Date(t);
        const doy = String(Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1).padStart(3, '0');
        const hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0');
        const start = `${d.getUTCFullYear()}${doy}${hh}${mm}18`;
        keys.push(`ABI-L2-CMIPC/${d.getUTCFullYear()}/${doy}/${hh}/OR_ABI-L2-CMIPC-M6C13_G19_s${start}0_e${start}5_c${start}9.nc`);
    }
    const requests = [];
    const fetcher = async (url) => {
        const q = new URL(url).searchParams;
        requests.push(Object.fromEntries(q));
        const prefix = q.get('prefix') ?? '', after = q.get('start-after') ?? '';
        const hits = keys.filter((key) => key.startsWith(prefix) && key > after);
        return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${hits.map((key) => `<Contents><Key>${key}</Key><Size>1000</Size></Contents>`).join('')}</ListBucketResult>`);
    };
    return { fetcher, requests };
}

test('a GOES product\'s frames are its own scans over the last 6 hours, with no 2-minute frames between them', async () => {
    const { fetcher } = goesBucket(new Date('2026-10-11T04:01:00Z'), new Date('2026-10-11T12:51:00Z'));
    // The newest scan is a few minutes old, as GOES files always are.
    const frames = await fetchGoesLiveFrames(C13, 'east', 'C', new Date('2026-10-11T12:58:00Z'), { fetcher });
    assert.equal(frames.at(-1), '20261011-125118');
    assert.equal(frames[0], '20261011-065118');
    assert.equal(span(frames), LIVE_WINDOW_MS);
    for (let i = 1; i < frames.length; i++) assert.equal(timestampToMs(frames[i]) - timestampToMs(frames[i - 1]), 5 * 60_000);
});

test('the GOES refresh adds newer scans, drops the oldest and lists only from the newest frame on', async () => {
    const { fetcher, requests } = goesBucket(new Date('2026-10-11T04:01:00Z'), new Date('2026-10-11T13:06:00Z'));
    const shown = await fetchGoesLiveFrames(C13, 'east', 'C', new Date('2026-10-11T12:58:00Z'), { fetcher: goesBucket(new Date('2026-10-11T04:01:00Z'), new Date('2026-10-11T12:51:00Z')).fetcher });
    const refreshed = await refreshGoesLiveFrames(C13, 'east', 'C', shown, new Date('2026-10-11T13:08:00Z'), { fetcher });
    assert.equal(refreshed.at(-1), '20261011-130618');
    assert.equal(refreshed[0], '20261011-070618');
    assert.ok(requests.every((query) => /\/(12|13|14)\//.test(query.prefix)), 'only the hours from the newest frame on');
});

test('no GOES scans at all is an error, so the map can say satellite is unavailable', async () => {
    const { fetcher } = goesBucket(new Date('2026-10-11T00:00:00Z'), new Date('2026-10-10T00:00:00Z'));
    await assert.rejects(fetchGoesLiveFrames(C13, 'east', 'C', new Date('2026-10-11T12:00:00Z'), { fetcher }), /No GOES_ABI_C13_BrightnessTemp scans/);
});
