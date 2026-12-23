import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveSector, offscreenNotice, sectorOptions, sectorStatus } from '../src/components/Map/layers/goes/goesSectorModel.ts';
import { GOES_REGION_COUNT, regionName } from '../src/components/Map/layers/goes/goesRegions.ts';
import { goesSectorStore } from '../src/components/Map/layers/goes/goesSectorStore.ts';
import { LAYER_CONFIGS } from '../src/components/UI/Panels/mapSettingsConfig.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = Date.UTC(2026, 9, 11, 12, 10);

test('option text before any listing, while live, and when paused', () => {
    assert.deepEqual(sectorOptions('east', {}).map((o) => o.label), ['CONUS · every 5 min', 'Full Disk · every 10 min', 'Mesoscale 1 · every 1 min', 'Mesoscale 2 · every 1 min']);
    const live = {
        M1: sectorStatus('20261011-120926', NOW, 'Mid-Atlantic coast'),
        M2: sectorStatus('20261011-120956', NOW, null),
    };
    assert.deepEqual(sectorOptions('east', live).map((o) => [o.label, o.disabled]), [
        ['CONUS · every 5 min', false],
        ['Full Disk · every 10 min', false],
        ['Mesoscale 1 · every 1 min · Mid-Atlantic coast', false],
        ['Mesoscale 2 · every 1 min', false], // no region fits: the location is left out
    ]);
    const paused = { ...live, M2: sectorStatus('20261011-115900', NOW, 'Carolinas and Georgia') };
    assert.deepEqual(sectorOptions('east', paused)[3], { id: 'M2', label: 'Mesoscale 2 · paused, no scans in 10 min', disabled: true });
    assert.equal(sectorStatus(null, NOW, null).paused, false, 'no listing yet is not paused');
});

test('GOES-West\'s CONUS products are named for what they cover', () => {
    assert.deepEqual(sectorOptions('west', { M2: sectorStatus('20261011-120956', NOW, 'Gulf of Alaska') }).map((o) => o.label), [
        'PACUS · every 5 min · Pacific U.S.', 'Full Disk · every 10 min', 'Mesoscale 1 · every 1 min', 'Mesoscale 2 · every 1 min · Gulf of Alaska',
    ]);
    const ring = [[-184, 53], [-90, 53], [-114, 15], [-160, 15], [-184, 53]].map(([lon, lat]) => ({ lon, lat }));
    const newYork = { west: -78, east: -70, south: 38, north: 43 };
    assert.equal(offscreenNotice('west', 'C', { satellite: 'west', sector: 'C', ring }, newYork), 'PACUS is outside this view');
});

test('a paused selection falls back to CONUS', () => {
    const status = { M1: sectorStatus('20261011-115000', NOW, null), M2: sectorStatus('20261011-120956', NOW, null) };
    assert.equal(effectiveSector('M1', status), 'C');
    assert.equal(effectiveSector('M2', status), 'M2');
    assert.equal(effectiveSector('C', status), 'C');
    assert.equal(effectiveSector('F', status), 'F', 'full disk is never paused');
});

test('the off-screen notice follows the footprint and the view', () => {
    const box = [[-81.8, 45.7], [-69.5, 45.7], [-69.5, 32.3], [-81.8, 32.3], [-81.8, 45.7]].map(([lon, lat]) => ({ lon, lat }));
    const national = { west: -128, east: -62, south: 16, north: 56 }, plains = { west: -110, east: -88, south: 24, north: 40 };
    assert.equal(offscreenNotice('east', 'M1', { satellite: 'east', sector: 'M1', ring: box }, national), null);
    assert.equal(offscreenNotice('east', 'M1', { satellite: 'east', sector: 'M1', ring: box }, plains), 'Mesoscale 1 is outside this view');
    assert.equal(offscreenNotice('east', 'M2', { satellite: 'east', sector: 'M1', ring: box }, plains), null, 'no notice until the selected sector is drawn');
    assert.equal(offscreenNotice('west', 'M1', { satellite: 'east', sector: 'M1', ring: box }, plains), null, 'nor until the selected satellite is');
    assert.equal(offscreenNotice('east', 'M1', null, plains), null);
});

