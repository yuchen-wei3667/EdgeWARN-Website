import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildScans, newestScans, pickSummaryElevation, playableScans, scanKeyOf, scanTimeKey } from '../src/utils/nexrad/scans.ts';
import { summarizeElevations } from '../src/utils/nexrad/jobRunner.ts';
import { attachRepeats, volumeAt } from '@edgewarn/web-utils/nexrad/feed';
import { buildScanSlots, scanAriaLabel, scanContext, scanSegmentState, scanStamp, volumeLabel } from '../src/components/Map/ui/timeline/scanSlots.ts';
import { buildTimelineModel, nearestIndexByTime, edgewarnIndexFor, indexAtOrBefore, missingIndices } from '../src/components/Map/ui/timeline/timelineModel.ts';
import { frameKeyOf, scanKeyOfFrame } from '../src/components/Map/layers/nexrad/NexradFramePipeline.ts';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/nexrad/vcp-schedules.json', import.meta.url), 'utf8'));
const [storm, clearAir] = fixtures.volumes;
const ms = (ts) => Date.UTC(+ts.slice(0, 4), +ts.slice(4, 6) - 1, +ts.slice(6, 8), +ts.slice(9, 11), +ts.slice(11, 13), +ts.slice(13, 15));
const archive = (id, complete = true) => ({ id, source: 'archive', archiveKey: `k/${id}`, complete });
const base = { times: {}, moment: 'REF', receiving: null, nowMs: Date.UTC(2030, 0, 1) };

/** Estimated start of each elevation (s after the volume start) against its first radial, for one recorded volume. */
function scheduleErrors(fixture) {
    const elevations = summarizeElevations(fixture.vcp);
    const volumes = [archive(fixture.volumeId), archive(fixture.nextVolumeId)];
    const vcps = { [fixture.volumeId]: { vcp: fixture.vcp.number, elevations } };
    const start = fixture.firstRadialMs[1];
    return elevations.flatMap((e) => {
        const radial = fixture.firstRadialMs[e.cuts[0]];
        if (radial === undefined) return [];
        const [scan] = buildScans({ ...base, volumes, vcps, angle: e.nominalAngle }).filter((s) => s.elevationId === e.id);
        return [{ id: e.id, angle: e.nominalAngle, estimateS: (scan.startMs - ms(fixture.volumeId)) / 1000, radialS: (radial - start) / 1000 }];
    });
}

test('the waveform schedule, stretched to the volume, lands near each cut\'s first radial', (t) => {
    // Storm VCPs (the table's own): seconds. Clear air sweeps the low cuts slower than the table: tens of seconds.
    for (const [fixture, bound] of [[storm, 5], [clearAir, 30]]) {
        const errors = scheduleErrors(fixture);
        const worst = Math.max(...errors.map((e) => Math.abs(e.estimateS - e.radialS)));
        // Printed for tuning the schedule estimate: estimate vs radial start per elevation.
        t.diagnostic(`VCP ${fixture.vcp.number}: worst ${worst.toFixed(1)} s`, errors.map((e) => `${e.angle}@${e.estimateS.toFixed(0)}/${e.radialS.toFixed(0)}`).join(' '));
        assert.ok(worst < bound, `VCP ${fixture.vcp.number} worst error ${worst} s`);
    }
});

test('Level III elevation numbers are the Level II elevation ids plus one', () => {
    const elevations = summarizeElevations(storm.vcp);
    for (const p of fixtures.level3Headers.products) {
        const e = elevations[p.elevationNumber - 1];
        assert.ok(Math.abs(e.nominalAngle - p.elevation) < 0.1, `${p.key}: ${e.nominalAngle} vs ${p.elevation}`);
    }
    // A SAILS repeat's key and header volume time are its own start, within a second of its first radial.
    for (const p of fixtures.level3Headers.products.filter((q) => q.key.startsWith('TLX_N0B'))) {
        const radial = storm.firstRadialMs[elevations[p.elevationNumber - 1].cuts[0]];
        assert.ok(Math.abs(Date.parse(p.volumeStart) - radial) < 1000, p.key);
    }
});

test('Level II: every 0.5 degree scan of a MESO-SAILS volume is its own frame, at rising times', () => {
    const elevations = summarizeElevations(storm.vcp);
    const volumes = [archive(storm.volumeId), archive(storm.nextVolumeId)];
    const vcps = { [storm.volumeId]: { vcp: 212, elevations }, [storm.nextVolumeId]: { vcp: 212, elevations } };
    const low = buildScans({ ...base, volumes, vcps, angle: 0.5 }).filter((s) => s.volumeId === storm.volumeId);
    assert.deepEqual(low.map((s) => [s.elevationId, s.occurrence, s.count]), [[0, 0, 4], [2, 1, 4], [4, 2, 4], [9, 3, 4]]);
    assert.ok(low.every((s, i) => i === 0 || s.startMs > low[i - 1].startMs));
    assert.equal(new Set(low.map(scanKeyOf)).size, 4);
    // Higher tilts are scanned once, minutes into the volume.
    const high = buildScans({ ...base, volumes, vcps, angle: 3.1 }).filter((s) => s.volumeId === storm.volumeId);
    assert.equal(high.length, 1);
    assert.ok(high[0].startMs - ms(storm.volumeId) > 200_000);
    assert.equal(high[0].timeSource, 'estimate');
});

