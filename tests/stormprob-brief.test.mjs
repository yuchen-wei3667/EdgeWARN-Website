import assert from 'node:assert/strict';
import test from 'node:test';

import {
  attachAssociatedAlerts,
  evaluateStormImpact,
  findAssociatedStorm,
  parseBackendTimestampMs,
  qualifiesForImminentBriefing,
  qualifiesForNearTermBriefing,
  qualifiesForSignificantImmediateHazard,
  selectPriorityStorm,
  stormProbThreatLevel,
} from '../src/components/Dashboard/utils/stormProb.ts';

const NOW = Date.UTC(2026, 8, 22, 20, 0, 0);

function ring(lon, lat, size = 0.05) {
  return [
    [lon - size, lat - size],
    [lon + size, lat - size],
    [lon + size, lat + size],
    [lon - size, lat + size],
    [lon - size, lat - size],
  ];
}

function lead(minutes, lon, lat, size = 0.08) {
  return {
    lead_minutes: minutes,
    status: 'success',
    valid_time: new Date(NOW + minutes * 60000).toISOString(),
    predicted_centroid: [lat, lon],
    polygon: { type: 'Polygon', coordinates: [ring(lon, lat, size)] },
  };
}

function cell({ id = 1, clon = -101, clat = 42.4, leads, probSevere = 60, analysisOffsetMin = 2 }) {
  return {
    id,
    bbox: [[clat - 0.02, clon - 0.02], [clat + 0.02, clon - 0.02], [clat + 0.02, clon + 0.02], [clat - 0.02, clon + 0.02]],
    properties: { ProbSevere: probSevere },
    modules: {
      StormProb: {
        status: 'success',
        model_version: 'stormprob/v1',
        analysis_time: new Date(NOW - analysisOffsetMin * 60000).toISOString(),
        leads,
      },
    },
  };
}

function evaluate(c, lat = 42, lon = -100) {
  return evaluateStormImpact({ cell: c, lat, lon, nowMs: NOW, snapshotTimestampMs: NOW - 60000 });
}

test('location inside the 15-minute footprint is assessed as imminent', () => {
  const impact = evaluate(cell({ leads: [lead(15, -100, 42), lead(30, -99, 42), lead(60, -98, 42)] }));
  assert.ok(impact);
  assert.equal(impact.earliestLead, 15);
  assert.ok(impact.minutesUntilImpact > 0 && impact.minutesUntilImpact <= 15);
  assert.equal(impact.state, 'imminent');
  assert.ok(qualifiesForImminentBriefing(impact));
});

test('arrival uses linearly evolving forecast morphology between leads', () => {
  const small = lead(15, -100.3, 42, 0.05);
  const large = lead(30, -100.3, 42, 0.45);
  const impact = evaluate(cell({ leads: [small, large] }), 42, -100);
  assert.ok(impact);
  assert.equal(impact.earliestLead, 30);
  assert.ok(impact.minutesUntilImpact > 15 && impact.minutesUntilImpact < 30);
});

test('storms with no current or projected overlap are excluded', () => {
  const impact = evaluate(cell({ leads: [lead(15, -95, 40), lead(30, -94, 40)] }));
  assert.equal(impact, null);
});

test('bounding-box overlap without polygon overlap does not qualify', () => {
  // A thin diagonal polygon whose bbox covers the user but whose geometry does not.
  const diagonal = {
    lead_minutes: 15,
    status: 'success',
    valid_time: new Date(NOW + 15 * 60000).toISOString(),
    predicted_centroid: [42.5, -99.5],
    polygon: {
      type: 'Polygon',
      coordinates: [[[-100.5, 42.5], [-99.5, 42.51], [-99.5, 42.52], [-100.5, 42.51], [-100.5, 42.5]]],
    },
  };
  const impact = evaluate(cell({ leads: [diagonal] }), 42.0, -100.0);
  assert.equal(impact, null);
});

test('bare polygon intersection without hazard evidence does not qualify as imminent', () => {
  const impact = evaluate(cell({ leads: [lead(15, -100, 42)], probSevere: 5 }));
  assert.ok(impact);
  assert.equal(impact.threatLevel, 8);
  assert.equal(qualifiesForImminentBriefing(impact), false);
});

