import test from 'node:test';
import assert from 'node:assert/strict';
import { dayHazards, deriveDayHazards, officialFromHit } from '../src/components/Dashboard/daily-forecast/dayHazards.ts';
import { interpretOutlook } from '../src/components/Dashboard/utils/hazardInterpretation.ts';
import { outlookHitsAtPoint } from '../src/components/Dashboard/utils/outlookHits.ts';

const units = { tempUnit: 'F', windSpeedUnit: 'mph' };
const zone = 'America/Chicago';
const HOUR = 3_600_000;
const midnight = Date.parse('2026-10-04T05:00:00Z'); // 00:00 CDT on 2026-10-04
const row = (overrides = {}) => ({ key: '2026-10-04', day: 'Sunday', date: 'Oct 4', high: 80, low: 60, wind: 'S 5 mph', precipitation: 0, category: 'clear-day', shortForecast: 'Sunny', ...overrides });
const NO_FIELDS = ['temperature', 'apparentTemperature', 'precipitationProbability', 'precipitationAmount', 'snowfallAmount', 'windSpeed', 'windGust', 'windDirection', 'relativeHumidity', 'uvIndex', 'dewPoint', 'cloudCover'];
const interval = (hour, value, length = 1) => ({ start: midnight + hour * HOUR, end: midnight + (hour + length) * HOUR, value, source: 'NWS hourly' });
const point = (hour, condition, extra = {}) => ({ timestamp: new Date(midnight + hour * HOUR).toISOString(), intervalEnd: new Date(midnight + (hour + 1) * HOUR).toISOString(), condition, precipitationType: null, isDaytime: true, ...Object.fromEntries(NO_FIELDS.map(field => [field, null])), ...extra });
const makeDay = ({ points = [], series = {} } = {}) => ({
  date: '2026-10-04', timeZone: zone, start: midnight, end: midnight + 24 * HOUR, remainingStart: midnight, isToday: false, solar: null, points,
  series: { ...Object.fromEntries(NO_FIELDS.map(field => [field, []])), ...series },
});
const stormPoints = [16, 17, 18, 19, 20].map(hour => point(hour, 'Thunderstorms Likely'));

test('forecast hazards rank storm, winter, heat, cold, wind, then rain', () => {
  const day = makeDay({
    points: [...stormPoints, point(3, 'Freezing Rain')],
    series: {
      apparentTemperature: [interval(3, 40), interval(15, 36)],
      windGust: [interval(16, 20)],
      precipitationProbability: [interval(16, 80, 5)],
    },
  });
  const kinds = deriveDayHazards(day, row(), units).map(hazard => hazard.kind);
  assert.deepEqual(kinds, ['storm', 'winter', 'heat', 'wind', 'rain']);
});

test('storm hazards name a window and avoid NWS product words', () => {
  const [storm] = deriveDayHazards(makeDay({ points: stormPoints }), row(), units);
  assert.equal(storm.kind, 'storm');
  assert.equal(storm.chip, 'Storms');
  assert.match(storm.headline, /4–9 PM/);
  assert.deepEqual(storm.window, { start: midnight + 16 * HOUR, end: midnight + 21 * HOUR });
  for (const hazard of deriveDayHazards(makeDay({ points: stormPoints, series: { windGust: [interval(17, 22)] } }), row(), units)) {
    assert.doesNotMatch(`${hazard.chip} ${hazard.headline} ${hazard.detail}`, /\b(warning|watch|advisory|statement)\b/i);
  }
});

test('hazard thresholds reuse the heat/cold and planning thresholds', () => {
  const hotC = (90 - 32) * 5 / 9;
  const coldC = 0;
  const cutoff = (series) => deriveDayHazards(makeDay({ points: [point(12, 'Sunny')], series }), row(), units).map(hazard => hazard.kind);
  assert.deepEqual(cutoff({ apparentTemperature: [interval(12, hotC - 0.2)] }), []);
  assert.deepEqual(cutoff({ apparentTemperature: [interval(12, hotC)] }), ['heat']);
  assert.deepEqual(cutoff({ apparentTemperature: [interval(12, coldC)] }), ['cold']);
  assert.deepEqual(cutoff({ apparentTemperature: [interval(12, coldC + 0.2)] }), []);
  assert.deepEqual(cutoff({ windGust: [interval(12, 30 * 0.44704 - 0.1)] }), []);
  assert.deepEqual(cutoff({ windGust: [interval(12, 30 * 0.44704)] }), ['wind']);
  assert.deepEqual(cutoff({ windSpeed: [interval(12, 20 * 0.44704)] }), ['wind']);
  assert.deepEqual(cutoff({ precipitationProbability: [interval(12, 29)] }), []);
  assert.deepEqual(cutoff({ precipitationProbability: [interval(12, 30)] }), ['rain']);
});

