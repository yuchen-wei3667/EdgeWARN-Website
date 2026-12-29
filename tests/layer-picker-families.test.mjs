import test from 'node:test';
import assert from 'node:assert/strict';
import { MRMS_PRODUCTS, resolveMrmsId } from '@edgewarn/web-utils/mrms';
import { GOES_PRODUCTS, GOES_RGB_PRODUCTS } from '@edgewarn/web-utils/goes';
import { buildLayerFamilies } from '../src/components/UI/Panels/layerPicker/buildLayerFamilies.ts';
import { buildLayerSearchIndex, searchLayerSections } from '../src/components/UI/Panels/layerPicker/layerSearch.ts';

const isMrmsProduct = (id) => resolveMrmsId(id) !== null;
const isGoesProduct = (id) => GOES_PRODUCTS.includes(id) || GOES_RGB_PRODUCTS.includes(id);
const mrms = MRMS_PRODUCTS.filter((p) => p.available);
const base = { products: [...mrms.map((p) => p.id), ...GOES_PRODUCTS, ...GOES_RGB_PRODUCTS], isMrmsProduct, isGoesProduct };
const sections = (input = base) => buildLayerFamilies(input);
const families = (input) => sections(input).flatMap((s) => s.families);
const byId = (input) => Object.fromEntries(families(input).map((f) => [f.id, f]));

test('categories follow LAYER_CATEGORIES order and skip empty ones', () => {
    const ids = sections().map((s) => s.category);
    assert.deepEqual(ids, ['radar', 'satellite', 'edgewarn', 'hazards', 'precipitation', 'forecasts', 'observations', 'winter']);
});

test('rain, environment and data quality leave the radar tab', () => {
    const rows = byId(base);
    for (const id of ['mrms:precip', 'mrms:qpe', 'mrms:flash']) assert.equal(rows[id].category, 'precipitation', id);
    for (const id of ['mrms:environment', 'mrms:quality']) assert.equal(rows[id].category, 'observations', id);
    for (const id of ['mrms:reflectivity', 'mrms:hail', 'mrms:rotation', 'mrms:MergedReflectivityQC']) {
        assert.equal(rows[id].category, 'radar', id);
    }
    // Only the radar tab mixes sources, so only there does the row name keep its MRMS prefix.
    assert.equal(rows['mrms:qpe'].name, 'QPE');
    assert.equal(rows['mrms:reflectivity'].name, 'MRMS reflectivity');
});

test('every independent layer lands in its hazard, precipitation or analysis tab', () => {
    const singles = Object.fromEntries(sections().flatMap((s) => s.singles).map((item) => [item.id, item.category]));
    for (const id of ['storm_cells', 'stormprob']) assert.equal(singles[id], 'edgewarn', id);
    for (const id of ['nws_alerts', 'river_stages', 'lsr', 'spc_storm_reports', 'mcd', 'wpc_mpd']) assert.equal(singles[id], 'hazards', id);
    assert.equal(singles.cocorahs, 'precipitation');
    assert.equal(singles.station_plots, 'observations');
    assert.equal(singles.gibs_sst, 'observations', 'sea surface temperature');
    assert.equal(singles.usgs_gauges, 'observations', 'USGS gauges');
    assert.equal(singles.nexrad_station_radar, 'radar');
    assert.deepEqual(sections()[0].singles.slice(-2).map((row) => row.id), ['nexrad_station_radar', 'tdwr_station_radar'], 'both station networks stay in Radar');
});

test('a missing MRMS product hides its chip, and an empty group hides its row', () => {
    const without = base.products.filter((id) => id !== 'MESH_00.50');
    assert.ok(byId(base)['mrms:hail'].products.some((p) => p.id === 'MESH_00.50'));
    assert.ok(!byId({ ...base, products: without })['mrms:hail'].products.some((p) => p.id === 'MESH_00.50'));
    const noRotation = base.products.filter((id) => !mrms.find((p) => p.id === id && p.group === 'rotation'));
    assert.equal(byId({ ...base, products: noRotation })['mrms:rotation'], undefined);
});

test('no MRMS rows when the connection listed no MRMS products', () => {
    const rows = families({ ...base, products: [...GOES_PRODUCTS] });
    assert.ok(rows.every((row) => row.source !== 'mrms'));
});

test('model fields are not in the layer picker (they live in the Models window)', () => {
    assert.ok(!sections().some((s) => s.category === 'models'));
    assert.ok(families().every((row) => !/rap|hrrr|model/i.test(row.id)));
});

test('3D MRMS products become one row of heights, lowest first', () => {
    const row = byId(base)['mrms:MergedReflectivityQC'];
    assert.equal(row.products.length, 33);
    const heights = row.products.map((p) => parseFloat(p.shortLabel));
    assert.deepEqual(heights, [...heights].sort((a, b) => a - b));
});

