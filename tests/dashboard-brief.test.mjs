import assert from 'node:assert/strict';
import test from 'node:test';

import { buildDashboardBrief } from '../src/components/Dashboard/utils/dashboardBrief.ts';
import { buildBundle, loadDay } from './fixtures/automation/bundle.mjs';

// The dashboard home hook and the /automation/daily route share this function,
// so these guard the extraction: same precedence, and `now` is the only clock.

const cold = loadDay('cold-and-sunny');
const NOW = Date.parse(cold.now);
const quiet = { alerts: [], outlook: [], discussions: [], stormProb: [], lightning: null };

test('an active alert leads over an outlook', () => {
  const warning = loadDay('warning-day');
  const brief = buildDashboardBrief({
    ...quiet,
    forecast: buildBundle(warning),
    alerts: warning.alerts,
    outlook: [{ kind: 'spc', title: 'Enhanced risk', summary: 'Severe storms possible today', technical: 'ENH', priority: 4 }],
  }, NOW);
  assert.match(brief.title, /^Severe Thunderstorm Warning affects your location/);
  assert.equal(brief.kind, 'hazard');
  assert.equal(brief.confidence, 'Official alert in effect');
});

test('an outlook leads when there is no alert', () => {
  const brief = buildDashboardBrief({
    ...quiet,
    forecast: buildBundle(cold),
    outlook: [{ kind: 'spc', title: 'Enhanced risk', summary: 'Severe storms possible today', technical: 'ENH', priority: 4 }],
  }, NOW);
  assert.equal(brief.title, 'Severe storms possible today');
  assert.equal(brief.kind, 'hazard');
});

test('an everyday brief carries the "What to bring" actions', () => {
  const brief = buildDashboardBrief({ ...quiet, forecast: buildBundle(cold) }, NOW);
  assert.equal(brief.kind, 'everyday');
  assert.ok(brief.action && brief.action.length > 0);
  assert.notEqual(brief.action, 'Check the latest forecast before heading out.');
});

test('the brief reads the clock it is given, not the wall clock', () => {
  const forecast = buildBundle(cold);
  const a = buildDashboardBrief({ ...quiet, forecast }, NOW);
  const b = buildDashboardBrief({ ...quiet, forecast }, NOW);
  assert.deepEqual(a, b);
  // A day later the hourly forecast is stale, so no ordinary brief can be built.
  assert.equal(buildDashboardBrief({ ...quiet, forecast }, NOW + 24 * 3_600_000).kind, 'unavailable');
});

test('the brief is unavailable without a forecast', () => {
  const brief = buildDashboardBrief({ ...quiet, forecast: null }, NOW);
  assert.equal(brief.kind, 'unavailable');
  assert.equal(brief.title, 'Weather briefing unavailable');
});
