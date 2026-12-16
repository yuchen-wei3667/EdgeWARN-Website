import assert from 'node:assert/strict';
import test from 'node:test';

import { pickHomeWarning } from '../src/components/Dashboard/utils/homeWarning.ts';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-10-03T20:00:00Z');

function alert(event, { severity = 'Severe', effective = NOW - HOUR, expires = NOW + 2 * HOUR, ...extra } = {}) {
  return {
    id: `urn:oid:${event.replace(/\s+/g, '-')}`,
    type: 'Feature',
    geometry: null,
    properties: { id: event, event, severity, effective: new Date(effective).toISOString(), sent: new Date(effective).toISOString(), expires: new Date(expires).toISOString(), ...extra },
  };
}

test('pickHomeWarning returns null when no significant alert applies', () => {
  assert.equal(pickHomeWarning([]), null);
  assert.equal(pickHomeWarning([alert('Heat Advisory', { severity: 'Moderate' }), alert('Wind Advisory', { severity: 'Moderate' })]), null);
});

test('pickHomeWarning prefers top-banner warnings over watches, then by priority', () => {
  const watch = alert('Tornado Watch');
  const severe = alert('Severe Thunderstorm Warning');
  const tornado = alert('Tornado Warning', { severity: 'Extreme' });
  assert.equal(pickHomeWarning([watch, severe]).event, 'Severe Thunderstorm Warning');
  assert.equal(pickHomeWarning([watch, severe, tornado]).event, 'Tornado Warning');
  // A watch still leads when nothing reaches the top banner.
  assert.equal(pickHomeWarning([watch]).event, 'Tornado Watch');
});

test('pickHomeWarning gives the official color, readable ink and an until label', () => {
  const warning = pickHomeWarning([alert('Severe Thunderstorm Warning')], 'America/Chicago');
  assert.match(warning.color, /^#[0-9a-f]{6}$/i);
  assert.ok(['#000000', '#ffffff'].includes(warning.ink));
  assert.match(warning.until, /^until \d{1,2}:\d{2}\s?[AP]M$/i);
  assert.equal(warning.isStatement, false);
  assert.ok(warning.alertId);
});

test('pickHomeWarning treats a special weather statement as a statement, with no hazard list', () => {
  const statement = alert('Special Weather Statement', { severity: 'Moderate', headline: 'Strong thunderstorm will impact Norman' });
  statement.properties.expires = null;
  const warning = pickHomeWarning([statement]);
  assert.equal(warning.isStatement, true);
  assert.deepEqual(warning.hazards, []);
  assert.equal(warning.lead, 'Strong thunderstorm will impact Norman');
  assert.equal(warning.until, 'in effect');
});
