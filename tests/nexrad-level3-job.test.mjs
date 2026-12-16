import test from 'node:test';
import assert from 'node:assert/strict';
import { groupTilts } from '../src/utils/nexrad/level3/level3Job.ts';
import { level3Key, listLevel3Day, parseLevel3Key } from '@edgewarn/web-utils/nexrad/feed';
import { runNexradJob } from '../src/utils/nexrad/jobRunner.ts';

// Tiny products built to the ICD layout. VEL: product 154 with a WMO header and a bzip2-compressed symbology
// block, elevation cut 2 at 0.9 degrees, VCP 212, 4 radials x 6 bins. ZDR: product 159 with float scale and offset,
// no WMO header, no compression, 3 radials x 5 bins (odd, so each radial is padded) starting at bin 8.
const VEL = Uint8Array.from(Buffer.from(
    'U0RVUzU0IEtPVU4gMjAwMDA5DQ0KTjBHVExYDQ0KAJpRCwAAAogAAADoAAAAAAAD//8AAIoF//6EAgT9AJoAAADUAAAAAFELAAACPwAAAAAAAAAAAAAAAgAJ/YUABQD+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAATgAAAAAAPAAAAAAAAAAAQlpoOTFBWSZTWZhLx5MAACdtFf8H4fgAAQABBAAABABAAIAAH6AAVFamEwEwmhkzIQmJPUPU0aGnqNGhdAG+REEDdzrBpvLmIdMWNTMZaEE8CEF1XbeNKLx79fDAB3HWdCQhHwti7kinChITCXjyYA==',
    'base64'));
const ZDR = Uint8Array.from(Buffer.from(
    'AJ9RCwAAAogAAAC6AAAAAAAD//8AAIoF//6EAgT9AJ8AAAAjAAAAAFELAAACPwAAAAAAAAAAAAAAAQAFQYAAAEMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQgAAAAAAPAAAAAAAAAAA//8AAQAAAEIAAf//AAAAMgAQAAgABQAAAAAD5wADAAUAAABkAAECAwQAAAUAZABkCgsMDQ4AAAUAyABkFBUWFxgA',
    'base64'));

test('level 3 keys: site without the region letter, tilt product, volume start', () => {
    assert.deepEqual(parseLevel3Key('TLX_N3B_2026_10_20_00_09_35'), { site: 'TLX', product: 'N3B', timestamp: '20261020-000935' });
    assert.equal(parseLevel3Key('TLX_N0B_2026_10_20_00_09_35_extra'), null);
    assert.equal(parseLevel3Key('TLX_DAA_2026_10_20_00_09_35'), null);
    assert.equal(level3Key('KTLX', 'N1G', '20261020-000935'), 'TLX_N1G_2026_10_20_00_09_35');
    assert.equal(level3Key('PHKI', 'N0B', '20261020-000935'), 'HKI_N0B_2026_10_20_00_09_35');
});

