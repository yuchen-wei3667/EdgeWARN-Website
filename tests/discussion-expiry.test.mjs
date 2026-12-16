import assert from 'node:assert/strict';
import test from 'node:test';

import { isExpired, spcExpiryMs, wpcExpiryMs } from '@edgewarn/web-utils/alerts';

const at = (iso) => Date.parse(iso);

test('a WPC MPD is expired once its DDHHMM end time has passed', () => {
  const now = at('2026-11-07T14:00:00Z');
  assert.equal(isExpired(wpcExpiryMs('071330', now), now), true);
  assert.equal(isExpired(wpcExpiryMs('071500', now), now), false);
  assert.equal(wpcExpiryMs('071330', now), at('2026-11-07T13:30:00Z'));
});

test('a WPC end time across a month boundary resolves to the nearest month', () => {
  const now = at('2026-11-30T23:50:00Z');
  assert.equal(wpcExpiryMs('010130', now), at('2026-12-01T01:30:00Z'));
  assert.equal(isExpired(wpcExpiryMs('010130', now), now), false);
});

test('an unreadable end time keeps the discussion', () => {
  const now = at('2026-11-07T14:00:00Z');
  assert.equal(wpcExpiryMs(null, now), null);
  assert.equal(spcExpiryMs('Mesoscale Discussion', now), null);
  assert.equal(isExpired(null, now), false);
});

test('an SPC MCD reads its end from the Valid range, which carries the day', () => {
  const now = at('2026-11-07T01:00:00Z');
  const text = 'Mesoscale Discussion 1802 Valid 062115Z - 070015Z';
  assert.equal(spcExpiryMs(text, now), at('2026-11-07T00:15:00Z'));
  assert.equal(isExpired(spcExpiryMs(text, now), now), true);
  assert.equal(isExpired(spcExpiryMs(text, at('2026-11-06T23:00:00Z')), at('2026-11-06T23:00:00Z')), false);
});

test('an SPC MCD with only "Active Till HHMM" takes the nearest such time, across midnight too', () => {
  assert.equal(isExpired(spcExpiryMs('Active Till 0015Z', at('2026-11-07T01:00:00Z')), at('2026-11-07T01:00:00Z')), true);
  assert.equal(isExpired(spcExpiryMs('Active Till 0015Z', at('2026-11-06T23:00:00Z')), at('2026-11-06T23:00:00Z')), false);
  assert.equal(isExpired(spcExpiryMs('Active Till 2330Z', at('2026-11-06T20:00:00Z')), at('2026-11-06T20:00:00Z')), false);
});

import { mock } from 'node:test';
import { activeDiscussionFeatures, createExpiryWatch, discussionFeatureExpiryMs } from '@edgewarn/web-utils/alerts';

const feature = (properties) => ({ type: 'Feature', geometry: null, properties });

test('activeDiscussionFeatures drops expired SPC and WPC features and returns the same collection when none expired', () => {
  const now = at('2026-11-07T14:00:00Z');
  const collection = { type: 'FeatureCollection', features: [
    feature({ name: 'MD 1', folderpath: 'Valid 071200Z - 071330Z' }),
    feature({ name: 'MD 2', folderpath: 'Valid 071200Z - 071500Z' }),
    feature({ mpdNumber: '0001', validEnd: '071330' }),
    feature({ mpdNumber: '0002', validEnd: '071600' }),
  ] };
  assert.deepEqual(activeDiscussionFeatures(collection, now).features.map((f) => f.properties.name ?? f.properties.mpdNumber), ['MD 2', '0002']);
  const live = { type: 'FeatureCollection', features: [feature({ validEnd: '071600' })] };
  assert.equal(activeDiscussionFeatures(live, now), live);
  assert.equal(discussionFeatureExpiryMs(feature({ validEnd: '071600' }), now), at('2026-11-07T16:00:00Z'));
});

test('the expiry watch fires once, just after the earliest end time ahead, and not at all with none ahead', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const now = at('2026-11-07T14:00:00Z');
    let fired = 0;
    const watch = createExpiryWatch(() => { fired += 1; });
    watch.arm([at('2026-11-07T15:00:00Z'), at('2026-11-07T14:30:00Z'), null, at('2026-11-07T13:00:00Z')], now);
    mock.timers.tick(30 * 60_000);
    assert.equal(fired, 0);
    mock.timers.tick(1000);
    assert.equal(fired, 1);
    mock.timers.tick(2 * 60 * 60_000);
    assert.equal(fired, 1);
    watch.arm([at('2026-11-07T13:00:00Z'), null], now);
    mock.timers.tick(24 * 60 * 60_000);
    assert.equal(fired, 1);
    watch.arm([at('2026-11-07T14:10:00Z')], now);
    watch.clear();
    mock.timers.tick(60 * 60_000);
    assert.equal(fired, 1);
  } finally {
    mock.timers.reset();
  }
});