test('day families run D1 to Dn', () => {
    const rows = byId(base);
    for (const id of ['spc', 'ero', 'wssi', 'snow', 'ice']) assert.equal(rows[id].control, 'day');
    assert.deepEqual(rows.spc.products.map((p) => p.shortLabel), ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8']);
    assert.equal(rows.ero.products.length, 5);
    assert.equal(rows.wssi.products.length, 3);
    assert.equal(rows.spc.products[0].id, 'spc_day1');
});

test('every GOES row is found by satellite', () => {
    const all = sections();
    for (const query of ['goes-west', 'goes-east', 'pacus']) {
        const found = searchLayerSections(all, buildLayerSearchIndex(all), query).flatMap((s) => s.rows);
        assert.deepEqual(found.map((r) => r.family.id), ['goes:rgb', 'goes:visible', 'goes:infrared'], query);
    }
});

test('GOES bands are split into three rows and chips use readable names', () => {
    const rows = byId(base);
    assert.equal(rows['goes:rgb'].products.length, 6);
    assert.equal(rows['goes:visible'].products[0].shortLabel, 'Visible Blue');
    assert.equal(rows['goes:infrared'].products.at(-1).shortLabel, 'Carbon Dioxide');
});

test('every product appears in exactly one family and chips are unique within a row', () => {
    const seen = new Set();
    for (const row of families(base)) {
        const shorts = row.products.map((p) => p.shortLabel);
        assert.equal(new Set(shorts).size, shorts.length, `${row.id} has repeated chips`);
        for (const product of row.products) {
            assert.ok(!seen.has(product.id), `${product.id} is in two rows`);
            seen.add(product.id);
        }
    }
    for (const product of mrms) assert.ok(seen.has(product.id), `${product.id} has no row`);
});

test('independent layers are single rows with search text', () => {
    const singles = sections().flatMap((s) => s.singles);
    for (const id of ['nws_alerts', 'storm_cells', 'station_plots', 'nexrad_station_radar', 'nohrsc_depth', 'gibs_sst', 'usgs_gauges']) {
        assert.ok(singles.some((s) => s.id === id), id);
    }
});

test('search matches product codes, family names and categories, and every word must match', () => {
    const all = sections();
    const index = buildLayerSearchIndex(all);
    const rowsFor = (query) => (searchLayerSections(all, index, query) ?? []).flatMap((s) => s.rows);
    const row = (query, id) => rowsFor(query).find((r) => r.family.id === id);
    assert.ok(row('c13', 'goes:infrared'));
    assert.deepEqual(row('c13', 'goes:infrared').chips.map((p) => p.id), ['GOES_ABI_C13_BrightnessTemp'], 'a band code leaves its own chip');
    assert.ok(row('mesh', 'mrms:hail').chips.every((p) => /MESH/.test(p.id)), 'a product code leaves only its chips');
    assert.equal(row('radar hail', 'mrms:hail').chips.length, row('radar hail', 'mrms:hail').family.products.length, 'a family name keeps every chip');
    assert.equal(rowsFor('hail zzz').length, 0);
    assert.equal(searchLayerSections(all, index, ''), null, 'an empty box shows the picker as it was');
});

test('category aliases keep search working after a tab is renamed', () => {
    const all = sections();
    const index = buildLayerSearchIndex(all);
    const ids = (query) => (searchLayerSections(all, index, query) ?? []).flatMap((s) => [...s.rows.map((r) => r.family.id), ...s.singles.map((i) => i.id)]);
    assert.ok(ids('rain').includes('mrms:qpe'), 'rain finds QPE');
    assert.ok(ids('analysis').includes('mrms:quality') || ids('mrms').includes('mrms:quality'));
    assert.ok(ids('flash flood').includes('mrms:flash'));
    assert.ok(ids('warning').includes('nws_alerts'), 'warning still finds NWS Alerts');
});

test('search finds word prefixes and registry names, and ranks the best match first', () => {
    const all = sections();
    const index = buildLayerSearchIndex(all);
    const found = (query) => searchLayerSections(all, index, query) ?? [];
    assert.ok(found('refl').some((s) => s.rows.some((r) => r.family.id === 'mrms:reflectivity')), 'a prefix matches');
    assert.equal(found('aviation')[0].ranked[0].id, 'station_plots', 'the station plot row carries its source, the Aviation Weather Center');
    assert.ok(found('nssl').some((s) => s.rows.some((r) => r.family.source === 'mrms')), "MRMS rows carry their provider");
    const metar = found('metar').find((s) => s.category === 'observations');
    assert.ok(metar.singles.some((item) => item.id === 'station_plots'), 'a METAR search finds station plots');
    const spc = found('spc day 1');
    assert.equal(spc[0].ranked[0].family.id, 'spc');
    assert.deepEqual(spc[0].ranked[0].chips.map((p) => p.id), ['spc_day1']);
});

test('var: filters by variable', () => {
    const all = sections();
    const index = buildLayerSearchIndex(all);
    const found = searchLayerSections(all, index, 'var:"water vapor"');
    assert.deepEqual(found.map((s) => s.category), ['satellite']);
    assert.ok(found[0].rows.every((r) => r.chips.every((p) => /water vapor/i.test(p.label))));
    assert.ok(searchLayerSections(all, index, 'var:hail').flatMap((s) => s.rows).every((r) => r.family.id === 'mrms:hail'));
});
