import assert from 'node:assert/strict';
import test from 'node:test';

import { getOpenMeteoHourlyForecast } from '../src/utils/api/open-meteo-api.ts';
import { fetchOpenMeteoHourlyForecast, OPEN_METEO_CACHE_TTL_MS } from '@edgewarn/web-utils/net';

test('Open-Meteo hourly client requests local forecast data and preserves UTC instants', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl;
  globalThis.fetch = async (url) => {
    requestedUrl = new URL(url);
    return new Response(JSON.stringify({
      timezone: 'America/New_York',
      hourly: {
        time: [1789142400, 1789146000],
        temperature_2m: [72.4, null],
        relative_humidity_2m: [65, 80],
        precipitation_probability: [0, 60],
        wind_speed_10m: [5.5, 8],
        wind_direction_10m: [270, 315],
        weather_code: [0, 61],
        is_day: [1, 0],
      },
    }), { status: 200 });
  };

  try {
    const result = await fetchOpenMeteoHourlyForecast(40.7, -74);
    assert.equal(requestedUrl.origin, 'https://api.open-meteo.com');
    assert.equal(requestedUrl.searchParams.get('forecast_hours'), '48');
    assert.equal(requestedUrl.searchParams.get('timeformat'), 'unixtime');
    assert.equal(requestedUrl.searchParams.get('timezone'), 'auto');
    assert.equal(requestedUrl.searchParams.get('temperature_unit'), 'fahrenheit');
    assert.equal(requestedUrl.searchParams.get('wind_speed_unit'), 'mph');
    assert.match(requestedUrl.searchParams.get('hourly'), /relative_humidity_2m/);
    assert.equal(result.timeZone, 'America/New_York');
    assert.equal(result.hours[0].time, new Date(1789142400 * 1000).toISOString());
    assert.equal(result.hours[0].precipitationProbability, 0);
    assert.equal(result.hours[0].humidity, 65);
    assert.equal(result.hours[1].temperature, null);
    assert.equal(result.hours[1].isDay, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Open-Meteo hourly client rejects an incomplete response', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ timezone: 'UTC', hourly: { time: [] } }), { status: 200 });
  try {
    await assert.rejects(fetchOpenMeteoHourlyForecast(40.7, -74), /incomplete hourly forecast/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('hourly cache shares requests and refreshes only after 30 minutes', async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      timezone: 'UTC',
      hourly: { time: [1789142400], temperature_2m: [72], weather_code: [0], is_day: [1] },
    }), { status: 200 });
  };

  try {
    const [first, simultaneous] = await Promise.all([
      getOpenMeteoHourlyForecast(12.3441, 56.7841),
      getOpenMeteoHourlyForecast(12.3442, 56.7842),
    ]);
    assert.equal(calls, 1);
    assert.equal(first, simultaneous);
    assert.equal(await getOpenMeteoHourlyForecast(12.3441, 56.7841), first);
    assert.equal(calls, 1);

    await getOpenMeteoHourlyForecast(12.346, 56.7841);
    assert.equal(calls, 2, 'a different location requires its own request');

    Date.now = () => Date.parse(first.fetchedAt) + OPEN_METEO_CACHE_TTL_MS;
    await getOpenMeteoHourlyForecast(12.3441, 56.7841);
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
  }
});

test('a page reload reuses the saved response for the same location', async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = new Map();
  let calls = 0;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => saved.get(key) ?? null,
      setItem: (key, value) => saved.set(key, value),
    },
  });
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      timezone: 'America/New_York',
      hourly: { time: [1789142400], temperature_2m: [72], weather_code: [0], is_day: [1] },
    }), { status: 200 });
  };

  try {
    const first = await getOpenMeteoHourlyForecast(44.444, -72.222);
    assert.equal(calls, 1);
    assert.equal(saved.size, 1);

    // A new module instance has an empty memory cache, like a page reload.
    const reloadedClient = await import('../src/utils/api/open-meteo-api.ts?reload-test');
    const reloaded = await reloadedClient.getOpenMeteoHourlyForecast(44.444, -72.222);
    assert.deepEqual(reloaded, first);
    assert.equal(calls, 1);

    await reloadedClient.getOpenMeteoHourlyForecast(44.445, -72.222);
    assert.equal(calls, 2, 'a different location cannot use the saved response');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  }
});
