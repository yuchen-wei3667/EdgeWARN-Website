import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NexradListingError, readLatestLowSweep } from '../src/server/automation/alerts/nexradSweep.ts';
import { formatAngle } from '@edgewarn/web-utils/nexrad';

/*
 * The chunk bucket, faked from the synthetic volumes the NEXRAD pipeline tests use. synthetic.ar2v has cuts
 * 0.5 S, 0.5 D, 1.5 B, 0.5 S, 0.5 D (a SAILS repeat), 2.5 B; synthetic-low09.ar2v starts at 0.9 with a paired
 * 1.3 after it. Chunks split as in tests/nexrad-job-runner.test.mjs: the S chunk is the header and the VCP,
 * then one chunk per cut, the last one E.
 */
const load = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/nexrad/${name}`, import.meta.url)));
const SAILS = load('synthetic.ar2v');
const LOW09 = load('synthetic-low09.ar2v');

function chunksOf(volume) {
  const view = new DataView(volume.buffer, volume.byteOffset, volume.byteLength);
  const bounds = [0, 24];
  for (let p = 24; p < volume.length;) { p += 4 + Math.abs(view.getInt32(p)); bounds.push(p); }
  const parts = [volume.slice(0, bounds[2])];
  for (let i = 2; i < bounds.length - 1; i++) parts.push(volume.slice(bounds[i], bounds[i + 1]));
  return parts;
}

const BASE = 'https://chunks.test';
const SITE = 'KTLX';

/** `volumes`: ring id -> { ts, bytes, listed (how many chunks the listing shows) }. */
function bucket(volumes) {
  const fetched = [];
  const keysOf = (id) => {
    const { ts, bytes, listed } = volumes[id];
    const parts = chunksOf(bytes);
    const count = listed ?? parts.length;
    return parts.slice(0, count).map((part, i) => ({
      key: `${SITE}/${id}/${ts}-${String(i + 1).padStart(3, '0')}-${i === 0 ? 'S' : i === parts.length - 1 ? 'E' : 'I'}`, part,
    }));
  };
  const xml = (inner) => `<?xml version="1.0"?><ListBucketResult>${inner}<IsTruncated>false</IsTruncated></ListBucketResult>`;
  const fetcher = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/') {
      const prefix = parsed.searchParams.get('prefix');
      if (parsed.searchParams.get('delimiter')) {
        return new Response(xml(Object.keys(volumes).map((id) => `<CommonPrefixes><Prefix>${SITE}/${id}/</Prefix></CommonPrefixes>`).join('')));
      }
      const id = Number(prefix.split('/')[1]);
      const keys = volumes[id] ? keysOf(id) : [];
      const max = Number(parsed.searchParams.get('max-keys') ?? Infinity);
      return new Response(xml(keys.slice(0, max).map(({ key }) => `<Contents><Key>${key}</Key><Size>1</Size></Contents>`).join('')));
    }
    const key = parsed.pathname.slice(1);
    fetched.push(key);
    const id = Number(key.split('/')[1]);
    const found = keysOf(id).find((entry) => entry.key === key);
    return found ? new Response(found.part) : new Response('', { status: 404 });
  };
  return { fetcher, fetched };
}

const read = (fake, moment, extra = {}) =>
  readLatestLowSweep(SITE, moment, { fetcher: fake.fetcher, signal: new AbortController().signal, chunksUrl: BASE, ...extra });
const sequenceOf = (key) => Number(key.split('-').at(-2));

test('a SAILS volume with two finished 0.5° cuts returns the second', async () => {
  for (const moment of ['REF', 'VEL']) {
    const fake = bucket({ 7: { ts: '20241004-000000', bytes: SAILS } });
    const sweep = await read(fake, moment);
    assert.equal(sweep.field.cut, 5, moment);
    assert.equal(formatAngle(sweep.angle), '0.5°');
    assert.equal(sweep.volumeId, '20241004-000000');
    // The last radial of cut 5, row 35: 1000 * (5 * 10 + 35) ms into the synthetic day.
    assert.equal(Date.parse(sweep.endedAt) % 86_400_000, 85_000);
  }
});

test('reflectivity of a split cut comes from the Doppler revision, not the provisional surveillance one', async () => {
  const sweep = await read(bucket({ 7: { ts: '20241004-000000', bytes: SAILS } }), 'REF');
  assert.equal(sweep.field.cut, 5);
  assert.equal(sweep.field.gates, 20, 'the D cut carries 20 reflectivity gates, the S cut 40');
});

test('a volume whose lowest cut is 0.9° returns 0.9°, not the 1.3° cut after it', async () => {
  const fake = bucket({ 7: { ts: '20241004-000000', bytes: LOW09 } });
  const sweep = await read(fake, 'REF', { ahead: 1 });
  assert.equal(sweep.field.cut, 2);
  assert.equal(formatAngle(sweep.angle), '0.9°');
  assert.deepEqual(fake.fetched.map(sequenceOf), [1, 2, 3], 'nothing past the 0.9° pair is read');
});

test('a listing that stops mid-sweep returns the last finished sweep and fetches nothing past the listing', async () => {
  const fake = bucket({ 7: { ts: '20241004-000000', bytes: SAILS, listed: 5 } });
  const sweep = await read(fake, 'VEL');
  assert.equal(sweep.field.cut, 2, 'the SAILS repeat has not finished, so the first 0.5° cut is the newest');
  assert.ok(fake.fetched.every((key) => sequenceOf(key) <= 5), fake.fetched.join(', '));
});

test('reading stops after the last low sweep the listing can reach', async () => {
  const fake = bucket({ 7: { ts: '20241004-000000', bytes: SAILS } });
  await read(fake, 'REF', { ahead: 1 });
  assert.deepEqual(fake.fetched.map(sequenceOf), [1, 2, 3, 4, 5, 6], 'the 2.5° cut in chunk 7 is never fetched');
});

test('a volume with no finished low sweep falls back to the previous ring id', async () => {
  const fake = bucket({
    6: { ts: '20241003-235500', bytes: SAILS },
    7: { ts: '20241004-000000', bytes: SAILS, listed: 2 },
  });
  const sweep = await read(fake, 'REF');
  assert.equal(sweep.volumeId, '20241003-235500');
  assert.equal(sweep.field.cut, 5);
});

test('an empty bucket gives null; a failed listing throws', async () => {
  assert.equal(await read(bucket({}), 'REF'), null);
  const failing = { fetcher: async () => new Response('', { status: 503 }) };
  await assert.rejects(read(failing, 'REF'), (error) => error instanceof NexradListingError && /503/.test(error.message));
});
