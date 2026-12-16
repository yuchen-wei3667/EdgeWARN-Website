import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { receivingAnnouncement } from '../src/utils/nexrad/receiving.ts';
import { polarStatus } from '../src/components/Map/ui/radarVolume/volumeStatus.ts';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const state = (kind, text, angle = null) => ({ kind, text, fraction: null, angle });

test('the Receiving card announces states in words, and not each sweep', () => {
    assert.equal(receivingAnnouncement(state('receiving', 'Receiving 1.3°', 1.3)), 'Receiving');
    assert.equal(receivingAnnouncement(state('receiving', 'Receiving 2.4°', 2.4)), 'Receiving');
    assert.equal(receivingAnnouncement(state('receiving', 'Receiving')), 'Receiving');
    assert.equal(receivingAnnouncement(state('idle', 'Up to date')), 'Up to date');
    assert.equal(receivingAnnouncement(state('overdue', 'Waiting for next scan')), 'Waiting for next scan');
    assert.equal(receivingAnnouncement(state('offline', 'Station offline')), 'Station offline');
    assert.equal(receivingAnnouncement(state('error', "Can't reach NOAA")), "Can't reach NOAA");
});

const outside = (nearMi) => ({ verdict: 'outside', nearMi, limitMi: 120 });
const station = { station: { siteId: 'KOKX' }, polar: null, timeNote: null };

test('an out-of-range chip announces a fixed phrase, while its text follows the cursor', () => {
    const near = polarStatus(station, outside(30.4), true, 'line');
    const far = polarStatus(station, outside(31.9), true, 'line');
    assert.equal(near.warn, true);
    assert.equal(near.announce, 'Out of range of KOKX');
    assert.equal(far.announce, near.announce);
    assert.notEqual(near.text, far.text);
});

test('an in-range chip announces nothing', () => {
    const status = polarStatus(station, { verdict: 'inside', nearMi: 10, limitMi: 120 }, true, 'line');
    assert.equal(status.announce, undefined);
});

test('the Receiving card keeps its status region mounted, and drops the old conditional one', () => {
    const source = read('src/components/Map/ui/NexradStationCard.tsx');
    assert.match(source, /<LiveAnnouncer text=\{announcement\} \/>/);
    assert.doesNotMatch(source, /role="status"/);
    assert.doesNotMatch(source, /receivingText && <div[^>]*role/);
});

test('MapLayout passes the Receiving state in words to the card', () => {
    assert.match(read('src/components/Map/MapLayout.tsx'), /announcement=\{nexradScanTrack \? receivingAnnouncement\(nexradScanTrack\.status\) : ''\}/);
});

test('the announcer is a polite, atomic, visually hidden status region', () => {
    const source = read('src/components/Map/a11y/LiveAnnouncer.tsx');
    assert.match(source, /role="status"/);
    assert.match(source, /aria-live="polite"/);
    assert.match(source, /aria-atomic="true"/);
    assert.match(source, /className="sr-only"/);
});

test('both radar views keep an announcer beside the chip', () => {
    for (const path of ['src/components/Map/ui/radarVolume/ProfileView.tsx', 'src/components/Map/ui/radarVolume/VolumeView.tsx']) {
        assert.match(read(path), /<LiveAnnouncer text=\{/, path);
    }
});

test('the toolbox strip has no fan stagger, so keyboard and pointer open it the same way', () => {
    // The fan (and its stagger and source marker) was replaced by the flat strip.
    const source = read('src/components/UI/MapControls/MapToolbox.tsx');
    assert.doesNotMatch(source, /STAGGER_MS|data-source/);
});
