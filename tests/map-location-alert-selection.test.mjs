import assert from 'node:assert/strict';
import test from 'node:test';
import { findAlertsAtPoint, getFeatureAlertCacheKey } from '@edgewarn/web-utils/alerts';
import { getAlertIdentifier } from '../src/components/Map/utils/alertPopup.ts';

const square = { type: 'Polygon', coordinates: [[[-98, 35], [-97, 35], [-97, 36], [-98, 36], [-98, 35]]] };
const alert = (id, severity, event = 'Tornado Warning') => ({
    feature: { type: 'Feature', geometry: square, properties: { id, event, severity, expires: '2099-01-01T00:00:00Z' } },
    geometry: square,
});

test('an alert polygon over the location is selected, at or above the minimum severity', () => {
    const found = findAlertsAtPoint(35.5, -97.5, [alert('a', 'Extreme'), alert('b', 'Minor', 'Special Weather Statement')], 'Moderate');
    assert.deepEqual(found.map((a) => a.feature.properties.id), ['a']);
    assert.equal(found[0].isCritical, true);
});

test('outside the polygon nothing is selected', () => {
    assert.deepEqual(findAlertsAtPoint(40, -90, [alert('a', 'Extreme')], 'Minor'), []);
});

test('the popup and the state hook key a dismissal the same way', () => {
    const { feature } = alert('urn:oid:2.49.0.1.840.0.abc', 'Severe');
    assert.equal(getAlertIdentifier(feature), getFeatureAlertCacheKey(feature));
});
