import assert from 'node:assert/strict';
import test from 'node:test';

import { DAY_MS, dayIndexOf, dayLabel, dayStart, frameNearTime, pickerDays, sameClockOn, slotRange } from '../src/components/Map/ui/timeline/dayPicker.ts';
import { buildTimelineSlots } from '../src/components/Map/ui/timeline/slots.ts';

const HOUR = 3_600_000;
// Tue 2026-10-27 22:00Z is the newest observed frame; the run then has hourly steps to Fri 2026-10-30.
const midnight = Date.UTC(2026, 9, 28);
const observed = ['20261027-215600', '20261027-215800', '20261027-220000'];
const hour = (k, published = true) => ({ time: Date.UTC(2026, 9, 27, 22) + k * HOUR, minutes: k * 60, published, span: 1 });
const forecast = Array.from({ length: 72 }, (_, k) => hour(k + 1, k < 48));
const slots = buildTimelineSlots(observed, forecast);
// frames 0..2 observed, 3.. forecast; the last published is forecast step 48
const lastIndex = observed.length + 47;

test('the day strip lists every UTC day of the run and disables the unpublished ones', () => {
  const days = pickerDays(slots, lastIndex);
  assert.deepEqual(days.map(day => dayLabel(day.start)), ['Tue 27', 'Wed 28', 'Thu 29', 'Fri 30']);
  assert.deepEqual(days.map(day => day.enabled), [true, true, true, false]);
  assert.equal(dayIndexOf(days, midnight + 5 * HOUR), 1);
  assert.equal(dayIndexOf(days, midnight - 1), 0);
  assert.deepEqual(pickerDays([], 0), []);
});

test('a day keeps the time of day you were on, and lands on the nearest frame inside it', () => {
  const noonWed = midnight + 12 * HOUR;
  const thu = midnight + DAY_MS;
  assert.equal(sameClockOn(noonWed, thu), thu + 12 * HOUR);
  const frame = frameNearTime(slots, lastIndex, thu + 12 * HOUR, thu, thu + DAY_MS);
  assert.equal(slots.find(slot => slot.frame === frame).time, thu + 12 * HOUR);
});

test('a press on the hour strip picks the closest frame in true time and never an unpublished one', () => {
  const fri = midnight + 2 * DAY_MS;
  assert.equal(frameNearTime(slots, lastIndex, fri + 5 * HOUR, fri, fri + DAY_MS), null);
  const thu = midnight + DAY_MS;
  // 05:20 is nearer 05Z than 06Z
  const frame = frameNearTime(slots, lastIndex, thu + 5 * HOUR + 20 * 60_000, thu, thu + DAY_MS);
  assert.equal(slots.find(slot => slot.frame === frame).time, thu + 5 * HOUR);
});

test('observed frames in the day are 2-minute pointer targets', () => {
  const tue = dayStart(midnight - 1);
  const frame = frameNearTime(slots, lastIndex, Date.UTC(2026, 9, 27, 21, 57), tue, tue + DAY_MS);
  assert.equal(frame, 0);
});

test('a forecast step is as wide as the gap to its neighbour and centred on its time', () => {
  const first = observed.length;
  const [from, to] = slotRange(slots, first + 5);
  assert.equal(to - from, HOUR);
  assert.equal((from + to) / 2, slots[first + 5].time);
  const [obsFrom, obsTo] = slotRange(slots, 0);
  assert.equal(obsTo - obsFrom, 2 * 60_000);
});
