import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import JSZip from 'jszip';
import { NextRequest } from 'next/server.js';

import { GET as wpcMpd } from '../src/app/api/wpc/mpd/route.ts';
import { GET as metar } from '../src/app/api/metar/route.ts';
import { GET as tvs } from '../src/app/api/nexrad/tvs/[site]/route.ts';
import { safeHttpUrl } from '../src/utils/helpers/html.ts';
import { html, json, stubFetch } from './helpers/fetchStub.mjs';

// What the feed routes make of their upstream answers: WPC MPD KMZ files, AWC METAR hours, and the
// TGFTP TVS folder listing.

const quiet = t => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
};

// --- /api/wpc/mpd -----------------------------------------------------------------------------

const LISTING_URL = 'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd.php';
const kmzUrl = n => `https://www.wpc.ncep.noaa.gov/kml/mpd/MPD_${n}_final.kmz`;

const row = (key, value) => `<tr><td>${key}</td><td>${value}</td></tr>`;
const ring = points => points.map(([lon, lat]) => `${lon},${lat},0`).join(' ');
const polygon = (outer, inner) =>
  `<Polygon><outerBoundaryIs><LinearRing><coordinates>${ring(outer)}</coordinates></LinearRing></outerBoundaryIs>${
    inner ? `<innerBoundaryIs><LinearRing><coordinates>${ring(inner)}</coordinates></LinearRing></innerBoundaryIs>` : ''
  }</Polygon>`;
const placemark = (rows, geometry) =>
  `<?xml version="1.0"?><kml><Document><Placemark><description><![CDATA[<table>${rows.join('')}</table>]]></description>${geometry}</Placemark></Document></kml>`;
async function kmz(kml, name = 'doc.kml') {
  const zip = new JSZip();
  zip.file(name, kml);
  return new Response(await zip.generateAsync({ type: 'uint8array' }), { status: 200 });
}

const SQUARE = [[-97, 35], [-96, 35], [-96, 36], [-97, 36]];
const HOLE = [[-96.8, 35.2], [-96.2, 35.2], [-96.2, 35.8], [-96.8, 35.8], [-96.8, 35.2]];

test('wpc mpd: a KMZ placemark becomes a feature with closed rings, holes and the table\'s fields', async () => {
  const kml = placemark([
    row('MPDNumber', '412'),
    row('MPD', '<a href="/metwatch/metwatch_mpd_multi.php?md=412">Link</a>'),
    row('ValidStart', '202612011200'),
    row('ValidEndTi', '202612011800'),
    row('IssueTime', '1158 AM EST'),
    row('Forecaster', 'Smith &amp; Jones'),
    row('MPDType', 'Flash<br/>Flooding likely'),
    row('WFO', 'OUN'),
  ], polygon(SQUARE, HOLE));
  stubFetch(url => (url === LISTING_URL ? html('<a href="metwatch_mpd_multi.php?md=412">412</a>') : kmz(kml)));
  const response = await wpcMpd();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'public, s-maxage=300, stale-while-revalidate=600');
  const { features } = await response.json();
  assert.equal(features.length, 1);
  const [feature] = features;
  assert.equal(feature.id, 'wpc-mpd-0412');
  assert.equal(feature.geometry.type, 'Polygon');
  const [outer, inner] = feature.geometry.coordinates;
  assert.deepEqual(outer, [...SQUARE, SQUARE[0]], 'an open ring is closed');
  assert.deepEqual(inner, HOLE);
  assert.equal(feature.properties.name, 'WPC MPD #0412');
  assert.equal(feature.properties.discussionUrl, 'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd_multi.php?md=412');
  assert.equal(feature.properties.forecaster, 'Smith & Jones');
  assert.equal(feature.properties.mpdType, 'Flash Flooding likely');
  assert.equal(feature.properties.validEnd, '202612011800');
  assert.equal(feature.properties.rfc, null);
});

test('wpc mpd: several polygons become a MultiPolygon, and the number falls back to the discussion link', async () => {
  const second = SQUARE.map(([lon, lat]) => [lon + 5, lat]);
  const kml = placemark(
    [row('MPD', '<a href=\'https://www.wpc.ncep.noaa.gov/archives/metwatch/2026/mcd0850.html\'>x</a>')],
    `<MultiGeometry>${polygon(SQUARE)}${polygon(second)}${polygon([[-90, 30], [-89, 30]])}</MultiGeometry>`,
  );
  stubFetch(url => (url === LISTING_URL ? html('md: metwatch_mpd_multi.php?md=850') : kmz(kml)));
  const [feature] = (await (await wpcMpd()).json()).features;
  assert.equal(feature.id, 'wpc-mpd-0850');
  assert.equal(feature.geometry.type, 'MultiPolygon');
  assert.equal(feature.geometry.coordinates.length, 2, 'a ring with too few points is dropped');
});

