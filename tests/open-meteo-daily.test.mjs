import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchOpenMeteoDailyForecast, extendDailyForecast } from '../src/utils/api/open-meteo-daily.ts';

test('daily extension preserves NWS days and appends only later dates up to ten', () => {
  for (const count of [7, 8]) {
    const nws = Array.from({ length: count }, (_, i) => ({ key: `2026-09-${String(i + 1).padStart(2, '0')}`, high: 70 }));
    const meteo = Array.from({ length: 10 }, (_, i) => ({ key: `2026-09-${String(i + 1).padStart(2, '0')}`, high: 80 }));
    const result = extendDailyForecast(nws, meteo);
    assert.equal(result.length, 10);
    assert.deepEqual(result.slice(0, count), nws);
    assert.deepEqual(result.slice(count), meteo.slice(count));
    assert.deepEqual(extendDailyForecast(nws, []), nws);
  }
});

test('daily request uses local calendar dates, Fahrenheit and mph, and preserves missing values', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('forecast_days'), '10');
    assert.equal(url.searchParams.get('timezone'), 'America/Los_Angeles');
    assert.equal(url.searchParams.get('temperature_unit'), 'fahrenheit');
    assert.equal(url.searchParams.get('wind_speed_unit'), 'mph');
    return new Response(JSON.stringify({ daily: {
      time: ['2026-09-18', '2026-09-19'],
      temperature_2m_max: [80.6, null], temperature_2m_min: [60.2, null],
      weather_code: [95, 71], precipitation_probability_max: [65, null],
      wind_speed_10m_max: [12.6, null], wind_direction_10m_dominant: [270, null],
    } }));
  });
  const days = await fetchOpenMeteoDailyForecast(34, -118, 'America/Los_Angeles');
  assert.equal(days[0].key, '2026-09-18');
  assert.equal(days[0].day, 'Fri');
  assert.equal(days[0].high, 81);
  assert.equal(days[0].low, 60);
  assert.equal(days[0].category, 'thunder');
  assert.equal(days[0].wind, 'W 13 mph');
  assert.equal(days[1].category, 'snow');
  assert.equal(days[1].high, null);
  assert.equal(days[1].precipitation, null);
  assert.equal(days[1].wind, '--');
});

test('daily request rejects failed and incomplete responses', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await assert.rejects(fetchOpenMeteoDailyForecast(34, -118, 'America/Los_Angeles'), /503/);
  mock.mock.mockImplementation(async () => new Response(JSON.stringify({ daily: { time: [] } })));
  await assert.rejects(fetchOpenMeteoDailyForecast(34, -118, 'America/Los_Angeles'), /incomplete/);
});

test('October 1 extended card and chart use matching Open-Meteo data despite overlapping NWS grid', async t => {
  const { fetchOpenMeteoDailyForecastWithUv, detailsForDailyForecast } = await import('../src/utils/api/open-meteo-daily.ts');
  const { selectDay, chartSummary } = await import('../src/components/Forecast/daily-details/derive.ts');
  const { chartConfiguration } = await import('../src/components/Dashboard/daily-forecast/chart-config.ts');
  const { normalizeForecastDetails } = await import('../src/components/Forecast/daily-details/normalize.ts');
  const zone = 'America/New_York';
  const start = Date.parse('2026-10-01T00:00:00-04:00');
  const temperatures = Array.from({ length: 24 }, (_, i) => i === 15 ? 85.8 : 68.7);
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(url.searchParams.get('hourly').split(',').includes('temperature_2m'));
    return new Response(JSON.stringify({
      daily: { time: [start / 1000], temperature_2m_max: [85.8], temperature_2m_min: [68.7] },
      hourly: { time: temperatures.map((_, i) => start / 1000 + i * 3600), temperature_2m: temperatures,
        relative_humidity_2m: temperatures.map(() => 50), wind_speed_10m: temperatures.map(() => 5),
        weather_code: temperatures.map(() => 3), is_day: temperatures.map((_, i) => +(i >= 6 && i < 18)),
        precipitation_probability: temperatures.map(() => 0), uv_index: temperatures.map(() => 0) },
    }));
  });
  const forecast = await fetchOpenMeteoDailyForecastWithUv(40.9885, -73.8086, zone);
  const nws = normalizeForecastDetails([], { properties: { temperature: { uom: 'wmoUnit:degC', values: [{ validTime: '2026-10-01T04:00:00Z/PT24H', value: (75 - 32) * 5 / 9 }] } } }, { lat: 40.9885, lon: -73.8086 }, zone, null);
  const days = extendDailyForecast([{ key: '2026-09-30', high: 74 }], forecast.days);
  const card = days[1];
  assert.equal(card.high, 86);
  assert.equal(card.low, 69);
  const selected = detailsForDailyForecast(card, nws, forecast);
  const day = selectDay(selected, card.key, zone, start - 86400000);
  const config = chartConfiguration(day, 'temperature', { tempUnit: 'F', windSpeedUnit: 'mph' });
  const air = config.series.find(s => s.field === 'temperature');
  assert.equal(Math.round(Math.max(...air.intervals.map(i => i.value))), card.high);
  assert.equal(Math.round(Math.min(...air.intervals.map(i => i.value))), card.low);
  assert.ok(day.series.temperature.every(i => i.source === 'Open-Meteo'));
  assert.match(chartSummary(day, 'temperature', { tempUnit: 'F', windSpeedUnit: 'mph' }), /69 °F–86 °F/);
  assert.equal(day.points[15].condition, 'Overcast');
  assert.equal(day.series.precipitationProbability[0].value, 0);
  assert.equal(day.series.apparentTemperature[0].source, 'Steadman calculation');
  const celsius = chartConfiguration(day, 'temperature', { tempUnit: 'C', windSpeedUnit: 'km/h' });
  assert.equal(Math.round(Math.max(...celsius.series.find(s => s.field === 'temperature').intervals.map(i => i.value))), 30);
  assert.equal(detailsForDailyForecast(days[0], nws, forecast), nws);
  assert.equal(detailsForDailyForecast(card, nws, undefined), undefined);
});