test('level 3 day listing reads the index product, volume starts only', async () => {
    const calls = [];
    const keys = ['TLX_N3B_2026_10_20_00_16_38', 'TLX_N3B_2026_10_20_00_09_35', 'TLX_N3B_2026_10_20_00_09_35_x', 'TLX_N0B_2026_10_20_00_06_04'];
    const body = `<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key><Size>10</Size></Contents>`).join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`;
    const fetcher = async (url) => { calls.push(url); return new Response(body, { status: 200 }); };
    const out = await listLevel3Day('KTLX', new Date(Date.UTC(2026, 9, 20)), { fetcher });
    assert.deepEqual(out.map((o) => o.timestamp), ['20261020-000935', '20261020-001638']);
    assert.match(calls[0], /unidata-nexrad-level3/);
    assert.match(calls[0], /prefix=TLX_N3B_2026_10_20_/);
});

const ID = '20261020-000935';
/** Serves products by key; every other key is a 404. */
function level3Fetch(products, calls = []) {
    return async (url, init = {}) => {
        const key = new URL(url).pathname.slice(1);
        calls.push({ key, range: init.headers?.Range });
        const bytes = products[key];
        if (!bytes) return new Response('', { status: 404 });
        return new Response(init.headers?.Range ? bytes.slice(0, 256) : bytes, { status: init.headers?.Range ? 206 : 200 });
    };
}
async function run(job, fetcher) {
    const messages = [];
    await runNexradJob(job, { fetcher, signal: new AbortController().signal, post: (m) => messages.push(m) });
    return messages;
}
const job = (moments, angle = 0.5, extra = {}) => ({ jobId: 1, site: 'KTLX', volumeId: ID, source: { kind: 'level3' }, moments, elevation: { angle }, ...extra });
const products = { TLX_N0G_2026_10_20_00_09_35: VEL, TLX_N1X_2026_10_20_00_09_35: ZDR };

test('level 3 job: reads headers, picks the nearest tilt carrying the moment, posts vcp then revision then done', async () => {
    const calls = [];
    const messages = await run(job(['VEL'], 0.5), level3Fetch(products, calls));
    assert.deepEqual(messages.map((m) => m.type), ['vcp', 'revision', 'done']);
    const vcp = messages[0];
    // ZDR at 0.5 degrees comes first, velocity at 0.9 second.
    assert.deepEqual(vcp.elevations.map((e) => [e.id, e.nominalAngle, e.moments, e.cuts]), [[0, 0.5, ['ZDR'], [1]], [1, 0.9, ['VEL'], [2]]]);
    assert.deepEqual([vcp.vcp, vcp.selected], [212, 1]);
    const revision = messages[1];
    assert.deepEqual([revision.elevationId, revision.moment, revision.provisional, revision.field.rows], [1, 'VEL', false, 4]);
    assert.equal(messages[2].bytesRead, VEL.length);
    // Sixteen header probes (four moments, four tilts) with a range, then the one product in full.
    const probes = calls.filter((c) => c.range);
    assert.equal(probes.length, 16);
    assert.deepEqual(calls.filter((c) => !c.range).map((c) => c.key), ['TLX_N0G_2026_10_20_00_09_35']);
});

test('level 3 job: a moment the volume lacks is unreadable, not a network error', async () => {
    const messages = await run(job(['REF']), level3Fetch(products));
    const error = messages.find((m) => m.type === 'error');
    assert.match(error.message, /Level III has no REF/);
    assert.equal(error.unreadable, true);
    const sw = await run(job(['SW']), level3Fetch(products));
    assert.equal(sw.find((m) => m.type === 'error').unreadable, true);
});

test('level 3 job: a server error on a header is an error, a missing product is not', async () => {
    const failing = async () => new Response('', { status: 503 });
    const messages = await run(job(['VEL']), failing);
    const error = messages.find((m) => m.type === 'error');
    assert.equal(error.message, 'HTTP 503');
    assert.equal(error.unreadable, false);
});

test('level 3 vcp-only job posts the elevations and no frame', async () => {
    const messages = await run(job([], 0.5, { vcpOnly: true }), level3Fetch(products));
    assert.deepEqual(messages.map((m) => m.type), ['vcp', 'done']);
    assert.equal(messages[0].selected, null);
});

test('the products of one cut are one elevation, keyed by elevation number like the Level II ids', () => {
    // Real numbering (KTLX VCP 212, MESO-SAILS): a split cut's S and D sweeps share one elevation number.
    const tilt = (moment, elevation, elevationNumber, startMs) => ({ moment, product: 'x', header: { elevation, elevationNumber, vcp: 212 }, startMs });
    const groups = groupTilts([tilt('VEL', 0.5, 1, 100), tilt('REF', 0.5, 1, 100), tilt('REF', 1.3, 4, 240), tilt('VEL', 1.3, 4, 260), tilt('ZDR', 0.5, 1, 100)]);
    assert.deepEqual(groups.map((g) => [g.id, g.nominalAngle, g.moments, g.cuts, g.startMs]), [[0, 0.5, ['REF', 'VEL', 'ZDR'], [1], 100], [3, 1.3, ['REF', 'VEL'], [4], 240]]);
});

test('level 3 job: a SAILS repeat reads its own N0 product, stamped with its own start', async () => {
    const repeat = { ...products, TLX_N0G_2026_10_20_00_10_59: VEL };
    const calls = [];
    const messages = await run(job(['VEL'], 0.5, { source: { kind: 'level3', scan: '20261020-001059' }, elevation: { angle: 0.5, occurrence: 1 } }), level3Fetch(repeat, calls));
    assert.deepEqual(messages.map((m) => m.type), ['revision', 'done']);
    assert.deepEqual(calls.map((c) => c.key), ['TLX_N0G_2026_10_20_00_10_59', 'TLX_N0G_2026_10_20_00_10_59']);
    // The fixture's header says elevation number 2 and a volume start of its own: the repeat's start.
    assert.equal(messages[0].elevationId, 1);
    assert.equal(messages[0].field.scanTimeMs, parseHeaderStart(VEL));
});

/** Volume start the fixture's header carries (halfwords 21 to 23 after the WMO lines). */
function parseHeaderStart(bytes) {
    const at = bytes.indexOf(0x0a, bytes.indexOf(0x0a) + 1) + 1;
    const view = new DataView(bytes.buffer, bytes.byteOffset + at);
    return (view.getUint16(40) - 1) * 86_400_000 + view.getUint32(42) * 1000;
}
