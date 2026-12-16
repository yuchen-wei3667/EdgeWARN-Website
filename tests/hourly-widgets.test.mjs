import test from 'node:test';
import assert from 'node:assert/strict';
import { addWidget, DEFAULT_WIDGETS, moveWidget, readPreferences, removeWidget, validatePreferences } from '../src/components/Dashboard/hourly-forecast/preferences.ts';
import { prepareHourlyWidgets, usableWind, validValue } from '../src/components/Dashboard/hourly-forecast/data.ts';
import { formatWidget } from '../src/components/Dashboard/hourly-forecast/format.ts';
import { FORECAST_FIELDS } from '../src/components/Forecast/daily-details/types.ts';

const start = Date.parse('2026-11-01T01:00:00-04:00');
const HOUR = 3_600_000;
const units = { tempUnit: 'F', windSpeedUnit: 'mph' };
function fixture() {
  return {
    location: { lat: 40, lon: -74, timeZone: 'America/New_York' },
    current: { feelsLike: 68, dewPoint: 50, visibility: 10, pressure: 29.98 },
    hourly: Array.from({ length: 3 }, (_, i) => ({ time: new Date(start + i * HOUR).toISOString(), label: i ? '1 AM' : 'Now', isNow: i === 0, temperature: 70, wind: 'N 10 to 20 mph', windSpeedMph: 20, windDirectionDegrees: 0, precipitation: 0, humidity: 62, shortForecast: 'Clear', category: 'clear-day' })),
    details: { location: { lat: 40, lon: -74 }, series: Object.fromEntries(FORECAST_FIELDS.map(id => [id, []])) },
  };
}
const interval = (value, offset = 0, duration = 1, source = 'NWS grid') => ({ value, start: start + offset * HOUR, end: start + (offset + duration) * HOUR, source });
const firstRow = bundle => prepareHourlyWidgets(bundle).rows.get(start);

test('storage validates shape/version and restores required temperature to empty/short selections', () => {
  for (const raw of [null, '', '{', 'null', '[]', '{}', '{"version":2,"widgets":[]}', '{"version":1,"widgets":{}}']) {
    assert.deepEqual(readPreferences(raw).widgets, DEFAULT_WIDGETS);
  }
  assert.deepEqual(readPreferences('{"version":1,"widgets":[]}').widgets, ['temperature']);
  assert.deepEqual(validatePreferences({ version: 1, widgets: ['humidity'] }).widgets, ['temperature', 'humidity']);
  assert.deepEqual(readPreferences('{"version":1,"widgets":["wind","precipProbability","humidity","dewPoint","cloudCover","windGust"]}').widgets, ['temperature', 'wind', 'precipProbability', 'humidity', 'dewPoint', 'cloudCover']);
});

test('deduplicates and removes obsolete IDs in order, caps six, retains reserved IDs', () => {
  assert.deepEqual(validatePreferences({ version: 1, widgets: ['obsolete', 'pressure', 'pressure', 'wind', 'visibility', 'humidity', 'temperature', 'dewPoint', 'cloudCover'] }).widgets, ['temperature', 'pressure', 'wind', 'visibility', 'humidity', 'dewPoint']);
  assert.deepEqual(validatePreferences({ version: 1, widgets: ['obsolete', null, 17] }).widgets, DEFAULT_WIDGETS);
});

test('committed operations keep temperature first, allow six, and reject a seventh', () => {
  let selected = ['temperature'];
  for (const id of [...DEFAULT_WIDGETS.slice(1), 'dewPoint', 'cloudCover']) selected = addWidget(selected, id);
  assert.equal(selected.length, 6);
  assert.equal(addWidget(selected, 'windGust'), selected);
  assert.equal(addWidget(selected, 'wind'), selected);
  assert.equal(removeWidget(selected, 'temperature'), selected);
  assert.equal(moveWidget(selected, 'temperature', 2), selected);
  assert.equal(moveWidget(selected, 'cloudCover', 0), selected);
  assert.deepEqual(moveWidget(selected, 'cloudCover', 1), ['temperature', 'cloudCover', 'wind', 'precipProbability', 'humidity', 'dewPoint']);
  assert.deepEqual(selected, [...DEFAULT_WIDGETS, 'dewPoint', 'cloudCover']);
  assert.equal(moveWidget(selected, 'wind', -1), selected);
  assert.equal(moveWidget(selected, 'wind', 6), selected);
  assert.equal(moveWidget(selected, 'wind', 1.2), selected);
  for (const id of [...DEFAULT_WIDGETS.slice(1), 'dewPoint', 'cloudCover']) selected = removeWidget(selected, id);
  assert.deepEqual(selected, ['temperature']);
  assert.deepEqual(addWidget([], 'wind'), ['temperature', 'wind']);
});