test('missing extended hourly temperatures remain unavailable instead of borrowing NWS values', async t => {
  const { fetchOpenMeteoDailyForecastWithUv, detailsForDailyForecast } = await import('../src/utils/api/open-meteo-daily.ts');
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    daily: { time: ['2026-10-01'], temperature_2m_max: [85.8] },
    hourly: { time: [1790827200, 1790830800], temperature_2m: [null, '85.8'], uv_index: [0, -1] },
  })));
  const forecast = await fetchOpenMeteoDailyForecastWithUv(40.9885, -73.8086, 'America/New_York');
  const details = detailsForDailyForecast(forecast.days[0], { source: 'NWS' }, forecast);
  assert.deepEqual(details.series.temperature, []);
  assert.deepEqual(details.series.apparentTemperature, []);
  assert.equal(forecast.uvIntervals.length, 1);
  assert.equal(forecast.uvIntervals[0].value, 0);
});

test('future NWS cards switch with their graphs when NWS hourly coverage ends', async t => {
  const { fetchOpenMeteoDailyForecastWithUv, forecastDaysWithHourlyFallback, detailsForDailyForecast } = await import('../src/utils/api/open-meteo-daily.ts');
  const { selectDay } = await import('../src/components/Forecast/daily-details/derive.ts');
  const zone = 'America/New_York';
  const start = Date.parse('2026-10-01T00:00:00-04:00');
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    daily: { time: ['2026-10-01'], temperature_2m_max: [86], temperature_2m_min: [69] },
    hourly: { time: Array.from({ length: 25 }, (_, i) => start / 1000 + i * 3600),
      temperature_2m: Array.from({ length: 25 }, (_, i) => i === 15 ? 86 : 69),
      precipitation: Array.from({ length: 25 }, (_, i) => i === 15 ? 2 : 0) },
  })));
  const supplemental = await fetchOpenMeteoDailyForecastWithUv(40.9885, -73.8086, zone);
  const nwsCard = { key: '2026-10-01', high: 75, low: 60 };
  const nwsDetails = { series: { temperature: [{ start, end: start + 12 * 3600000, value: 24, source: 'NWS grid' }] } };
  const now = Date.parse('2026-09-24T12:00:00-04:00');
  const days = forecastDaysWithHourlyFallback([nwsCard], supplemental, nwsDetails, zone, now);
  assert.equal(days[0].source, 'Open-Meteo');
  assert.equal(days[0].high, 86);
  const selected = detailsForDailyForecast(days[0], nwsDetails, supplemental);
  const day = selectDay(selected, days[0].key, zone, now);
  assert.equal(Math.round(Math.max(...day.series.temperature.map(i => i.value * 9 / 5 + 32))), days[0].high);
  assert.equal(day.series.precipitationAmount.length, 24);
  assert.equal(day.series.precipitationAmount.reduce((sum, interval) => sum + interval.value, 0), 2);
  assert.equal(day.series.precipitationAmount.find(interval => interval.value === 2).start, start + 14 * 3600000);
  assert.equal(forecastDaysWithHourlyFallback([nwsCard], supplemental, { series: { temperature: [{ start, end: start + 24 * 3600000 }] } }, zone, now)[0], nwsCard);
  assert.equal(forecastDaysWithHourlyFallback([nwsCard], undefined, nwsDetails, zone, now)[0], nwsCard);
});

test('hourly cloud cover requests percentages, preserves clear skies, and omits invalid values', async t => {
  const { fetchOpenMeteoDailyForecastWithUv } = await import('../src/utils/api/open-meteo-daily.ts');
  const start = Date.parse('2026-10-01T04:00:00Z');
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(url.searchParams.get('hourly').split(',').includes('cloud_cover'));
    return new Response(JSON.stringify({
      daily: { time: ['2026-10-01'] },
      hourly: {
        time: Array.from({ length: 7 }, (_, i) => start / 1000 + i * 3600),
        cloud_cover: [0, 45, 100, null, -1, 101, '50'],
      },
    }));
  });
  const forecast = await fetchOpenMeteoDailyForecastWithUv(40, -74, 'America/New_York');
  assert.deepEqual(forecast.details.series.cloudCover.map(i => i.value), [0, 45, 100]);
  assert.equal(forecast.details.series.cloudCover[0].start, start);
  assert.equal(forecast.details.series.cloudCover[0].end, start + 3600000);
  assert.ok(forecast.details.series.cloudCover.every(i => i.source === 'Open-Meteo'));
  assert.deepEqual(forecast.details.points.map(p => p.cloudCover), [0, 45, 100, null, null, null, null]);
});
