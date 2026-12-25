import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAzimuthLut } from '@edgewarn/web-utils/nexrad';
import { azimuthalShear, dealiasField, deriveVelocity } from '../src/utils/nexrad/velocityCuts.ts';
import { frameMoment, motionAlongBeam, motionVector, preferLevelTwo } from '../src/utils/nexrad/velocity.ts';
import { parseStormMotion, readStormTrack } from '../src/utils/nexrad/stormMotion.ts';
import { runNexradJob } from '../src/utils/nexrad/jobRunner.ts';
import { NexradFramePipeline, frameKeyOf, isFrameOf, isLevel3Frame } from '../src/components/Map/layers/nexrad/NexradFramePipeline.ts';
import {
    NEXRAD_PRODUCTS, isSignedNexradProduct, nexradColorProduct, nexradDerivationOf, nexradMomentOf, nexradProductGroup, resolveNexradColormap,
} from '../src/components/Map/layers/nexrad/nexradProducts.ts';

const RAD = Math.PI / 180;
const NYQUIST = 26;
const SCALE = 2;
const OFFSET = 129;
const fold = (v) => v - 2 * NYQUIST * Math.round(v / (2 * NYQUIST));
const valueOf = (f, row, gate) => { const c = f.data[row * f.gates + gate]; return c < 2 ? null : (c - f.offset) / f.scale; };

/** A full sweep of `velocity(azimuthDeg, rangeM)` in m/s, folded at the Nyquist velocity, starting at `start` degrees. */
function sweep(velocity, { rows = 360, gates = 200, start = 0, firstGate = 20_000, folded = true, nyquist = true } = {}) {
    const data = new Uint8Array(rows * gates);
    const azimuths = Float32Array.from({ length: rows }, (_, r) => (start + (r + 0.5) * (360 / rows)) % 360);
    for (let r = 0; r < rows; r++) {
        for (let g = 0; g < gates; g++) {
            const v = velocity(azimuths[r], firstGate + g * 250);
            if (v !== null) data[r * gates + g] = Math.round((folded ? fold(v) : v) * SCALE + OFFSET);
        }
    }
    return {
        moment: 'VEL', cut: 2, rows, gates, wordSize: 8, scale: SCALE, offset: OFFSET, firstGateMeters: firstGate, gateSpacingMeters: 250,
        data, azimuths, azimuthLut: buildAzimuthLut(azimuths, rows), elevation: 0.5, scanTimeMs: 0, complete: true, sweepAzimuth: 0,
        ...(nyquist ? { nyquistMps: new Float32Array(rows).fill(NYQUIST) } : {}),
    };
}
/** Uniform wind blowing toward the north-east. */
const wind = (speed) => (az) => speed * Math.cos((az - 45) * RAD);

test('dealiasing gives back a wind past the Nyquist velocity, and keeps no-data and range-folded gates', () => {
    const field = sweep(wind(45));
    field.data[5] = 0;
    field.data[6] = 1;
    const out = dealiasField(field);
    assert.equal(out.wordSize, 8);
    assert.equal(out.data[5], 0);
    assert.equal(out.data[6], 1);
    let aliased = 0;
    for (let r = 0; r < field.rows; r++) {
        const truth = wind(45)(field.azimuths[r]);
        if (Math.abs(truth) > NYQUIST) aliased++;
        assert.ok(Math.abs(valueOf(out, r, 50) - truth) <= 0.5, `row ${r}: ${valueOf(out, r, 50)} for ${truth}`);
    }
    assert.ok(aliased > 100, 'the wind folds on many radials');
});

test('velocities that no longer fit a byte widen to 16 bits with the same values', () => {
    const out = dealiasField(sweep(wind(75)));
    assert.equal(out.wordSize, 16);
    assert.ok(out.data instanceof Uint16Array);
    for (const r of [45, 135, 225, 315]) assert.ok(Math.abs(valueOf(out, r, 50) - wind(75)(out.azimuths[r])) <= 0.5);
});

test('Level III velocity comes back untouched, and a radial without a Nyquist velocity takes its neighbour\'s', () => {
    const level3 = sweep(wind(20), { nyquist: false });
    assert.equal(dealiasField(level3), level3);
    const gap = sweep(wind(45));
    gap.nyquistMps[0] = NaN;
    gap.nyquistMps[200] = 0;
    assert.ok(Math.abs(valueOf(dealiasField(gap), 200, 50) - wind(45)(gap.azimuths[200])) <= 0.5);
});

