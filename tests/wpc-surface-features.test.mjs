import assert from 'node:assert/strict';
import test from 'node:test';

import { tagWpcSurfaceFeature } from '../src/components/Map/maplibre/wpcSurfaceFeatures.ts';

test('WPC pressure centers retain their point geometry and get high/low labels', () => {
  const high = tagWpcSurfaceFeature({
    type: 'Feature', geometry: { type: 'Point', coordinates: [-78.7, 33.8] },
    properties: { feature_type: 'HIGH', name: 'High Pressure', pressure: 1027, label: 'H' },
  });
  const low = tagWpcSurfaceFeature({
    type: 'Feature', geometry: { type: 'Point', coordinates: [-72, 41.2] },
    properties: { feature_type: 'LOW', name: 'Low Pressure', pressure: 1008, label: 'L' },
  });

  assert.deepEqual(high?.geometry, { type: 'Point', coordinates: [-78.7, 33.8] });
  assert.deepEqual([high?.properties._kind, high?.properties._symbol, high?.properties._pressure], ['high', 'H', '1027']);
  assert.deepEqual([low?.properties._kind, low?.properties._symbol, low?.properties._pressure], ['low', 'L', '1008']);
});

test('WPC fronts keep their line kind and unrelated points are ignored', () => {
  const front = tagWpcSurfaceFeature({
    type: 'Feature', geometry: { type: 'LineString', coordinates: [[-100, 40], [-90, 40]] },
    properties: { feature_type: 'COLD' },
  });
  const unrelated = tagWpcSurfaceFeature({
    type: 'Feature', geometry: { type: 'Point', coordinates: [-90, 40] },
    properties: { feature_type: 'OTHER' },
  });

  assert.equal(front?.properties._kind, 'cold');
  assert.equal(unrelated, null);
});
