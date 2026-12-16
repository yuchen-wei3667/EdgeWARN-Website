import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateKey, parseValidity, zonedDayBounds } from '../src/components/Forecast/daily-details/time.ts';
import { canonicalValue, normalizeForecastDetails } from '../src/components/Forecast/daily-details/normalize.ts';
import { accumulation, availableVariables, precipitationWindows, resolveVariable, selectDay } from '../src/components/Forecast/daily-details/derive.ts';
import { alertsForPeriod, mergeLocationAlerts } from '@edgewarn/web-utils/alerts';
import { intervalPath, chartConfiguration } from '../src/components/Dashboard/daily-forecast/chart-config.ts';
import { displayValue } from '../src/components/Forecast/daily-details/units.ts';
import { recommendations } from '../src/components/Forecast/daily-details/recommendations.ts';

const zone = 'America/New_York';
const location = { lat: 38.89, lon: -77.04 };
const blankPeriod = (start, condition = 'Clear') => ({
  number: 1, name: '', startTime: start, endTime: new Date(Date.parse(start) + 3_600_000).toISOString(), isDaytime: true,
  temperature: 68, temperatureUnit: 'F', windSpeed: '10 mph', windDirection: 'NW', shortForecast: condition,
  detailedForecast: condition, probabilityOfPrecipitation: { value: 0, unitCode: 'wmoUnit:percent' },
});
const gridField = (uom, values) => ({ uom, values: values.map(([validTime, value]) => ({ validTime, value })) });
const grid = { properties: {
  updateTime: '2026-09-24T12:00:00Z',
  apparentTemperature: gridField('wmoUnit:degC', [['2026-09-24T16:00:00Z/PT1H', 17]]),
  windGust: gridField('wmoUnit:km_h-1', [['2026-09-24T16:00:00Z/PT1H', 36]]),
  quantitativePrecipitation: gridField('wmoUnit:mm', [['2026-09-24T16:00:00Z/PT6H', 12], ['2026-09-25T02:00:00Z/PT6H', 5]]),
  uvIndex: gridField('wmoUnit:dimensionless', [['2026-09-24T16:00:00Z/PT1H', 5]]),
}};

test('local calendar boundaries have 23 or 25 hours through DST', () => {
  assert.equal((zonedDayBounds('2026-03-08', zone).end - zonedDayBounds('2026-03-08', zone).start) / 3_600_000, 23);
  assert.equal((zonedDayBounds('2026-11-01', zone).end - zonedDayBounds('2026-11-01', zone).start) / 3_600_000, 25);
  assert.equal(localDateKey('2026-09-25T02:00:00Z', zone), '2026-09-24');
  assert.equal(parseValidity('2026-09-24T12:00:00Z/P1DT3H').end - Date.parse('2026-09-24T12:00:00Z'), 27 * 3_600_000);
});

test('normalization preserves units, zeros, intervals, and missing values', () => {
  const result = normalizeForecastDetails([blankPeriod('2026-09-24T16:00:00Z', 'Snow')], grid, location, zone, '2026-09-24T12:00:00Z');
  assert.equal(result.points[0].temperature, 20);
  assert.equal(result.points[0].precipitationProbability, 0);
  assert.equal(result.series.windGust[0].value, 10);
  assert.equal(result.series.precipitationAmount[0].end - result.series.precipitationAmount[0].start, 6 * 3_600_000);
  assert.equal(result.points[0].precipitationAmount, null);
  assert.equal(canonicalValue(1, 'unknown', 'temperature'), null);
  assert.equal(canonicalValue(101, 'wmoUnit:percent', 'relativeHumidity'), null);
  assert.equal(canonicalValue(0, 'wmoUnit:mm', 'precipitationAmount'), 0);
  assert.equal(canonicalValue(-1, 'wmoUnit:mm', 'precipitationAmount'), null);
  assert.equal(result.points[0].precipitationType, 'snow');
});

test('cross-midnight accumulations are excluded from daily totals', () => {
  const result = normalizeForecastDetails([blankPeriod('2026-09-24T16:00:00Z')], grid, location, zone, '2026-09-24T12:00:00Z');
  const day = selectDay(result, '2026-09-24', zone, Date.parse('2026-09-23T12:00:00Z'));
  const amount = accumulation(day, 'precipitationAmount');
  assert.equal(amount.total, 12);
  assert.equal(amount.complete, false);
  assert.equal(day.series.precipitationAmount.length, 2);
  assert.deepEqual(precipitationWindows(day).map(window => window.end - window.start), [6 * 3_600_000, 2 * 3_600_000]);
  assert.deepEqual(availableVariables(day), ['temperature', 'precipitation', 'wind', 'uv']);
  assert.equal(resolveVariable(day, 'humidity'), 'temperature');
});