test('a decoded cut\'s time replaces the estimate, and other volumes of the VCP learn its offset', () => {
    const elevations = summarizeElevations(storm.vcp);
    const ids = ['20240506-234208', '20240506-234817', '20240506-235439'];
    const volumes = ids.map((id) => archive(id));
    const vcps = Object.fromEntries(ids.map((id) => [id, { vcp: 212, elevations }]));
    const times = { [scanTimeKey(ids[0], 7)]: { ms: ms(ids[0]) + 237_000, source: 'radial' } };
    const scans = buildScans({ ...base, volumes, vcps, times, angle: 3.1 });
    assert.equal(scans[0].timeSource, 'radial');
    assert.equal(scans[0].startMs, ms(ids[0]) + 237_000);
    assert.equal(scans[2].startMs, ms(ids[2]) + 237_000);
    assert.equal(scans[2].timeSource, 'estimate');
});

test('Level III: the lowest tilt lists the volume start and its SAILS repeats; higher tilts use the product time', () => {
    const l3 = [
        { id: 0, nominalAngle: 0.5, moments: ['REF', 'VEL'], paired: false, cuts: [1], startMs: ms('20240506-234208') },
        { id: 3, nominalAngle: 1.3, moments: ['REF', 'VEL'], paired: false, cuts: [4], startMs: Date.parse('2024-05-06T23:44:17Z') },
    ];
    const volumes = attachRepeats([
        { id: '20240506-234208', source: 'level3', complete: true },
        { id: '20240506-234817', source: 'level3', complete: true },
    ], ['20240506-234208', '20240506-234333', '20240506-234457', '20240506-234634', '20240506-234817', '20240506-234940']);
    assert.deepEqual(volumes[0].repeats, ['20240506-234333', '20240506-234457', '20240506-234634']);
    // The newest volume takes only scans well inside a cadence, never the next volume's start.
    assert.deepEqual(volumes[1].repeats, ['20240506-234940']);
    const vcps = { '20240506-234208': { vcp: 212, elevations: l3 } };
    const low = buildScans({ ...base, volumes, vcps, angle: 0.5 });
    assert.deepEqual(low.map((s) => s.time), ['20240506-234208', '20240506-234333', '20240506-234457', '20240506-234634', '20240506-234817', '20240506-234940']);
    assert.deepEqual(low.slice(0, 4).map((s) => s.level3Scan), [undefined, '20240506-234333', '20240506-234457', '20240506-234634']);
    assert.ok(low.every((s) => s.timeSource === 'product'));
    const mid = buildScans({ ...base, volumes, vcps, angle: 1.3 });
    assert.equal(mid[0].time, '20240506-234417');
    // The next volume borrows the VCP and the learned offset.
    assert.equal(mid[1].time, '20240506-235026');
    assert.equal(mid[1].timeSource, 'estimate');
});

test('missing volumes and the live volume\'s later cuts', () => {
    const elevations = summarizeElevations(storm.vcp);
    const volumes = [archive('20240506-234208'), { id: '20240506-234500', source: 'missing', complete: false }, { id: '20240506-234817', source: 'chunks', chunkId: 1, chunks: [], complete: false }];
    const vcps = { '20240506-234208': { vcp: 212, elevations }, '20240506-234817': { vcp: 212, elevations } };
    // Receiving 1.3 degrees (elevation 3): the 0.5 degree scans at 0 and 2 are in, those at 4 and 9 are still to come.
    const scans = buildScans({ ...base, volumes, vcps, angle: 0.5, receiving: { volumeId: '20240506-234817', elevationId: 3 } });
    assert.deepEqual(scans.map((s) => s.kind), ['scan', 'scan', 'scan', 'scan', 'missing', 'scan', 'scan', 'expected', 'expected']);
    assert.deepEqual([...missingIndices(playableScans(scans))], [4]);
    assert.equal(playableScans(scans).length, 7);
    const slots = buildScanSlots(scans, []);
    assert.deepEqual(slots.map((s) => s.frame), [0, 1, 2, 3, 4, 5, 6, null, null]);
    assert.deepEqual(slots.map((s) => s.groupStart), [true, false, false, false, true, true, false, false, false]);
});

test('the tape keeps the newest scans the GPU budget holds, and the cuts still to come', () => {
    const s = (kind, i) => ({ kind, time: String(i) });
    const scans = [s('scan', 0), s('missing', 1), s('scan', 2), s('scan', 3), s('expected', 4), s('expected', 5)];
    assert.deepEqual(newestScans(scans, 2).map((x) => x.time), ['2', '3', '4', '5']);
    assert.deepEqual(newestScans(scans, 3).map((x) => x.time), ['1', '2', '3', '4', '5']);
    assert.equal(newestScans(scans, 10).length, 6);
});

