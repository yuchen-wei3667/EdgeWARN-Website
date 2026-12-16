import assert from 'node:assert/strict';
import test from 'node:test';
import { followsNewestFrame } from '../src/components/Map/ui/timeline/timelineModel.ts';
import { urlViewKey } from '../src/components/Map/url/mapUrlState.ts';

const previous = { count: 10, newest: '20261122-120000' };
const base = { enabled: true, playing: false, cursorIndex: 9, previous, newest: '20261122-120200' };

test('Jump to latest follows a new frame when the cursor was on the newest one', () => {
    assert.equal(followsNewestFrame(base), true);
});

test('a frame opened from a link, paused on or scrubbed to stays put when a new frame arrives', () => {
    assert.equal(followsNewestFrame({ ...base, cursorIndex: 4 }), false);
    assert.equal(followsNewestFrame({ ...base, cursorIndex: 0 }), false);
});

test('no follow while playing, with the setting off, on a forecast hour, or without a newer frame', () => {
    assert.equal(followsNewestFrame({ ...base, playing: true }), false);
    assert.equal(followsNewestFrame({ ...base, enabled: false }), false);
    assert.equal(followsNewestFrame({ ...base, cursorIndex: 12 }), false);
    assert.equal(followsNewestFrame({ ...base, newest: previous.newest }), false);
    assert.equal(followsNewestFrame({ ...base, previous: { count: 0, newest: null } }), false);
});

test('a resize that leaves the camera where it opened is not a move for the address', () => {
    const opened = { lat: 39.8283, lon: -98.5795, zoom: 4 };
    assert.equal(urlViewKey({ lat: opened.lat + 1e-9, lon: opened.lon - 1e-9, zoom: opened.zoom + 1e-6 }), urlViewKey(opened));
    assert.notEqual(urlViewKey({ ...opened, lat: opened.lat + 0.01 }), urlViewKey(opened));
});