test('intervals must cover the whole hour; no nearest-value or partial-window filling', () => {
  const bundle = fixture();
  bundle.details.series.windGust = [interval(8, -.5, 1), interval(10, 1, 2)];
  const result = prepareHourlyWidgets(bundle);
  assert.equal(result.rows.get(start).values.windGust, undefined);
  assert.equal(result.rows.get(start + HOUR).values.windGust.value, 10);
  assert.equal(result.rows.get(start + 2 * HOUR).values.windGust.value, 10);
  assert.ok(result.available.has('windGust'));
});

test('amounts require exact boundaries and never spread or repeat a six-hour total', () => {
  const bundle = fixture();
  bundle.details.series.precipitationAmount = [interval(12, 0, 6)];
  bundle.details.series.snowfallAmount = [interval(2, .1, 1)];
  assert.ok(!prepareHourlyWidgets(bundle).available.has('precipAmount'));
  assert.ok(!prepareHourlyWidgets(bundle).available.has('snowAmount'));
  bundle.details.series.precipitationAmount.push(interval(0, 1));
  bundle.details.series.snowfallAmount.push(interval(7.62, 2));
  const result = prepareHourlyWidgets(bundle);
  assert.ok(result.available.has('precipAmount'));
  assert.equal(result.rows.get(start).values.precipAmount, undefined);
  assert.equal(result.rows.get(start + HOUR).values.precipAmount.value, 0);
  assert.equal(result.rows.get(start + 2 * HOUR).values.precipAmount, undefined);
  assert.equal(formatWidget('snowAmount', result.rows.get(start + 2 * HOUR), units).text, '0.3 in');
});

test('optional series require matching coordinates and retain native metadata', () => {
  const bundle = fixture();
  bundle.details.series.windGust = [interval(10, 0, 3)];
  let result = firstRow(bundle);
  assert.deepEqual(result.values.windGust, { ...interval(10, 0, 3), estimated: false });
  bundle.details.location.lon = 20;
  result = firstRow(bundle);
  assert.equal(result.values.windGust, undefined);
  assert.equal(result.values.feelsLike.value, 20);
});

test('repeated local DST hours remain separate absolute instants', () => {
  const bundle = fixture();
  bundle.details.series.cloudCover = [interval(10), interval(80, 1)];
  const result = prepareHourlyWidgets(bundle);
  assert.equal(result.rows.size, 3);
  assert.equal(result.rows.get(start).values.cloudCover.value, 10);
  assert.equal(result.rows.get(start + HOUR).values.cloudCover.value, 80);
});

test('Now feels-like/dew point use only current values, including missing values', () => {
  const bundle = fixture();
  bundle.current.feelsLike = null;
  bundle.current.dewPoint = null;
  bundle.details.series.apparentTemperature = [interval(25, 0, 3, 'Steadman calculation')];
  bundle.details.series.dewPoint = [interval(10, 0, 3)];
  const result = prepareHourlyWidgets(bundle);
  assert.equal(result.rows.get(start).values.feelsLike, undefined);
  assert.equal(result.rows.get(start).values.dewPoint, undefined);
  assert.match(formatWidget('feelsLike', result.rows.get(start + HOUR), units).accessible, /estimated/);
});