test('region names cover the mockup boxes and stay quiet elsewhere', () => {
    assert.equal(regionName(-75.0, 38.5), 'Mid-Atlantic coast');
    assert.equal(regionName(-80.4, 33.5), 'Carolinas and Georgia');
    assert.equal(regionName(-97.5, 35.5), 'Southern Plains');
    assert.equal(regionName(-30, 10), null);
    // Boxes GOES-West and GOES-17 really scanned, then both ways of writing a longitude past the antimeridian.
    assert.equal(regionName(-147.8, -9.2), 'South Pacific');
    assert.equal(regionName(-149.1, 52.5), 'Gulf of Alaska');
    assert.equal(regionName(-157.5, 20.8), 'Hawaii');
    assert.equal(regionName(-184, 52), 'Aleutian Islands');
    assert.equal(regionName(176, 52), 'Aleutian Islands');
    assert.ok(GOES_REGION_COUNT >= 40);
});

test('the store fits the camera through the registered map, and ignores repeats', () => {
    goesSectorStore.reset();
    let fitted = null, changes = 0;
    const stop = goesSectorStore.subscribe(() => changes++);
    goesSectorStore.fitTo({ west: 0, south: 0, east: 1, north: 1 });
    goesSectorStore.registerFitter((b) => { fitted = b; });
    goesSectorStore.fitTo({ west: 0, south: 0, east: 1, north: 1 });
    assert.deepEqual(fitted, { west: 0, south: 0, east: 1, north: 1 });
    const s = sectorStatus('20261011-120926', NOW, 'x');
    goesSectorStore.setStatus('east', 'M1', s);
    goesSectorStore.setStatus('east', 'M1', { ...s });
    assert.equal(changes, 1);
    assert.deepEqual(goesSectorStore.getSnapshot().status.west, {}, 'a paused GOES-East sector says nothing about GOES-West\'s');
    stop();
    goesSectorStore.reset();
});

test('search finds the satellite section by sector words', () => {
    for (const word of ['sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus']) {
        const hits = LAYER_CONFIGS.filter((c) => c.id.startsWith('GOES_') && c.searchTerms.some((t) => t.includes(word)));
        assert.equal(hits.length, 22, word); // 16 bands + 6 RGB composites
    }
});

test('the sector control styles use tokens only (no raw sizes or colours outside the token block)', () => {
    const css = read('src/components/Map/ui/GoesSectorControl.module.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const firstRule = css.indexOf('display: flex;');
    const tokens = css.slice(0, firstRule), rules = css.slice(firstRule);
    assert.ok(/--target-min: 2\.75rem/.test(tokens), 'targets are at least --hit tall');
    for (const line of rules.split('\n')) {
        const value = line.split(':').slice(1).join(':');
        if (!value.trim()) continue;
        assert.ok(!/#[0-9a-f]{3,8}\b|\d+(px|rem|em)\b|rgba?\(/i.test(value), `untokenised value: ${line.trim()}`);
    }
    for (const line of tokens.split('\n')) assert.ok(!/\d+px/.test(line) || /hairline|focus-width/.test(line), `px only for hairlines and focus: ${line.trim()}`);
    const tsx = read('src/components/Map/ui/GoesSectorControl.tsx');
    assert.ok(!/style=\{\{/.test(tsx), 'no inline styles');
});

test('the GOES load status styles use tokens only', () => {
    const css = read('src/components/Map/ui/GoesLoadStatus.module.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const firstRule = css.indexOf('display: flex;');
    const rules = css.slice(firstRule);
    for (const line of rules.split('\n')) {
        const value = line.split(':').slice(1).join(':');
        if (!value.trim()) continue;
        assert.ok(!/#[0-9a-f]{3,8}\b|\d+(px|rem|em)\b|rgba?\(/i.test(value), `untokenised value: ${line.trim()}`);
    }
    assert.ok(!/style=\{\{/.test(read('src/components/Map/ui/GoesLoadStatus.tsx')), 'no inline styles');
});