test('segment states, stamps and labels', () => {
    const scan = { time: '20240506-234333', startMs: ms('20240506-234333'), timeSource: 'estimate', volumeId: '20240506-234208', occurrence: 1, count: 4, elevationId: 2, kind: 'scan' };
    assert.equal(scanStamp(scan), '~23:43:33');
    assert.equal(scanStamp({ ...scan, timeSource: 'radial' }), '23:43:33');
    assert.equal(scanStamp({ ...scan, kind: 'missing' }), 'no data');
    assert.equal(scanSegmentState(scan, 'ready', null), 'ready');
    assert.equal(scanSegmentState(scan, undefined, null), 'pending');
    assert.equal(scanSegmentState(scan, 'ready', { volumeId: scan.volumeId, elevationId: 2, fraction: 0.4 }), 'receiving');
    assert.equal(scanSegmentState({ ...scan, kind: 'expected' }, undefined, null), 'expected');
    assert.equal(scanContext(scan, '0.5°'), '0.5° scan 2 of 4 · vol 23:42Z');
    assert.equal(scanContext({ ...scan, count: 1, occurrence: 0 }, '3.1°'), '3.1° · vol 23:42Z');
    assert.equal(volumeLabel(scan.volumeId, 4), 'vol 23:42Z');
    assert.equal(volumeLabel(scan.volumeId, 1), '23:42Z');
    assert.equal(scanAriaLabel(scan, '0.5°', 'ready'), 'about 23:43:33Z, 0.5°, scan 2 of 4, loaded');
});

test('frame keys: one per scan, and the scan read back from the key', () => {
    assert.equal(frameKeyOf('KTLX', 'v', 'VEL', 0.5), 'KTLX|v|VEL|0.50');
    assert.equal(frameKeyOf('KTLX', 'v', 'VEL', 0.5, true, 2), 'KTLX|v|VEL|0.50#2|L3');
    assert.equal(scanKeyOfFrame('KTLX|v|VEL|0.50#2|L3'), 'v#2');
    assert.equal(scanKeyOfFrame('KTLX|v|REF|0.50'), 'v#0');
    assert.equal(scanKeyOf({ volumeId: 'v', occurrence: 2 }), 'v#2');
});

test('the volume tools read the volume a scan time falls in', () => {
    const volumes = [archive('20240506-234208'), { id: '20240506-234900', source: 'missing', complete: false }, archive('20240506-235439')];
    assert.equal(volumeAt(volumes, '20240506-234634').id, '20240506-234208');
    assert.equal(volumeAt(volumes, '20240506-235439').id, '20240506-235439');
    assert.equal(volumeAt(volumes, '20240506-234900'), null);
    assert.equal(volumeAt(volumes, '20240506-230000'), null);
});

test('picking by angle ties to the earlier elevation', () => {
    const e = (id, nominalAngle, moments = ['REF', 'VEL', 'SW']) => ({ id, nominalAngle, moments, paired: false, cuts: [id + 1] });
    assert.equal(pickSummaryElevation([e(0, 1.0), e(1, 2.0)], 'REF', 1.5).id, 0);
    assert.equal(pickSummaryElevation([e(0, 0.5, ['ZDR']), e(1, 8)], 'SW', 0.5).id, 1);
    assert.equal(pickSummaryElevation([], 'REF', 1), null);
});

test('timeline model: radar mode uses scans once listed, else keeps the grid', () => {
    const edgewarn = ['20261013-000000', '20261013-000200'];
    const forecast = ['20261013-010000'];
    assert.equal(buildTimelineModel({ radarMode: true, edgewarn, scanTimes: [], forecastTimestamps: [] }).mode, 'grid');
    const m = buildTimelineModel({ radarMode: true, edgewarn, scanTimes: ['20261013-000100', '20261013-000600', '20261013-001100'], forecastTimestamps: forecast });
    assert.equal(m.mode, 'scans');
    assert.equal(m.observedCount, 3);
    assert.equal(m.timestamps.length, 4);
    assert.equal(buildTimelineModel({ radarMode: false, edgewarn, scanTimes: ['x'], forecastTimestamps: [] }).mode, 'grid');
});

test('an elevation change keeps the moment: the newest scan at or before the cursor', () => {
    const low = ['20240506-234208', '20240506-234333', '20240506-234457', '20240506-234634', '20240506-234817'];
    const high = ['20240506-234606', '20240506-235215'];
    assert.equal(indexAtOrBefore(high, low[3]), 0);
    assert.equal(indexAtOrBefore(low, high[0]), 2);
    assert.equal(indexAtOrBefore(high, low[0]), -1);
    assert.equal(nearestIndexByTime(high, low[0]), 0);
});

test('storm cells follow the nearest EdgeWARN frame within the gap rule, else none', () => {
    const edgewarn = ['20261013-000000', '20261013-000200', '20261013-000400'];
    assert.equal(edgewarnIndexFor('20261013-000330', edgewarn, 2 * 60_000), 2);
    assert.equal(edgewarnIndexFor('20261013-002000', edgewarn, 2 * 60_000), null);
    assert.equal(edgewarnIndexFor(null, edgewarn, 2 * 60_000), null);
});