test('wpc mpd: a javascript: discussion link is passed on as WPC wrote it, and the map\'s link check refuses it', async () => {
  const kml = placemark([row('MPDNumber', '9'), row('MPD', '<a href="javascript:alert(1)">x</a>')], polygon(SQUARE));
  stubFetch(url => (url === LISTING_URL ? html('metwatch_mpd_multi.php?md=9') : kmz(kml)));
  const [feature] = (await (await wpcMpd()).json()).features;
  assert.equal(feature.properties.discussionUrl, 'javascript:alert(1)');
  assert.equal(safeHttpUrl(feature.properties.discussionUrl), null);
});

test('wpc mpd: broken KMZ files are skipped and a failed listing is an empty collection', async t => {
  quiet(t);
  const good = placemark([row('MPDNumber', '1')], polygon(SQUARE));
  stubFetch(async url => {
    if (url === LISTING_URL) return html(['1', '2', '3', '4', '5', '6'].map(n => `metwatch_mpd_multi.php?md=${n}`).join(' '));
    if (url === kmzUrl('0001')) return kmz(good);
    if (url === kmzUrl('0002')) return new Response('not a zip', { status: 200 });
    if (url === kmzUrl('0003')) return kmz('<kml/>', 'notes.txt');
    if (url === kmzUrl('0004')) return kmz('<kml><Document/></kml>');
    if (url === kmzUrl('0005')) return kmz(placemark([row('MPDNumber', '5')], ''));
    return new Response('', { status: 404 });
  });
  const { features } = await (await wpcMpd()).json();
  assert.deepEqual(features.map(f => f.id), ['wpc-mpd-0001']);

  stubFetch(() => new Response('', { status: 503 }));
  assert.deepEqual(await (await wpcMpd()).json(), { type: 'FeatureCollection', features: [] });

  stubFetch(() => { throw new Error('network down'); });
  const failed = await wpcMpd();
  assert.equal(failed.status, 200);
  assert.deepEqual(await failed.json(), { type: 'FeatureCollection', features: [] });
  assert.match(failed.headers.get('cache-control'), /max-age=|no-store|s-maxage=/);
});

// --- /api/metar -------------------------------------------------------------------------------

const STATION_URL = 'https://aviationweather.gov/data/cache/metars.cache.csv.gz';
const STATIONS = ['KOKC', 'KTUL', 'KDFW'];
const stationCsv = () => gzipSync([
  'raw_text,station_id,observation_time,latitude,longitude,rest',
  '"KOKC 011153Z",KOKC,2026-12-01T11:53:00Z,35.39,-97.60,x',
  '"KTUL 011153Z",KTUL,2026-12-01T11:53:00Z,36.20,-95.89,x',
  '"KDFW 011153Z",KDFW,2026-12-01T11:53:00Z,32.90,-97.04,x',
  '"PANC 011153Z",PANC,2026-12-01T11:53:00Z,61.17,-150.0,x',
  '"KXXX 011153Z",KXXX,2026-12-01T11:53:00Z,10.0,-150.0,x',
].join('\n'));
const hourIso = hoursAgo => new Date(Math.floor(Date.now() / 3_600_000 - hoursAgo) * 3_600_000).toISOString().replace('.000Z', 'Z');
const reports = (iso) => {
  const top = Date.parse(iso) / 1000;
  return STATIONS.flatMap((icaoId, i) => [
    { icaoId, obsTime: top - 600 - i, lat: 35, lon: -97, temp: 10 + i, rawOb: `${icaoId} newer` },
    { icaoId, obsTime: top - 3000, lat: 35, lon: -97, temp: 0, rawOb: `${icaoId} older` },
    { icaoId, obsTime: top + 60, lat: 35, lon: -97, temp: 99, rawOb: `${icaoId} after the hour` },
  ]);
};
const askMetar = time => metar(new NextRequest(`https://edgewarn.test/api/metar?time=${encodeURIComponent(time)}`));

