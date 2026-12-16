import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DWELL_TICKS,
  PLAY_LABELS,
  localClock,
  localValidTime,
  nearestIndex,
  nextPlaybackIndex,
  playState,
  projectMomentum,
  railLabel,
  relativeLabel,
  releaseVelocity,
  rubberband,
  spacedLabels,
} from '../src/components/Map/ui/mobile/timeline.ts';

const pad = n => String(n).padStart(2, '0');
const ts = (h, m, s = 0) => `20261004-${pad(h)}${pad(m)}${pad(s)}`;
const chicago = { timeZone: 'America/Chicago', locale: 'en-US' };

test('relativeLabel names the latest observed frame and counts minutes and hours back from it', () => {
  const latest = ts(21, 14);
  assert.equal(relativeLabel(latest, latest), 'Latest');
  assert.equal(relativeLabel(ts(21, 12), latest), '2 min ago');
  assert.equal(relativeLabel(ts(20, 16), latest), '58 min ago');
  assert.equal(relativeLabel(ts(20, 10), latest), '1 hr 4 min ago');
  assert.equal(relativeLabel(ts(19, 14), latest), '2 hr ago');
});

test('relativeLabel uses the timestamps, not the frame spacing', () => {
  const latest = ts(21, 14, 30);
  assert.equal(relativeLabel(ts(21, 7, 30), latest), '7 min ago');
  assert.equal(relativeLabel(ts(21, 14, 10), latest), '1 min ago');
});

test('forecast frames read forward from the latest observed frame, not back from the last forecast hour', () => {
  const latestObserved = ts(15, 18);
  assert.equal(relativeLabel(ts(16, 0), latestObserved), '+42 min');
  assert.equal(relativeLabel(ts(18, 18), latestObserved), '+3 hr');
  assert.equal(relativeLabel(ts(15, 10), latestObserved), '8 min ago');
});

test('the phone clock is local time with its zone', () => {
  assert.deepEqual(localClock('20261114-151800', chicago), { time: '9:18', zone: 'AM CST' });
  assert.deepEqual(localClock(null, chicago), { time: '--:--', zone: '' });
  assert.equal(localValidTime(Date.UTC(2026, 10, 14, 16, 0), chicago), '10:00 AM CST');
});

test('rail labels: clock time for observed frames, the hour for forecast ones', () => {
  assert.equal(railLabel(Date.UTC(2026, 10, 14, 15, 10), false, chicago), '9:10');
  assert.equal(railLabel(Date.UTC(2026, 10, 14, 16, 0), true, chicago), '10 AM');
});

test('spacedLabels keeps a label only when it clears the last kept one', () => {
  const xs = [0, 20, 40, 60, 80, 100, 140].map((x, index) => ({ index, x }));
  assert.deepEqual(spacedLabels(xs, 56), [0, 3, 6]);
  assert.deepEqual(spacedLabels(xs, 10), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(spacedLabels([], 56), []);
});

test('the play button has three states, and Loading is its own', () => {
  assert.equal(playState(false, false), 'play');
  assert.equal(playState(false, true), 'loading');
  assert.equal(playState(true, true), 'loading');
  assert.equal(playState(true, false), 'pause');
  assert.equal(PLAY_LABELS.loading, 'Loading frames, tap to cancel');
});

test('a flick projects forward, resists past an edge, and a resting finger has no velocity', () => {
  assert.ok(projectMomentum(1000) > 100);
  assert.equal(projectMomentum(0), 0);
  assert.ok(rubberband(200, 300) < 200);
  assert.ok(rubberband(400, 300) > rubberband(200, 300));
  assert.equal(rubberband(50, 0), 0);
  const samples = [{ at: 0, t: 0 }, { at: 50, t: 50 }];
  assert.equal(releaseVelocity(samples, 60), 1000);
  assert.equal(releaseVelocity(samples, 400), 0);
  assert.equal(nearestIndex([0, 10, 20, 30], 16), 2);
});

test('nextPlaybackIndex advances, holds on the latest frame, then wraps', () => {
  let state = { index: 27, dwell: 0 };
  const seen = [];
  for (let tick = 0; tick < 2 + DWELL_TICKS + 1; tick += 1) {
    state = nextPlaybackIndex(state.index, 30, state.dwell);
    seen.push(state.index);
  }
  assert.deepEqual(seen, [28, 29, ...Array(DWELL_TICKS - 1).fill(29), 0, 1]);
  assert.deepEqual(nextPlaybackIndex(0, 0, 0), { index: 0, dwell: 0 });
});