test('shear is the slope across the beam, positive for cyclonic rotation', () => {
    // v rises by 8 m/s per km toward larger azimuths: outbound to the right as the radar looks, which is cyclonic.
    const slope = (az, range) => Math.max(-60, Math.min(60, 0.008 * (((az - 180 + 540) % 360) - 180) * RAD * range));
    const field = sweep(slope, { rows: 720, folded: false, nyquist: false });
    const out = azimuthalShear(field);
    assert.equal(out.data.length, field.data.length);
    assert.equal(valueOf(out, 360, 40), 8);
    assert.equal(valueOf(azimuthalShear(sweep((az, r) => -slope(az, r), { rows: 720, folded: false, nyquist: false })), 360, 40), -8);
});

test('a uniform wind has next to no shear, wherever the sweep starts', () => {
    for (const start of [0, 237.3]) {
        const out = azimuthalShear(sweep(wind(25), { rows: 720, start, folded: false, nyquist: false }));
        for (let r = 0; r < out.rows; r += 7) assert.ok(Math.abs(valueOf(out, r, 60)) <= 1, `row ${r}: ${valueOf(out, r, 60)}`);
    }
});

test('a lone gate and an echo edge give no shear, and a sector is not joined across its gap', () => {
    const lone = azimuthalShear(sweep((az, range) => (Math.abs(az - 90) < 0.6 && range === 30_000 ? 20 : null)));
    assert.ok(lone.data.every((code) => code === 0));
    const sector = sweep(wind(10), { rows: 720, folded: false, nyquist: false });
    const half = { ...sector, rows: 360, data: sector.data.slice(0, 360 * sector.gates), azimuths: sector.azimuths.slice(0, 360) };
    const out = azimuthalShear(half);
    assert.equal(valueOf(out, 0, 60), null, 'nothing on one side of the first radial');
    assert.ok(valueOf(out, 180, 60) !== null);
});

test('shear of a folded sweep is taken after dealiasing', () => {
    const out = deriveVelocity(sweep(wind(45), { rows: 720 }), 'shear');
    for (let r = 0; r < out.rows; r += 5) assert.ok(Math.abs(valueOf(out, r, 60)) <= 2, `row ${r}: ${valueOf(out, r, 60)}`);
    const field = sweep(wind(45));
    assert.equal(deriveVelocity(field, undefined), field);
});

test('storm motion: from the south-west moves north-east, and a beam sees its share', () => {
    const [east, north] = motionVector({ fromDeg: 225, knots: 40 });
    assert.ok(Math.abs(east - 14.55) < 0.01 && Math.abs(north - 14.55) < 0.01);
    assert.ok(Math.abs(motionAlongBeam([east, north], 45, 0) - 20.58) < 0.01, 'outbound down the motion');
    assert.ok(Math.abs(motionAlongBeam([east, north], 225, 0) + 20.58) < 0.01, 'inbound against it');
    assert.ok(Math.abs(motionAlongBeam([east, north], 135, 0)) < 1e-9);
    assert.ok(Math.abs(motionAlongBeam([east, north], 45, 60) - 10.29) < 0.01, 'half of it at 60 degrees up');
});

/** The start of a storm-relative velocity product: a WMO header, then the message with speed and direction in tenths. */
function stormProduct(knots10, deg10, code = 56) {
    const wmo = Buffer.from('SDUS54 KOUN 262033\r\r\nN0SOAX\r\r\n', 'latin1');
    const message = Buffer.alloc(200);
    message.writeInt16BE(code, 0);
    message.writeInt16BE(knots10, 2 * 50);
    message.writeInt16BE(deg10, 2 * 51);
    return new Uint8Array(Buffer.concat([wmo, message]));
}

test('the storm track is read from the product header; no storms is null and another product is not one', () => {
    assert.deepEqual(parseStormMotion(stormProduct(321, 2044)), { knots: 32.1, fromDeg: 204.4 });
    assert.equal(parseStormMotion(stormProduct(0, 0)), null);
    assert.equal(parseStormMotion(stormProduct(321, 2044, 154)), undefined);
    assert.equal(parseStormMotion(stormProduct(321, 2044).slice(0, 60)), undefined);
    assert.equal(parseStormMotion(new Uint8Array()), undefined);
});

test('the newest volume with a track published is used, reading only its header', async () => {
    const asked = [];
    const fetcher = async (url, init) => {
        asked.push([new URL(url).pathname.slice(1), init.headers.Range]);
        return url.includes('20_33_18') ? new Response(stormProduct(321, 2044), { status: 206 }) : new Response('', { status: 404 });
    };
    const track = await readStormTrack('KOAX', ['20240426-203900', '20240426-203318', '20240426-202700'], { fetcher });
    assert.deepEqual(track, { volumeId: '20240426-203318', motion: { knots: 32.1, fromDeg: 204.4 } });
    assert.deepEqual(asked, [['OAX_N0S_2024_04_26_20_39_00', 'bytes=0-255'], ['OAX_N0S_2024_04_26_20_33_18', 'bytes=0-255']]);
    assert.equal(await readStormTrack('KOAX', ['20240426-190000'], { fetcher }), null);
});