test('metar: an hour is read once for the CONUS stations, newest report per station, then served from memory', async () => {
  const iso = hourIso(5);
  const calls = stubFetch(url => {
    if (url === STATION_URL) return new Response(stationCsv());
    const asked = new URL(url);
    assert.equal(asked.origin + asked.pathname, 'https://aviationweather.gov/api/data/metar');
    assert.deepEqual(asked.searchParams.get('ids').split(','), STATIONS);
    assert.equal(asked.searchParams.get('date'), iso);
    return json(reports(iso));
  });
  const first = await askMetar(iso);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'public, s-maxage=21600, max-age=3600');
  const entries = await first.json();
  assert.equal(entries.length, 3);
  // The newest report at or before the hour wins; one after the hour is left out.
  assert.deepEqual(entries.map(e => [e.station, e.temperature]).sort(), [['KDFW', '12'], ['KOKC', '10'], ['KTUL', '11']]);
  assert.equal(calls.length, 2);

  assert.deepEqual(await (await askMetar(iso)).json(), entries);
  assert.equal(calls.length, 2, 'the second ask is answered from memory');
});

test('metar: when AWC fails, an hour read in the last two hours is served instead, marked and uncached', async t => {
  quiet(t);
  const earlier = hourIso(9);
  stubFetch(url => (url === STATION_URL ? new Response(stationCsv()) : json(reports(earlier))));
  assert.equal((await askMetar(earlier)).status, 200);

  stubFetch(() => new Response('throttled', { status: 403 }));
  const fallback = await askMetar(hourIso(8));
  assert.equal(fallback.status, 200);
  assert.equal(fallback.headers.get('x-metar-fallback-hour'), earlier);
  assert.equal(fallback.headers.get('cache-control'), 'no-store');

  // Three hours on is past the fallback window, and an hour before the cached one cannot use it.
  assert.equal((await askMetar(hourIso(6))).status, 502);
  assert.equal((await askMetar(hourIso(10))).status, 502);
});

test('metar: a full page of rows is split and asked again, so no station is cut off', async () => {
  const iso = hourIso(20);
  const asked = [];
  stubFetch(url => {
    if (url === STATION_URL) return new Response(stationCsv());
    const ids = new URL(url).searchParams.get('ids').split(',');
    asked.push(ids.join(','));
    const rows = ids.flatMap(icaoId => Array.from({ length: ids.length > 1 ? 200 : 2 }, (_, i) => ({ icaoId, obsTime: Date.parse(iso) / 1000 - 60 - i, lat: 35, lon: -97 })));
    return json(rows);
  });
  const entries = await (await askMetar(iso)).json();
  assert.equal(entries.length, 3);
  assert.deepEqual(asked, ['KOKC,KTUL,KDFW', 'KOKC,KTUL', 'KDFW', 'KOKC', 'KTUL']);
});

// --- /api/nexrad/tvs/[site] -------------------------------------------------------------------

const TVS_BASE = 'https://tgftp.nws.noaa.gov/SL.us008001/DF.of/DC.radar/DS.61tvs/SI.kfws';
const listingRow = (name, stamp) => `<tr><td><a href="${name}">${name}</a></td><td align="right">${stamp}</td></tr>`;

test('tvs: only the numbered products in the listing are fetched, all from the station\'s folder', async () => {
  const listing = [
    listingRow('sn.0001', '01-Dec-2026 12:00'),
    listingRow('sn.0002', '01-Dec-2026 12:05'),
    listingRow('sn.last', '01-Dec-2026 12:05'),
    listingRow('../../etc/passwd', '01-Dec-2026 12:05'),
    listingRow('https://evil.example/sn.0003', '01-Dec-2026 12:05'),
    listingRow('sn.12345', '01-Dec-2026 12:05'),
  ].join('');
  const calls = stubFetch(url => (url === `${TVS_BASE}/` ? html(listing) : new Response(new Uint8Array(8))));
  const response = await tvs(new Request('https://edgewarn.test/'), { params: Promise.resolve({ site: 'KFWS' }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { detections: [] });
  assert.deepEqual(calls.map(c => c.url).sort(), [`${TVS_BASE}/`, `${TVS_BASE}/sn.0001`, `${TVS_BASE}/sn.0002`, `${TVS_BASE}/sn.last`]);
  assert.equal(response.headers.get('cache-control'), 'public, s-maxage=60, max-age=30');

  // Unchanged files are not fetched again.
  await tvs(new Request('https://edgewarn.test/'), { params: Promise.resolve({ site: 'kfws' }) });
  assert.equal(calls.length, 5);
});

test('tvs: a failed listing is a 502, and a failed product file is skipped', async t => {
  quiet(t);
  stubFetch(() => new Response('', { status: 500 }));
  assert.equal((await tvs(new Request('https://edgewarn.test/'), { params: Promise.resolve({ site: 'KAMA' }) })).status, 502);
  stubFetch(url => (url.endsWith('/') ? html(listingRow('sn.0007', '01-Dec-2026 12:00')) : new Response('', { status: 500 })));
  const response = await tvs(new Request('https://edgewarn.test/'), { params: Promise.resolve({ site: 'KAMA' }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { detections: [] });
});
