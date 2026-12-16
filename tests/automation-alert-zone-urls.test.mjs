import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_ALERT_ZONES, isNwsZoneUrl, nwsZoneUrls } from '../src/server/automation/alerts/zoneUrls.ts';

test('only NWS zone resources count as zone URLs', () => {
  for (const url of [
    'https://api.weather.gov/zones/forecast/NYZ072',
    'https://api.weather.gov/zones/county/NYC119',
    'https://api.weather.gov/zones/fire/NYZ212',
  ]) assert.ok(isNwsZoneUrl(url), url);
  for (const url of [
    'http://api.weather.gov/zones/forecast/NYZ072',
    'https://api.weather.gov.example.com/zones/forecast/NYZ072',
    'https://example.com/zones/forecast/NYZ072',
    'https://api.weather.gov:8443/zones/forecast/NYZ072',
    'https://user:pass@api.weather.gov/zones/forecast/NYZ072',
    'https://api.weather.gov/alerts/active',
    'https://api.weather.gov/zones/forecast/../../alerts',
    'https://api.weather.gov/zones/forecast/NYZ072?x=1',
    'https://169.254.169.254/latest/meta-data',
    'file:///etc/passwd',
    'not a url',
    42,
    null,
  ]) assert.equal(isNwsZoneUrl(url), false, String(url));
});

test('nwsZoneUrls drops other URLs and repeats, and caps the count', () => {
  const zone = 'https://api.weather.gov/zones/forecast/NYZ072';
  assert.deepEqual(nwsZoneUrls([zone, 'https://example.com/zones/forecast/NYZ072', zone]), [zone]);
  assert.deepEqual(nwsZoneUrls(undefined), []);
  const many = Array.from({ length: MAX_ALERT_ZONES + 20 }, (_, i) => `https://api.weather.gov/zones/county/NYC${String(i).padStart(3, '0')}`);
  assert.equal(nwsZoneUrls(many).length, MAX_ALERT_ZONES);
});