test('zero is usable; nonfinite, negative amounts and invalid percentages are missing', () => {
  for (const id of ['temperature', 'humidity', 'windGust', 'uvIndex', 'precipAmount', 'snowAmount']) {
    assert.equal(validValue(id, 0), true);
    for (const value of [null, undefined, NaN, Infinity, '0']) assert.equal(validValue(id, value), false);
  }
  for (const id of ['precipProbability', 'humidity', 'cloudCover']) {
    assert.equal(validValue(id, -1), false);
    assert.equal(validValue(id, 101), false);
  }
  for (const id of ['windGust', 'uvIndex', 'precipAmount', 'snowAmount']) assert.equal(validValue(id, -1), false);
  assert.equal(validValue('dewPoint', -100), true);
  const bundle = fixture();
  bundle.details.series.uvIndex = [interval(NaN), interval(-1, 1)];
  bundle.hourly[0].humidity = 101;
  const result = prepareHourlyWidgets(bundle);
  assert.equal(result.rows.get(start).values.humidity, undefined);
  assert.ok(!result.available.has('uvIndex'));
});

test('full-horizon availability is stable over missing hours; pressure/visibility observations do not qualify', () => {
  const bundle = fixture();
  bundle.details.series.uvIndex = [interval(null), interval(0, 2)];
  const result = prepareHourlyWidgets(bundle);
  assert.ok(result.available.has('uvIndex'));
  assert.equal(result.rows.get(start).values.uvIndex, undefined);
  assert.ok(!result.available.has('pressure'));
  assert.ok(!result.available.has('visibility'));
  assert.equal(formatWidget('pressure', firstRow(bundle), units).text, '—');
  delete bundle.details;
  assert.ok(!prepareHourlyWidgets(bundle).available.has('uvIndex'));
});

test('unit formatting converts canonical values once and preserves native wind ranges', () => {
  const bundle = fixture();
  bundle.hourly[0].temperature = -148;
  bundle.details.series.windGust = [interval(10)];
  bundle.details.series.precipitationAmount = [interval(1.016)];
  const row = firstRow(bundle);
  assert.equal(formatWidget('temperature', row, { ...units, tempUnit: 'C' }).text, '-100°');
  assert.match(formatWidget('temperature', row, units).accessible, /-148 degrees Fahrenheit/);
  assert.equal(formatWidget('windGust', row, units).text, '22 mph');
  assert.equal(formatWidget('windGust', row, { ...units, windSpeedUnit: 'km/h' }).text, '36 km/h');
  assert.equal(formatWidget('windGust', row, { ...units, windSpeedUnit: 'kts' }).text, '19 kts');
  assert.equal(formatWidget('wind', row, { ...units, windSpeedUnit: 'km/h' }).text, 'N 16–32 km/h');
  assert.match(formatWidget('wind', row, units).accessible, /from north 10 to 20 miles per hour/);
  assert.equal(formatWidget('precipAmount', row, units).text, '0.04 in');
  assert.equal(formatWidget('precipAmount', row, { ...units, tempUnit: 'C' }).text, '1.0 mm');
  assert.equal(formatWidget('feelsLike', row, units).text, 'Feels 68°');
  assert.equal(formatWidget('dewPoint', row, units).text, '50° DP');
});

test('missing labels are complete, Now forecast-only values have explicit provenance', () => {
  const bundle = fixture();
  bundle.details.series.cloudCover = [interval(0)];
  const row = firstRow(bundle);
  assert.deepEqual(formatWidget('windGust', row, units), { text: '—', accessible: 'Wind gust data unavailable', missing: true });
  assert.match(formatWidget('cloudCover', row, units).accessible, /Forecast for this hour/);
  assert.match(formatWidget('precipProbability', row, units).accessible, /0 percent.*Forecast for this hour/);
  assert.match(formatWidget('feelsLike', row, units).accessible, /estimated/);
  assert.doesNotMatch(formatWidget('temperature', row, units).accessible, /Forecast for this hour/);
  assert.equal(formatWidget('humidity', row, units).text, '62% RH');
});

test('calm/variable winds are preserved and unknown direction never becomes north', () => {
  assert.equal(usableWind('Calm', null), 'Calm');
  assert.equal(usableWind('N 0 mph', 0), 'Calm');
  assert.equal(usableWind('Variable 5 mph', 5), 'Variable 5 mph');
  assert.equal(usableWind('--', null), null);
  assert.equal(usableWind('N -5 mph', null), null);
  assert.equal(usableWind('N 5 mph', -5), null);
  const bundle = fixture();
  bundle.hourly[0].wind = '5 mph';
  bundle.hourly[0].windDirectionDegrees = null;
  assert.equal(formatWidget('wind', firstRow(bundle), units).accessible, 'Wind 5 miles per hour');
});
