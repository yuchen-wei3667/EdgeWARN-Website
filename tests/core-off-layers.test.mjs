import assert from 'node:assert/strict';
import test from 'node:test';

import { CORE_ONLY_REASON, CORE_ONLY_ROWS, coreOffLayerView } from '../src/components/Map/layers/coreOnly.ts';
import { toggleBinding } from '../src/components/UI/Panels/layerPicker/layerBindings.ts';

const noop = () => {};
const layers = (overrides = {}) => ({
  showStormCells: true, toggleStormCells: noop, showStormProb: true, toggleStormProb: noop, stormProbOpacity: 0.8,
  setStormProbOpacity: noop, stormProbAvailable: true, showNWSAlerts: true, toggleNWSAlerts: noop, nwsAlertOpacity: 1,
  setNwsAlertOpacity: noop, showWarningReplay: false, toggleWarningReplay: noop, showLSR: true, toggleLSR: noop,
  sectionActiveCounts: { radar: 1, edgewarn: 2, alerts: 1, reports: 1 },
  totalActiveCount: 5,
  ...overrides,
});
const bindingInput = (coreOff, layerState = layers()) => ({
  layerState, activeLayers: {}, onLayerToggle: noop, onOpacityChange: noop, coreOff,
});

test('without Core the map draws no storm cells or StormProb and takes NWS alerts from the warning archive', () => {
  const state = layers();
  const view = coreOffLayerView(state);
  assert.equal(view.showStormCells, false);
  assert.equal(view.showStormProb, false);
  assert.equal(view.showNWSAlerts, false);
  assert.equal(view.showWarningReplay, true);
  assert.equal(view.showLSR, true);
  assert.equal(view.toggleStormCells, state.toggleStormCells);
  // The person's own choices stay as they were, so they come back when Core does.
  assert.equal(state.showStormCells, true);
  assert.equal(state.showNWSAlerts, true);
});

test('the layer counts drop the Core layers and count NWS alerts and Warning Replay as one', () => {
  const view = coreOffLayerView(layers());
  assert.deepEqual(view.sectionActiveCounts, { radar: 1, edgewarn: 0, alerts: 1, reports: 1 });
  assert.equal(view.totalActiveCount, 3);

  const both = coreOffLayerView(layers({
    showWarningReplay: true,
    sectionActiveCounts: { radar: 1, edgewarn: 2, alerts: 2, reports: 1 },
    totalActiveCount: 6,
  }));
  assert.equal(both.sectionActiveCounts.alerts, 1);
  assert.equal(both.totalActiveCount, 3);

  const none = coreOffLayerView(layers({ showNWSAlerts: false, sectionActiveCounts: { radar: 1, edgewarn: 2, alerts: 0, reports: 1 }, totalActiveCount: 4 }));
  assert.equal(none.showWarningReplay, false);
  assert.equal(none.sectionActiveCounts.alerts, 0);
  assert.equal(none.totalActiveCount, 2);
});

test('the layer picker disables the Core rows and says why, and leaves every other row alone', () => {
  for (const id of CORE_ONLY_ROWS) {
    const binding = toggleBinding({ id }, bindingInput(true));
    assert.equal(binding.disabledReason, CORE_ONLY_REASON, id);
    assert.equal(binding.on, false, id);
  }
  for (const id of ['nws_alerts', 'lsr', 'warning_replay']) {
    assert.equal(toggleBinding({ id }, bindingInput(true)).disabledReason, undefined, id);
  }
  assert.equal(toggleBinding({ id: 'storm_cells' }, bindingInput(false)).on, true);
  assert.equal(toggleBinding({ id: 'stormprob' }, bindingInput(false)).disabledReason, undefined);
});
