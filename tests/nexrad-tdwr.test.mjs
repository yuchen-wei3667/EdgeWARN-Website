import test from 'node:test';
import assert from 'node:assert/strict';
import { TDWR_SITES } from '@edgewarn/web-utils/nexrad';
import { isTdwrSite, radarStationOf, TDWR_LONG_RANGE_MOMENT, TDWR_STATIONS } from '../src/utils/nexrad/tdwr.ts';
import { isTdwrVolume, listTdwrVolumes, listTdwrWindow, readsLevel3, splitThirdTilt, tdwrSweepsOf, tdwrVcps } from '../src/utils/nexrad/tdwrVolumes.ts';
import { buildScans, playableScans } from '../src/utils/nexrad/scans.ts';
import { runNexradJob } from '../src/utils/nexrad/jobRunner.ts';
import { NexradFramePipeline } from '../src/components/Map/layers/nexrad/NexradFramePipeline.ts';
import {
    isStationProduct, nexradColorProduct, nexradMomentOf, resolveNexradColormap, stationProducts,
} from '../src/components/Map/layers/nexrad/nexradProducts.ts';
import { frameMoment, preferLevelTwo } from '../src/utils/nexrad/velocity.ts';
import { tdwrSitesWithRoom } from '../src/components/Map/maplibre/nexradMaplibreRender.ts';
import { toggleBinding } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';

const keyOf = (site, product, time) => `${site.slice(1)}_${product}_${time.slice(0, 4)}_${time.slice(4, 6)}_${time.slice(6, 8)}_${time.slice(9, 11)}_${time.slice(11, 13)}_${time.slice(13, 15)}`;

/** A Level III radial product to the ICD layout, uncompressed: 4 radials of 6 bins, every bin code 100. */
function product(code, elevation) {
    const [rows, gates] = [4, 6];
    const packet = 14 + rows * (6 + gates);
    const bytes = new Uint8Array(120 + 16 + packet);
    const view = new DataView(bytes.buffer);
    const halfword = (n, value) => view.setInt16(2 * (n - 1), value);
    halfword(1, code);
    halfword(10, -1);
    halfword(18, 80);
    halfword(21, 20_000);
    halfword(29, 5);
    halfword(30, Math.round(elevation * 10));
    halfword(31, code === 182 ? -635 : -320);
    halfword(32, 5);
    view.setUint32(2 * (55 - 1), 60);
    view.setInt16(120, -1);
    view.setInt16(122, 1);
    view.setUint16(136, 16);
    view.setUint16(140, gates);
    view.setUint16(148, rows);
    for (let r = 0, at = 150; r < rows; r++, at += 6 + gates) {
        view.setUint16(at, gates);
        view.setUint16(at + 2, r * 900);
        view.setUint16(at + 4, 900);
        bytes.fill(100, at + 6, at + 6 + gates);
    }
    return bytes;
}

