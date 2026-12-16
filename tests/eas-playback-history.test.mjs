import assert from 'node:assert/strict';
import test from 'node:test';
import { readPlayedEASAlerts, recordPlayedEASAlerts } from '../src/utils/alerts/eas-playback-history.ts';

test('an alert tone played in one page instance stays played after reload', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const now = Date.parse('2026-09-13T15:00:00Z');
  const firstVersion = 'urn:oid:alert.001:2026-09-13T14:00:00Z';
  const nextVersion = 'urn:oid:alert.002:2026-09-13T15:10:00Z';

  recordPlayedEASAlerts([firstVersion], storage, now);
  const afterReload = readPlayedEASAlerts(storage, now + 60_000);
  assert.equal(afterReload.has(firstVersion), true);
  assert.equal(afterReload.has(nextVersion), false);
  assert.equal(readPlayedEASAlerts(storage, now + 8 * 24 * 60 * 60_000).has(firstVersion), false);
});
