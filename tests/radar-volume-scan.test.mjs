import test from 'node:test';
import assert from 'node:assert/strict';
import { ScanResolver, stampOf } from '../src/utils/mrms/volume/scan.ts';
import { listHour } from '@edgewarn/web-utils/mrms';
import { keyFor, makeS3 } from './fixtures/mrms/s3-sim.mjs';

const at = (iso) => Date.parse(iso);

function resolver(keys, now = at('2026-10-12T21:00:00Z')) {
    const s3 = makeS3(keys);
    const r = new ScanResolver({ list: (product, hour) => listHour(product, hour, { fetcher: s3.fetcher }), now: () => now });
    return { r, s3 };
}
const refl = (stamps) => stamps.map((s) => keyFor('MergedReflectivityQC_00.50', s));

test('picks the scan nearest the frame, sharing one stamp per field', async () => {
    const { r } = resolver(refl(['20261012-200037', '20261012-200238', '20261012-200437', '20261012-200638']));
    const scan = await r.scanFor('reflectivity', at('2026-10-12T20:02:30Z'));
    assert.equal(scan.stamp, '20261012-200238');
    assert.ok(scan.gapMs <= 10_000);
});

test('uses the field\'s own stamps: ZDR comes every five minutes and differs from reflectivity', async () => {
    const { r } = resolver([...refl(['20261012-200238']), keyFor('MergedZdr_00.50', '20261012-200540'), keyFor('MergedZdr_00.50', '20261012-201034')]);
    const scan = await r.scanFor('zdr', at('2026-10-12T20:04:00Z'));
    assert.equal(scan.stamp, '20261012-200540');
});

test('returns null when no scan is within five minutes', async () => {
    const { r } = resolver(refl(['20261012-200037']));
    assert.equal(await r.scanFor('reflectivity', at('2026-10-12T20:10:00Z')), null);
    assert.ok(await r.scanFor('reflectivity', at('2026-10-12T20:04:59Z')));
});

test('near an hour boundary it also lists the neighbouring hour', async () => {
    const { r } = resolver(refl(['20261012-195837', '20261012-200238']));
    const early = await r.scanFor('reflectivity', at('2026-10-12T19:59:30Z'));
    assert.equal(early.stamp, '20261012-195837');
    const justAfter = await r.scanFor('reflectivity', at('2026-10-12T20:00:10Z'));
    assert.equal(justAfter.stamp, '20261012-195837'); // 93 s away, against 148 s for the 20:02:38 scan
});

test('a level that does not share the stamp is found by its own listing, within a minute', async () => {
    const { r } = resolver([
        keyFor('MergedZdr_05.00', '20261012-200546'), keyFor('MergedZdr_06.00', '20261012-210900'),
    ]);
    assert.equal(await r.levelStamp('MergedZdr_05.00', '20261012-200540'), '20261012-200546');
    assert.equal(await r.levelStamp('MergedZdr_06.00', '20261012-200540'), null);
    assert.equal(await r.levelStamp('MergedZdr_07.00', '20261012-200540'), null);
});

test('listings are cached: past hours for good, the current hour for 30 seconds', async () => {
    let now = at('2026-10-12T21:05:00Z');
    const s3 = makeS3(refl(['20261012-200037', '20261012-210037']));
    const r = new ScanResolver({ list: (p, h) => listHour(p, h, { fetcher: s3.fetcher }), now: () => now });
    await r.scanFor('reflectivity', at('2026-10-12T20:00:40Z'));
    await r.scanFor('reflectivity', at('2026-10-12T20:00:50Z'));
    assert.equal(r.listCalls, 2); // 20:00 hour, plus 19:00 because it is within five minutes of the hour start
    await r.scanFor('reflectivity', at('2026-10-12T21:00:40Z'));
    const afterFirst = r.listCalls;
    now += 10_000;
    await r.scanFor('reflectivity', at('2026-10-12T21:00:40Z'));
    assert.equal(r.listCalls, afterFirst);
    now += 40_000;
    await r.scanFor('reflectivity', at('2026-10-12T21:00:40Z'));
    assert.ok(r.listCalls > afterFirst);
});

test('stampOf round-trips a time into the file stamp form', () => {
    assert.equal(stampOf(at('2026-10-12T20:04:37Z')), '20261012-200437');
});