/** A bucket of products by key: lists by prefix and serves the files. */
function bucket(files, calls = []) {
    return async (url, init = {}) => {
        const { pathname, searchParams } = new URL(url);
        const prefix = searchParams.get('prefix');
        if (prefix !== null) {
            const keys = Object.keys(files).filter((key) => key.startsWith(prefix)).sort();
            calls.push({ list: prefix });
            return new Response(`<ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key><Size>10</Size></Contents>`).join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`);
        }
        calls.push({ key: pathname.slice(1), range: init.headers?.Range });
        const bytes = files[pathname.slice(1)];
        if (!bytes) return new Response('', { status: 404 });
        return new Response(init.headers?.Range ? bytes.slice(0, 256) : bytes);
    };
}

/** TMIA in hazardous weather, as published on 22 Dec 2026: every tilt at its own times, two tilts under the third product. */
const DAY = '20261222';
const TIMES = {
    TZL: ['212322', '212922', '213522'],
    TZ0: ['212338', '212440', '212542', '212644', '212745', '212846', '212938', '213040', '213142', '213244', '213345', '213446', '213538'],
    TZ1: ['212357', '212630', '212957', '213230'],
    TZ2: ['212414', '212427', '212705', '212718', '213014', '213027', '213305', '213318'],
};
const ANGLES = { TZL: 0.2, TZ0: 0.2, TZ1: 1 };
function miami() {
    const files = {};
    for (const [name, times] of Object.entries(TIMES)) {
        times.forEach((time, i) => {
            const angle = ANGLES[name] ?? (i % 2 ? 3.9 : 1.9);
            files[keyOf('TMIA', name, `${DAY}-${time}`)] = product(name === 'TZL' ? 186 : 180, angle);
            if (name !== 'TZL') files[keyOf('TMIA', name.replace('Z', 'V'), `${DAY}-${time}`)] = product(182, angle);
        });
    }
    return files;
}
const NOW = new Date(Date.UTC(2026, 11, 22, 21, 37));
const limits = { maxArchiveDays: 1 };
const scansOf = (volumes, moment, angle) => buildScans({ volumes, vcps: tdwrVcps(volumes), times: {}, moment, angle, receiving: null, nowMs: NOW.getTime() });

test('every TDWR has a readable name, and either network\'s stations resolve by id', () => {
    assert.equal(TDWR_STATIONS.length, TDWR_SITES.length);
    for (const site of TDWR_STATIONS) assert.ok(site.name.length > 3, `${site.id} is named ${site.name}`);
    assert.equal(radarStationOf('TOKC').name, 'Oklahoma City');
    assert.equal(radarStationOf('KTLX').stationType, 'WSR-88D');
    assert.equal(radarStationOf('XXXX'), null);
    assert.deepEqual([isTdwrSite('TOKC'), isTdwrSite('KTLX'), isTdwrSite(null)], [true, false, false]);
});

test('a volume lists every sweep of every tilt, and the third product is split into its two tilts', async () => {
    const calls = [];
    const volumes = await listTdwrVolumes('TMIA', NOW, 30, { fetcher: bucket(miami(), calls), limits });
    assert.deepEqual(volumes.map((v) => v.id), TIMES.TZL.map((t) => `${DAY}-${t}`));
    assert.ok(volumes.every(isTdwrVolume));
    assert.deepEqual(volumes[0].tilts.map((t) => [t.angle, t.digit, t.sweeps.length]), [[0.2, 0, 6], [1, 1, 2], [1.9, 2, 2], [3.9, 2, 2]]);
    // The newest volume has only begun: its higher tilts are listed without sweeps, so the card's tilts do not change.
    assert.deepEqual(volumes[2].tilts.map((t) => [t.angle, t.sweeps.length]), [[0.2, 1], [1, 0], [1.9, 0], [3.9, 0]]);
    // Four listings, and one header per tilt.
    assert.equal(calls.filter((c) => c.list).length, 4);
    assert.equal(calls.filter((c) => c.range).length, 4);
    assert.equal(calls.filter((c) => c.key && !c.range).length, 0);
});

test('only the newest volumes are kept, and a site that is off the air has none', async () => {
    const fetcher = bucket(miami());
    const two = await listTdwrVolumes('TMIA', NOW, 2, { fetcher, limits });
    assert.deepEqual(two.map((v) => v.id), [`${DAY}-212922`, `${DAY}-213522`]);
    assert.equal(two[0].tilts[0].sweeps[0], `${DAY}-212938`, 'sweeps of dropped volumes go with them');
    assert.deepEqual(await listTdwrVolumes('TPBI', NOW, 30, { fetcher, limits }), []);
});

test('a past window lists the days it covers and nothing outside it', async () => {
    const from = Date.UTC(2026, 11, 22, 21, 44);
    const volumes = await listTdwrWindow('TMIA', from, from + 60_000, { fetcher: bucket(miami()) });
    assert.deepEqual(volumes.map((v) => v.id), [`${DAY}-212922`, `${DAY}-213522`]);
    const earlier = await listTdwrWindow('TMIA', from - 30 * 60_000, Date.UTC(2026, 11, 22, 21, 24), { fetcher: bucket(miami()) });
    assert.deepEqual(earlier.map((v) => [v.id, v.tilts[0].sweeps.length]), [[`${DAY}-212322`, 1]]);
});

test('sweeps seconds apart are two tilts; minutes apart, repeats of one', () => {
    assert.deepEqual(splitThirdTilt(['20261222-212414', '20261222-212427', '20261222-212705']), {
        lower: ['20261222-212414', '20261222-212705'], upper: ['20261222-212427'],
    });
    assert.deepEqual(splitThirdTilt(['20261222-211445', '20261222-211735']).upper, []);
});

test('the timeline has one scan per sweep of the chosen tilt, at its own time, naming its file', async () => {
    const volumes = await listTdwrVolumes('TMIA', NOW, 30, { fetcher: bucket(miami()), limits });
    const low = scansOf(volumes, 'REF', 0.5);
    assert.deepEqual(low.map((s) => s.time), TIMES.TZ0.map((t) => `${DAY}-${t}`));
    assert.deepEqual([low[1].occurrence, low[1].count, low[1].level3Product, low[1].level3Scan, low[1].timeSource], [1, 6, 'TZ0', `${DAY}-212440`, 'product']);
    assert.equal(playableScans(low).length, low.length);
    const high = scansOf(volumes, 'VEL', 3.9);
    assert.deepEqual(high.map((s) => s.time.slice(9)), ['212427', '212718', '213027', '213318']);
    assert.ok(high.every((s) => s.level3Product === 'TV2' && s.elevationId === 3));
    assert.deepEqual(scansOf(volumes, 'VEL', 1.9).map((s) => s.time.slice(9)), ['212414', '212705', '213014', '213305']);
});

test('long range is one sweep a volume, whatever the tilt asked for', async () => {
    const volumes = await listTdwrVolumes('TMIA', NOW, 30, { fetcher: bucket(miami()), limits });
    const scans = scansOf(volumes, TDWR_LONG_RANGE_MOMENT, 3.9);
    assert.deepEqual(scans.map((s) => [s.time, s.level3Product, s.count]), volumes.map((v) => [v.id, 'TZL', 1]));
    assert.equal(tdwrSweepsOf(volumes[0], 'ZDR', 0.5), null, 'the radar has no dual-pol moment');
    assert.ok(readsLevel3(volumes[0], TDWR_LONG_RANGE_MOMENT));
    assert.ok(!readsLevel3({ id: 'x', source: 'archive', complete: true }, 'REF'));
    const [lowest, next] = tdwrVcps(volumes)[volumes[0].id].elevations;
    assert.ok(lowest.moments.includes(TDWR_LONG_RANGE_MOMENT) && !next.moments.includes(TDWR_LONG_RANGE_MOMENT));
});

test('a frame request reads the sweep\'s one file, with 150 m gates', async () => {
    const files = miami();
    const volumes = await listTdwrVolumes('TMIA', NOW, 30, { fetcher: bucket(files), limits });
    const scan = scansOf(volumes, 'VEL', 1)[1];
    const jobs = [];
    const pipeline = new NexradFramePipeline({ workerCount: 1, createWorker: () => ({ postMessage: (m) => jobs.push(m.job), terminate() {}, onmessage: null, onerror: null }) });
    pipeline.request({ site: 'TMIA', volume: volumes[0], moment: 'VEL', angle: 1, scan, priority: 0 }, {});
    assert.deepEqual(jobs[0].source, { kind: 'level3-product', product: 'TV1', scan: `${DAY}-212630`, elevationId: 1 });

    const calls = [];
    const messages = [];
    await runNexradJob(jobs[0], { fetcher: bucket(files, calls), signal: new AbortController().signal, post: (m) => messages.push(m) });
    assert.deepEqual(messages.map((m) => m.type), ['revision', 'done']);
    assert.deepEqual(calls, [{ key: keyOf('TMIA', 'TV1', `${DAY}-212630`), range: undefined }]);
    const [{ field, elevationId }] = messages;
    assert.deepEqual([field.gateSpacingMeters, field.elevation, field.scanTimeMs, elevationId], [150, 1, Date.UTC(2026, 11, 22, 21, 26, 30), 1]);
    pipeline.dispose();
});

test('velocity is drawn from the same sweeps whether plain, dealiased or as shear', async () => {
    const files = miami();
    const volumes = await listTdwrVolumes('TMIA', NOW, 30, { fetcher: bucket(files), limits });
    // With Dealias off the map prefers Level II, which a TDWR does not have: its volumes stay as they are.
    assert.deepEqual(preferLevelTwo(volumes), volumes);
    const scan = scansOf(volumes, 'VEL', 1)[1];
    const jobs = [];
    const pipeline = new NexradFramePipeline({ workerCount: 1, createWorker: () => ({ postMessage: (m) => { if (m.job) jobs.push(m.job); }, terminate() {}, onmessage: null, onerror: null }) });
    const read = async (derive) => {
        const messages = [];
        await runNexradJob({ ...jobs[0], derive }, { fetcher: bucket(files), signal: new AbortController().signal, post: (m) => messages.push(m) });
        return messages.find((m) => m.type === 'revision').field;
    };
    pipeline.request({ site: 'TMIA', volume: volumes[0], moment: 'VEL', derive: 'dealias', angle: 1, scan, priority: 0 }, {});
    assert.equal(jobs[0].derive, 'dealias');
    assert.equal(jobs[0].source.kind, 'level3-product');
    const plain = await read(undefined);
    const dealiased = await read('dealias');
    assert.deepEqual(dealiased.data, plain.data, 'the published velocity is already dealiased');
    const shear = await read('shear');
    assert.deepEqual([shear.rows, shear.gates, shear.scanTimeMs], [plain.rows, plain.gates, Date.UTC(2026, 11, 22, 21, 26, 30)]);
    assert.notDeepEqual(shear.data, plain.data);
    assert.notEqual(frameMoment('VEL', 'shear'), frameMoment('VEL', 'dealias'));
    pipeline.dispose();
});

test('a station offers only what its radar carries', () => {
    assert.deepEqual(stationProducts('TOKC'), ['DBZH', 'DBZHL', 'VRADH']);
    assert.equal(stationProducts('KTLX').length, 6);
    for (const product of ['RHOHV', 'ZDR', 'nonsense']) assert.ok(!isStationProduct('TOKC', product), product);
    assert.ok(isStationProduct('TOKC', 'DBZHL') && isStationProduct('KTLX', 'RHOHV') && !isStationProduct('KTLX', 'DBZHL'));
    for (const product of ['VRADH', 'SRV', 'AZSHR']) assert.ok(isStationProduct('TOKC', product) && isStationProduct('KTLX', product), `${product} is computed from velocity, which both carry`);
    assert.deepEqual([nexradMomentOf('DBZHL'), nexradColorProduct('DBZHL'), nexradMomentOf('VRADH')], [TDWR_LONG_RANGE_MOMENT, 'DBZH', 'VEL']);
    const reflectivity = { name: 'NWS Reflectivity', type: 'NWS_Reflectivity' };
    assert.equal(resolveNexradColormap('DBZHL', [reflectivity]), reflectivity);
});

test('a TDWR badge waits until it covers no other, and the open station always shows', () => {
    const okc = TDWR_STATIONS.filter((s) => s.id === 'TOKC');
    const ktlx = [radarStationOf('KTLX')];
    assert.deepEqual(tdwrSitesWithRoom(okc, ktlx, 6, null), []);
    assert.deepEqual(tdwrSitesWithRoom(okc, ktlx, 9, null), okc);
    assert.deepEqual(tdwrSitesWithRoom(okc, [], 6, null), okc);
    assert.deepEqual(tdwrSitesWithRoom(okc, ktlx, 6, 'TOKC'), okc);
    assert.deepEqual(tdwrSitesWithRoom(TDWR_STATIONS, [], 3, null), []);
    assert.equal(tdwrSitesWithRoom(TDWR_STATIONS, [], 10, null).length, TDWR_STATIONS.length);
});

test('the TDWR row is its own switch with its own opacity', () => {
    const calls = [];
    const layerState = { showTdwrRadar: true, toggleTdwrRadar: () => calls.push('toggle'), tdwrOpacity: 0.4, setTdwrOpacity: (v) => calls.push(v), showNexradRadar: false };
    const row = toggleBinding({ id: 'tdwr_station_radar', label: 't', category: 'radar', searchText: '' }, { layerState, activeLayers: {}, onLayerToggle() {}, onOpacityChange() {}, radarSource: 'nexrad' });
    row.toggle();
    row.opacity.set(0.6);
    assert.deepEqual([row.on, row.opacity.value, calls], [true, 0.4, ['toggle', 0.6]]);
});
