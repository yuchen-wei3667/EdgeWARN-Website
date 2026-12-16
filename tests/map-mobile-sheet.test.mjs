import assert from 'node:assert/strict';
import test from 'node:test';

const { detentOffsets, pickDetent, scrimShare, lockAxis, DRAG_SLOP } = await import('../src/components/Map/ui/mobile/sheet.ts');
const { advanceWarning, initialWarningTrack, mostSevere } = await import('../src/components/Map/ui/mobile/stationWarning.ts');
const { initialPick } = await import('../src/components/Map/utils/mapClickContent.ts');
const { receivedLabel } = await import('../src/components/Map/ui/receivedLabel.ts');

test('the sheet has half and full detents; reduced motion closes in place', () => {
  assert.deepEqual(detentOffsets(800, 844), { closed: 800, half: 378, full: 0 });
  assert.deepEqual(detentOffsets(800, 844, true), { closed: 378, half: 378, full: 0 });
});

test('a release settles on the detent nearest where the flick would stop', () => {
  const offsets = detentOffsets(800, 844);
  assert.equal(pickDetent(390, offsets), 'half');
  assert.equal(pickDetent(60, offsets), 'full');
  assert.equal(pickDetent(700, offsets), 'closed');
  assert.equal(pickDetent(-80, offsets), 'full', 'past the top still lands on full');
});

test('the scrim is off at half and full at the top', () => {
  const offsets = detentOffsets(800, 844);
  assert.equal(scrimShare(offsets.half, offsets), 0);
  assert.equal(scrimShare(offsets.full, offsets), 1);
  assert.equal(scrimShare(offsets.closed, offsets), 0);
  assert.equal(scrimShare(189, offsets), 0.5);
});

test('a drag claims an axis only past the slop, and vertical only when it moved more down than across', () => {
  assert.equal(lockAxis(3, 4), null);
  assert.equal(lockAxis(0, DRAG_SLOP), 'y');
  assert.equal(lockAxis(12, 4), 'x', 'a sideways swipe on the level pills is not a sheet drag');
  assert.equal(lockAxis(4, -12), 'y');
});

const alert = (id, event, severity = 'Severe') => ({ feature: { id, properties: { id, event, severity } }, isCritical: false });

test('a warning in force when the station opens is only a badge', () => {
  const svr = alert('a', 'Severe Thunderstorm Warning');
  const track = initialWarningTrack([svr], true);
  assert.equal(track.flash, null);
  assert.equal(mostSevere([svr]).feature.id, 'a');
});

test('a new critical warning at the location raises the name-only alert; other alerts do not', () => {
  const svr = alert('a', 'Severe Thunderstorm Warning');
  const sps = alert('b', 'Special Weather Statement', 'Moderate');
  const tor = alert('c', 'Tornado Warning', 'Extreme');
  let track = initialWarningTrack([svr], true);
  track = advanceWarning(track, [svr, sps], true);
  assert.equal(track.flash, null, 'a special weather statement raises no alert');
  track = advanceWarning(track, [svr, sps, tor], true);
  assert.equal(track.flash.feature.id, 'c');
  assert.equal(mostSevere(track.alerts).feature.id, 'c', 'the badge follows the most severe');
  track = advanceWarning({ ...track, flash: null }, [svr, sps, tor], true);
  assert.equal(track.flash, null, 'a warning is new only once');
});

test('closing the station forgets what was seen', () => {
  const tor = alert('c', 'Tornado Warning', 'Extreme');
  let track = initialWarningTrack([], true);
  track = advanceWarning(track, [], false);
  assert.equal(track.seen, null);
  track = advanceWarning(track, [tor], true);
  assert.equal(track.flash, null, 'in force when the station opened again');
});

const item = (id, category, extra = {}) => ({ id, category, title: id, geometry: { type: 'Polygon', coordinates: [] }, ...extra });

test('one category skips the chooser: two alerts open the alert popup at the first', () => {
  const two = [item('a1', 'alert', { alert: {} }), item('a2', 'alert', { alert: {} })];
  assert.deepEqual(initialPick(two), { category: 'alert', selected: two[0] });
  const mixed = [item('a1', 'alert'), item('c1', 'cell')];
  assert.deepEqual(initialPick(mixed), { category: null, selected: null });
  const cells = [item('c1', 'cell'), item('c2', 'cell')];
  assert.deepEqual(initialPick(cells), { category: 'cell', selected: null });
  const outlook = [item('o1', 'outlook')];
  assert.deepEqual(initialPick(outlook), { category: 'outlook', selected: outlook[0] });
});

test('elevation progress reads as load progress, not opacity', () => {
  assert.deepEqual(receivedLabel(1), { text: 'Loaded', loading: false });
  assert.deepEqual(receivedLabel(0.4), { text: 'Loading 40%', loading: true });
  assert.deepEqual(receivedLabel(0), { text: 'Not loaded', loading: false });
  assert.deepEqual(receivedLabel(null), { text: '', loading: false });
});