test('alerts use actual issued validity with half-open period overlap', () => {
  const now = Date.parse('2026-09-24T12:00:00Z');
  const alert = { id: 'a', properties: { status: 'Actual', messageType: 'Alert', event: 'Flood Warning', sent: '2026-09-24T10:00:00Z', effective: '2026-09-24T10:00:00Z', onset: '2026-09-25T00:00:00Z', ends: '2026-09-25T06:00:00Z', expires: '2026-09-25T08:00:00Z', severity: 'Severe', urgency: 'Expected', certainty: 'Likely' } };
  assert.equal(alertsForPeriod([alert], Date.parse('2026-09-24T00:00:00Z'), Date.parse('2026-09-25T00:00:00Z'), now).length, 0);
  assert.equal(alertsForPeriod([alert], Date.parse('2026-09-25T00:00:00Z'), Date.parse('2026-09-26T00:00:00Z'), now).length, 1);
  assert.equal(alertsForPeriod([alert], Date.parse('2026-09-25T00:00:00Z'), Date.parse('2026-09-26T00:00:00Z'), Date.parse('2026-09-25T09:00:00Z')).length, 0);
});

test('point alerts fill geometry gaps in the dashboard snapshot', () => {
  const snapshotAlert = { id: 'urn:oid:one', geometry: { type: 'Polygon', coordinates: [] }, properties: { id: 'urn:oid:one', event: 'Flood Warning' } };
  const pointAlert = { id: 'https://api.weather.gov/alerts/urn:oid:one', geometry: null, properties: { id: 'urn:oid:one', event: 'Flood Warning', headline: 'Full NWS alert' } };
  const zoneOnlyAlert = { id: 'urn:oid:two', geometry: null, properties: { id: 'urn:oid:two', event: 'Wind Advisory' } };
  assert.deepEqual(mergeLocationAlerts([snapshotAlert], [pointAlert, zoneOnlyAlert]), [pointAlert, zoneOnlyAlert]);
});

test('all five variables share the calendar day and gaps break the SVG path', () => {
  const completeGrid = { properties: { ...grid.properties, relativeHumidity: gridField('wmoUnit:percent', [['2026-09-24T16:00:00Z/PT1H', 50]]) } };
  const result = normalizeForecastDetails([blankPeriod('2026-09-24T16:00:00Z'), blankPeriod('2026-09-24T19:00:00Z')], completeGrid, location, zone, '2026-09-24T12:00:00Z');
  const day = selectDay(result, '2026-09-24', zone, Date.parse('2026-09-23T12:00:00Z'));
  assert.deepEqual(availableVariables(day), ['temperature', 'precipitation', 'wind', 'humidity', 'uv']);
  const config = chartConfiguration(day, 'temperature', { tempUnit: 'C', windSpeedUnit: 'kts' });
  assert.equal((intervalPath(config.series[0].intervals, day.start, day.end, config.minimum, config.maximum, day.remainingStart).match(/M/g) ?? []).length, 2);
  assert.equal(displayValue(10, 'windSpeed', { tempUnit: 'F', windSpeedUnit: 'kts' }).toFixed(2), '19.44');
  assert.ok(recommendations(day).length <= 3);
});

test('cloud cover uses NWS skyCover with a percentage chart and Open-Meteo only in gaps', () => {
  const start = Date.parse('2026-09-24T16:00:00Z');
  const hour = 3_600_000;
  const details = normalizeForecastDetails([], { properties: {
    skyCover: gridField('wmoUnit:percent', [
      ['2026-09-24T16:30:00Z/PT1H', 0],
      ['2026-09-24T18:00:00Z/PT1H', 100],
      ['2026-09-24T19:00:00Z/PT1H', 101],
    ]),
  } }, location, zone, null);
  assert.deepEqual(details.series.cloudCover.map(i => i.value), [0, 100]);
  const fallback = [{ start, end: start + 2 * hour, value: 75, source: 'Open-Meteo' }];
  const day = selectDay(details, '2026-09-24', zone, start - 86400000, [], fallback);
  assert.deepEqual(day.series.cloudCover.map(i => [i.start, i.end, i.value, i.source]), [
    [start, start + hour / 2, 75, 'Open-Meteo'],
    [start + hour / 2, start + 1.5 * hour, 0, 'NWS grid'],
    [start + 1.5 * hour, start + 2 * hour, 75, 'Open-Meteo'],
    [start + 2 * hour, start + 3 * hour, 100, 'NWS grid'],
  ]);
  assert.equal(resolveVariable(day, 'cloudCover'), 'cloudCover');
  for (const tempUnit of ['F', 'C']) {
    const config = chartConfiguration(day, 'cloudCover', { tempUnit, windSpeedUnit: 'mph' });
    assert.equal(config.minimum, 0);
    assert.equal(config.maximum, 100);
    assert.equal(config.unit, '%');
    assert.equal(config.series[0].label, 'Cloud cover');
  }
  assert.deepEqual(details.series.cloudCover.map(i => i.value), [0, 100]);
  assert.deepEqual(selectDay(undefined, '2026-09-24', zone, start, [], fallback).series.cloudCover, fallback);
  assert.ok(!availableVariables(selectDay(undefined, '2026-09-24', zone, start)).includes('cloudCover'));
  assert.deepEqual(selectDay(details, '2026-09-25', zone, start, [], fallback).series.cloudCover, []);
});
