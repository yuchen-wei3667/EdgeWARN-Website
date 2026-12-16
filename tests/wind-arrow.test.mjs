import assert from 'node:assert/strict';
import test from 'node:test';

import { parseWindLabel, windArrowRotation, windArrowSize } from '../src/components/Dashboard/utils/wind-arrow.ts';

test('daily NWS wind labels provide direction and the upper end of a speed range', () => {
  assert.deepEqual(parseWindLabel('NW 5 to 10 mph'), { directionDegrees: 315, speedMph: 10 });
  assert.deepEqual(parseWindLabel('Calm'), { directionDegrees: null, speedMph: null });
});

test('arrows point downwind and grow from 1x to at most 2x', () => {
  assert.equal(windArrowRotation(0, 10), 180);
  assert.equal(windArrowRotation(270, 10), 90);
  assert.equal(windArrowRotation(null, 10), null);
  assert.equal(windArrowRotation(90, 0), null);
  assert.equal(windArrowSize(0), 14);
  assert.equal(windArrowSize(15), 21);
  assert.equal(windArrowSize(30), 28);
  assert.equal(windArrowSize(60), 28);
});