test('snow only counts as winter with a real chance of it', () => {
  const snowy = chance => makeDay({ points: [point(9, 'Snow', { precipitationProbability: chance })] });
  assert.deepEqual(deriveDayHazards(snowy(20), row(), units).map(hazard => hazard.kind), []);
  const [snow] = deriveDayHazards(snowy(40), row(), units);
  assert.equal(snow.kind, 'winter');
  assert.equal(snow.chip, 'Snow');
});

test('days without hourly detail fall back to the daily row with no timing window', () => {
  const none = makeDay();
  assert.deepEqual(deriveDayHazards(none, row(), units), []);
  assert.deepEqual(deriveDayHazards(null, row({ category: 'thunder', precipitation: 70 }), units).map(hazard => hazard.kind), ['storm']);
  const rainy = deriveDayHazards(null, row({ category: 'rain', precipitation: 40 }), units);
  assert.deepEqual(rainy.map(hazard => hazard.kind), ['rain']);
  assert.equal(rainy[0].window, undefined);
  assert.deepEqual(deriveDayHazards(null, row({ wind: 'SW 15 to 25 mph' }), units).map(hazard => hazard.kind), ['wind']);
  assert.deepEqual(deriveDayHazards(null, row({ wind: 'SW 5 to 10 mph', precipitation: 20 }), units), []);
});

test('an official outlook beats every forecast-based hazard', () => {
  const day = makeDay({ points: stormPoints });
  const slight = interpretOutlook('spc', 'SLGT', 3);
  const result = dayHazards(row(), day, [slight], units);
  assert.equal(result.top, 'official');
  assert.equal(result.official.chip, 'SPC slight risk');
  assert.equal(result.derived[0].kind, 'storm', 'the forecast-based hazard is still listed second');
  assert.equal(dayHazards(row(), day, [], units).top, 'storm');
  assert.equal(dayHazards(row(), makeDay(), [], units).top, null);
});

test('official outlooks carry the product day and level', () => {
  const spc = officialFromHit(interpretOutlook('spc', 'SLGT', 3));
  assert.equal(spc.source, 'SPC Day 3 Convective Outlook, level 2 of 5');
  assert.equal(spc.headline, 'Slight risk of severe storms');
  assert.doesNotMatch(spc.detail, /today/);
  assert.equal(interpretOutlook('spc', 'SLGT').summary, 'Scattered severe thunderstorms are possible today.');
  assert.match(interpretOutlook('spc', 'SLGT').technical, /Day 1/);
  assert.equal(officialFromHit(interpretOutlook('wpc-ero', 'Slight Risk', 2)).chip, 'Excessive rain');
  assert.equal(officialFromHit(interpretOutlook('wpc-winter', 'MODERATE', 2)).chip, 'WSSI moderate');
  assert.equal(officialFromHit(interpretOutlook('spc', 'TSTM', 2)).chip, 'SPC thunderstorms');
  const strongest = dayHazards(row(), null, [interpretOutlook('wpc-winter', 'MINOR', 2), interpretOutlook('spc', 'ENH', 2)], units);
  assert.equal(strongest.official.chip, 'SPC enhanced risk');
});

test('outlook hits are chosen per point and keep the product day', () => {
  const square = (label) => ({ type: 'Feature', properties: { LABEL: label }, geometry: { type: 'Polygon', coordinates: [[[-100, 30], [-90, 30], [-90, 40], [-100, 40], [-100, 30]]] } });
  const hits = outlookHitsAtPoint({ lat: 35, lon: -95 }, [{ kind: 'spc', day: 3, data: { type: 'FeatureCollection', features: [square('MRGL'), square('SLGT')] } }]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].level, 'SLGT');
  assert.equal(hits[0].day, 3);
  assert.deepEqual(outlookHitsAtPoint({ lat: 10, lon: 10 }, [{ kind: 'spc', day: 3, data: { type: 'FeatureCollection', features: [square('SLGT')] } }]), []);
});