test('stale model data never produces an imminent briefing', () => {
  const impact = evaluate(cell({ leads: [lead(15, -100, 42)], analysisOffsetMin: 60 }));
  assert.ok(impact);
  assert.equal(impact.isFresh, false);
  assert.equal(qualifiesForImminentBriefing(impact), false);
});

test('expired lead valid times are ignored', () => {
  const expired = lead(15, -100, 42);
  expired.valid_time = new Date(NOW - 30 * 60000).toISOString();
  const impact = evaluate(cell({ leads: [expired, lead(60, -100, 42)] }));
  assert.ok(impact);
  assert.equal(impact.earliestLead, 60);
  assert.equal(qualifiesForImminentBriefing(impact), false);
});

test('near-term gate requires severity evidence, not just overlap', () => {
  const strong = evaluate(cell({ leads: [lead(30, -100, 42)], probSevere: 65 }));
  assert.ok(strong && qualifiesForNearTermBriefing(strong));
  const weak = evaluate(cell({ leads: [lead(30, -100, 42)], probSevere: 10 }));
  assert.ok(weak && !qualifiesForNearTermBriefing(weak));
});

test('distant 60-minute overlap stays supporting info unless high severity', () => {
  const mild = evaluate(cell({ leads: [lead(60, -100, 42)], probSevere: 40 }));
  assert.ok(mild && !qualifiesForSignificantImmediateHazard(mild));
  const severe = evaluate(cell({ leads: [lead(60, -100, 42)], probSevere: 85 }));
  assert.ok(severe && qualifiesForSignificantImmediateHazard(severe));
});

test('alert association distinguishes covering vs non-covering warnings', () => {
  const impact = evaluate(cell({ leads: [lead(20, -100, 42), lead(30, -100, 42)].map((l, i) => ({ ...l, lead_minutes: [15, 30][i] })), clon: -100.5, clat: 42 }));
  assert.ok(impact);
  const warning = {
    id: 'nws-tornado-1',
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring(-100.5, 42, 0.1)] },
    properties: { event: 'Tornado Warning', expires: new Date(NOW + 30 * 60000).toISOString() },
  };
  const enriched = attachAssociatedAlerts(impact, [warning], 42, -100, NOW);
  // Storm centroid (-100.5, 42) sits inside the warning polygon: associated.
  assert.equal(enriched.associatedAlerts.length, 1);
  // User (-100, 42) is outside the 0.1-degree warning ring: not a local warning.
  assert.equal(enriched.hasOfficialLocalWarning, false);
});

test('expired alerts are not associated', () => {
  const impact = evaluate(cell({ leads: [lead(15, -100, 42)] }));
  assert.ok(impact);
  const expired = {
    id: 'nws-expired',
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring(-100, 42, 0.5)] },
    properties: { event: 'Severe Thunderstorm Warning', expires: new Date(NOW - 60000).toISOString() },
  };
  const enriched = attachAssociatedAlerts(impact, [expired], 42, -100, NOW);
  assert.equal(enriched.associatedAlerts.length, 0);
});

test('cell snapshot `alerts` key provides associated alert IDs', () => {
  const withIds = cell({ leads: [lead(15, -100, 42)] });
  withIds.alerts = ['nws-tornado-1', 'nws-svs-2'];
  const impact = evaluate(withIds);
  assert.ok(impact);
  assert.deepEqual([...impact.associatedAlertIds].sort(), ['nws-svs-2', 'nws-tornado-1']);

  const withObjects = cell({ leads: [lead(15, -100, 42)] });
  withObjects.alerts = [{ id: 'nws-tor-9', properties: { event: 'Tornado Warning' } }];
  const fromObjects = evaluate(withObjects);
  assert.ok(fromObjects);
  assert.deepEqual(fromObjects.associatedAlertIds, ['nws-tor-9']);

  // An id-matched alert associates even when the storm centroid is outside it.
  const farCell = cell({ clon: -97, clat: 40, leads: [lead(15, -100, 42)] });
  farCell.alerts = ['nws-x'];
  const far = evaluate(farCell);
  assert.ok(far);
  const alert = {
    id: 'nws-x',
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring(-100.5, 42, 0.2)] },
    properties: { event: 'Severe Thunderstorm Warning', expires: new Date(NOW + 60000).toISOString() },
  };
  assert.equal(findAssociatedStorm(alert, [far]).stormId, far.stormId);
});

