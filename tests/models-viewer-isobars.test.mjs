import assert from 'node:assert/strict';
import test from 'node:test';

import { isobarFrameRef } from '../src/components/Map/maplibre/useModelFieldLayer.ts';
import * as viewerPanel from '../src/components/ModelViewer/useViewerPanel.ts';
import * as contours from '../src/components/Map/maplibre/useModelContours.ts';

// The isobar overlay on /models and the main map: which frame draws a dataset's pressure lines.
const INIT = Date.UTC(2026, 11, 1, 12);

test('isobars: a dataset with its own pressure field draws it at the same run, step and member', () => {
  assert.deepEqual(isobarFrameRef('hrrr', 'mean', INIT, 90), { model: 'hrrr', product: 'mean', fieldId: 'HRRR_MSLP', initMs: INIT, minutes: 90 });
  assert.deepEqual(isobarFrameRef('gefs', 'member', INIT, 180, 7), {
    model: 'gefs', product: 'member', fieldId: 'HRRR_MSLP', initMs: INIT, minutes: 180, member: 7,
  });
});

test('isobars: the 15-minute HRRR borrows the hourly run\'s field at the nearest hour, with no member', () => {
  assert.deepEqual(isobarFrameRef('hrrr-subh', 'mean', INIT, 45, 3), { model: 'hrrr', product: 'mean', fieldId: 'HRRR_MSLP', initMs: INIT, minutes: 60 });
  assert.equal(isobarFrameRef('hrrr-subh', 'mean', INIT, 15).minutes, 0);
  assert.equal(isobarFrameRef('hrrr-subh', 'mean', INIT, 90).minutes, 120, 'a half hour rounds up');
});

test('isobars: datasets with no pressure field draw none', () => {
  for (const model of ['nbm', 'gfs-wave', 'gefs-wave']) assert.equal(isobarFrameRef(model, 'mean', INIT, 60), null, model);
});

test('the viewer panel and contour hooks load outside a browser', () => {
  // Their modules import `@/config/models`, which sits beside a `config/models/` folder; this keeps the
  // test resolver choosing the file, as the bundler does.
  assert.equal(typeof viewerPanel.useViewerPanel, 'function');
  assert.equal(typeof viewerPanel.usePanelCatalog, 'function');
  assert.equal(typeof contours.useModelContours, 'function');
});