test('raw velocity reads Level II where a volume has it, and leaves the other volumes alone', () => {
    const archive = { id: 'a', source: 'level3', complete: true, archiveKey: 'k' };
    const chunks = { id: 'b', source: 'level3', complete: true, chunkId: 3, chunks: [{ key: 'c' }] };
    const only3 = { id: 'c', source: 'level3', complete: true };
    const missing = { id: 'd', source: 'missing', complete: false };
    const out = preferLevelTwo([archive, chunks, only3, missing]);
    assert.deepEqual(out.map((v) => v.source), ['archive', 'chunks', 'level3', 'missing']);
    assert.equal(out[2], only3);
    assert.equal(archive.source, 'level3', 'the listing is not changed');
});

test('products: which moment, which derivation, and what storm-relative velocity shares', () => {
    assert.deepEqual(['DBZH', 'VRADH', 'SRV', 'AZSHR'].map(nexradMomentOf), ['REF', 'VEL', 'VEL', 'VEL']);
    assert.deepEqual(['DBZH', 'VRADH', 'SRV', 'AZSHR'].map((p) => nexradDerivationOf(p, true)), [undefined, 'dealias', 'dealias', 'shear']);
    assert.deepEqual(['DBZH', 'VRADH', 'SRV', 'AZSHR'].map((p) => nexradDerivationOf(p, false)), [undefined, undefined, 'dealias', 'shear']);
    assert.equal(nexradColorProduct('SRV'), 'VRADH');
    for (const p of ['VRADH', 'SRV', 'AZSHR']) assert.ok(isSignedNexradProduct(p) && nexradProductGroup(p) === 'VRADH');
    assert.ok(!isSignedNexradProduct('DBZH') && nexradProductGroup('ZDR') === 'ZDR');
    assert.ok(!NEXRAD_PRODUCTS.includes('SRV') && !NEXRAD_PRODUCTS.includes('AZSHR'), 'the velocity switch offers them, not the menu');
});

test('colours: storm-relative velocity uses velocity\'s, and weak shear is clear', () => {
    const catalog = JSON.parse(readFileSync(new URL('../public/colormaps.json', import.meta.url), 'utf8')).flatMap((source) => source.colormaps);
    assert.deepEqual(resolveNexradColormap('SRV', catalog).thresholds, resolveNexradColormap('VRADH', catalog).thresholds);
    const shear = resolveNexradColormap('AZSHR', catalog);
    const clear = shear.thresholds.filter((stop) => stop.alpha === 0).map((stop) => stop.value);
    assert.deepEqual(clear, [-3, -1, 1]);
    assert.deepEqual(shear.range, [-20, 20]);
});

test('frames are keyed by what was made of the cut, and a job says what to make', () => {
    const volume = { id: '20240426-203318', source: 'archive', archiveKey: 'k', complete: true };
    const sent = [];
    const pipeline = new NexradFramePipeline({ workerCount: 3, createWorker: () => ({ postMessage: (m) => sent.push(m), terminate() {}, onmessage: null, onerror: null }) });
    for (const derive of [undefined, 'dealias', 'shear']) pipeline.request({ site: 'KOAX', volume, moment: 'VEL', derive, angle: 0.5, priority: 0 }, {});
    assert.deepEqual(sent.map((m) => m.job.derive), [undefined, 'dealias', 'shear']);
    const key = frameKeyOf('KOAX', volume.id, frameMoment('VEL', 'dealias'), 0.5, true, 2);
    assert.ok(isFrameOf(key, 'VEL~dealias', 0.5) && isLevel3Frame(key));
    assert.ok(!isFrameOf(key, 'VEL', 0.5) && !isFrameOf(key, 'VEL~dealias', 0.9));
});

test('a job posts the derived cut: the synthetic archive\'s velocity as shear', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('./fixtures/nexrad/synthetic.ar2v', import.meta.url)));
    const run = async (derive) => {
        const messages = [];
        await runNexradJob(
            { jobId: 1, site: 'KTLX', volumeId: '20261013-000000', source: { kind: 'archive', key: 'k' }, moments: ['VEL'], derive, elevation: { angle: 0.5 } },
            { fetcher: async () => new Response(bytes, { status: 200 }), signal: new AbortController().signal, post: (m) => messages.push(m) },
        );
        assert.equal(messages.find((m) => m.type === 'error'), undefined);
        return messages.find((m) => m.type === 'revision').field;
    };
    const [raw, dealiased, shear] = [await run(undefined), await run('dealias'), await run('shear')];
    assert.equal(dealiased.data.length, raw.data.length);
    assert.equal(shear.data.length, raw.data.length);
    assert.notEqual(shear.offset, raw.offset);
});