test('priority ordering prefers earliest impact then severity', () => {
  const near = evaluate(cell({ id: 'a', leads: [lead(30, -100, 42)], probSevere: 40 }));
  const imminent = evaluate(cell({ id: 'b', leads: [lead(15, -100, 42)], probSevere: 40 }));
  assert.ok(near && imminent);
  assert.equal(selectPriorityStorm([near, imminent]).stormId, 'b');
});

test('timezone-naive backend timestamps are read as UTC, not local time', () => {
  // Backend analysis_time carries no designator but means UTC. Parsing it
  // as local time pushes the analysis hours into the future west of UTC
  // and permanently fails freshness.
  assert.equal(parseBackendTimestampMs('2026-09-22T00:40:41'), Date.parse('2026-09-22T00:40:41Z'));
  // Offset-carrying strings are untouched.
  assert.equal(parseBackendTimestampMs('2026-09-22T00:55:41+00:00'), Date.parse('2026-09-22T00:55:41+00:00'));
  assert.equal(parseBackendTimestampMs('2026-09-21T19:42:00-05:00'), Date.parse('2026-09-21T19:42:00-05:00'));
  assert.equal(parseBackendTimestampMs(null), null);
  assert.equal(parseBackendTimestampMs('not-a-time'), null);
});

test('naive analysis_time keeps a live storm fresh', () => {
  const c = cell({ leads: [lead(15, -100, 42)] });
  c.modules.StormProb.analysis_time = '2026-09-22T00:40:41';
  const impact = evaluateStormImpact({ cell: c, lat: 42, lon: -100, nowMs: Date.parse('2026-09-22T00:42:00Z'), snapshotTimestampMs: null });
  assert.ok(impact);
  assert.equal(impact.isFresh, true);
});

test('observed reflectivity and lightning uplift threat when ML probs are low', () => {
  assert.equal(stormProbThreatLevel(
    { probSevere: 1, probTornado: 0, probWind: 1, probHail: 0 },
    { reflectivityDbz: 54.5, hasLightning: true },
  ), 4);
  assert.equal(stormProbThreatLevel(
    { probSevere: 1, probTornado: 0, probWind: 1, probHail: 0 },
    { reflectivityDbz: 56, hasLightning: true },
  ), 2);
  assert.equal(stormProbThreatLevel(
    { probSevere: 1, probTornado: 0, probWind: 1, probHail: 0 },
    { reflectivityDbz: 40, hasLightning: true },
  ), 6);
  // Weak cell with no evidence stays out.
  assert.equal(stormProbThreatLevel(
    { probSevere: 1, probTornado: 0, probWind: 1, probHail: 0 },
    { reflectivityDbz: 30, hasLightning: false },
  ), 8);
  // ML severity is never downgraded by quiet observations.
  assert.equal(stormProbThreatLevel(
    { probSevere: 80, probTornado: 0, probWind: 0, probHail: 0 },
    { reflectivityDbz: 30, hasLightning: false },
  ), 2);
});

test('real-observed lightning storm overhead qualifies as imminent when fresh', () => {
  const c = cell({ leads: [lead(15, -100, 42)], probSevere: 1 });
  c.properties.CompRef = 54.5;
  c.properties.FlashRate = 3;
  const impact = evaluate(c);
  assert.ok(impact);
  assert.equal(impact.threatLevel, 4);
  assert.ok(qualifiesForImminentBriefing(impact));
});

test('associated storm lookup prefers centroid-in-alert matches', () => {
  const near = evaluate(cell({ id: 'near', clon: -100.5, clat: 42, leads: [lead(15, -100, 42)], probSevere: 60 }));
  const far = evaluate(cell({ id: 'far', clon: -97, clat: 40, leads: [lead(15, -100, 42)], probSevere: 90 }));
  assert.ok(near && far);
  const alert = {
    id: 'nws-x',
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring(-100.5, 42, 0.2)] },
    properties: { event: 'Severe Thunderstorm Warning', expires: new Date(NOW + 60000).toISOString() },
  };
  assert.equal(findAssociatedStorm(alert, [near, far]).stormId, 'near');
});
