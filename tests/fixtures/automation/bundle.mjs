// Expands a compact day spec (tests/fixtures/automation/*.json) into the
// ForecastBundle the dashboard builds from NWS: hourly cards from `now` on,
// hourly detail points for 6 AM to 9 PM local, and today's high and low.
import { readFileSync } from 'node:fs';

const FIELDS = ['temperature', 'apparentTemperature', 'precipitationProbability', 'precipitationAmount', 'snowfallAmount', 'windSpeed', 'windGust', 'windDirection', 'relativeHumidity', 'uvIndex', 'dewPoint', 'cloudCover'];
const HOUR = 3_600_000;
/** EDT; every fixture date is in October. */
const OFFSET_HOURS = 4;

export function loadDay(name) {
  return JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'));
}

function categoryFor(spec, hour, pop) {
  if (spec.thunder?.includes(hour)) return 'thunder';
  if (pop >= 50) return 'rain';
  if (pop >= 30) return 'light-rain';
  return spec.sky === 'thunder' ? 'cloud' : spec.sky;
}

const MS_PER_MPH = 0.44704;

/** Tomorrow's daily row: a spec's own `tomorrow`, else a cooler, cloudy day. */
function tomorrowRow(spec, date) {
  const next = spec.tomorrow ?? { high: spec.high - 4, low: spec.low - 3, sky: 'cloud', text: 'Mostly Cloudy' };
  const key = new Date(Date.parse(`${date}T00:00:00Z`) + 24 * HOUR).toISOString().slice(0, 10);
  return { key, day: 'Tomorrow', date: key, high: next.high, low: next.low, wind: spec.wind, precipitation: 10, category: next.sky, shortForecast: next.text };
}

/** The day's wind label as m/s: it builds to a peak at 1 PM, gusts half again as hard, and blows from the west-northwest. */
function windAt(spec, hour) {
  const base = Number(spec.wind.match(/(\d+) mph/)[1]);
  const mph = base * (0.6 + 0.4 * Math.sin(Math.PI * (hour - 6) / 15));
  return { windSpeed: mph * MS_PER_MPH, windGust: mph * 1.5 * MS_PER_MPH, windDirection: 292.5 };
}

const ZONE = 'America/New_York';
const WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' });

const addDays = (key, days) => new Date(Date.parse(`${key}T00:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);

/** The UTC instant of a local hour on `key`, with that date's own offset, so a week can cross a DST change. */
function localHour(key, hour) {
  const noon = Date.parse(`${key}T12:00:00Z`);
  const local = Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(noon));
  return Date.parse(`${key}T00:00:00Z`) + (hour + 12 - local) * HOUR;
}

/**
 * The days after the spec's date, from `spec.week`: one daily row each, and hourly detail points
 * for 6 AM to 9 PM. Each day is `{ high, low, sky, pop, wetFrom?, gust?, text? }`: the daily chance
 * applies from `wetFrom` (default all day), and `gust` (mph) peaks at 2 PM.
 */
function weekDays(spec, date) {
  return spec.week.map((day, index) => {
    const key = addDays(date, index + 1);
    const row = {
      key, day: WEEKDAY.format(Date.parse(`${key}T12:00:00Z`)), date: key, high: day.high, low: day.low, wind: spec.wind,
      precipitation: day.pop, category: day.sky, shortForecast: day.text ?? 'Partly Sunny',
    };
    const points = Array.from({ length: 16 }, (_, slot) => {
      const hour = 6 + slot;
      const start = localHour(key, hour);
      const temp = day.low + (day.high - day.low) * Math.sin(Math.PI * Math.min(1, (hour - 6) / 9) / 2);
      const gust = day.gust ? day.gust * (1 - Math.abs(hour - 14) / 10) : null;
      return {
        ...Object.fromEntries(FIELDS.map(field => [field, null])),
        temperature: (Math.round(temp) - 32) * 5 / 9,
        windSpeed: 8 * MS_PER_MPH,
        windGust: gust == null ? null : gust * MS_PER_MPH,
        windDirection: 292.5,
        precipitationProbability: hour >= (day.wetFrom ?? 0) ? day.pop : 5,
        timestamp: new Date(start).toISOString(),
        intervalEnd: new Date(start + HOUR).toISOString(),
        precipitationType: null,
        condition: day.sky === 'snow' ? 'Snow' : day.pop >= 30 && hour >= (day.wetFrom ?? 0) ? 'Rain Showers' : 'Partly Sunny',
        isDaytime: hour >= 7 && hour < 18,
      };
    });
    return { row, points };
  });
}

export function buildBundle(spec) {
  const now = Date.parse(spec.now);
  const date = spec.now.slice(0, 10);
  const at = hour => Date.parse(`${date}T00:00:00Z`) + (hour + OFFSET_HOURS) * HOUR;
  const nowHour = Math.floor((now - at(0)) / HOUR);
  const hours = spec.pop.map((pop, index) => {
    const hour = 6 + index;
    return { hour, start: at(hour), pop, temp: spec.temp[index], category: categoryFor(spec, hour, pop) };
  });
  const later = hours.filter(item => item.hour >= nowHour);
  const first = later[0];
  const card = item => ({
    time: new Date(item.start).toISOString(),
    label: item.hour === nowHour ? 'Now' : `${item.hour % 12 || 12} ${item.hour < 12 ? 'AM' : 'PM'}`,
    temperature: item.temp,
    wind: spec.wind,
    windDirectionDegrees: null,
    windSpeedMph: Number(spec.wind.match(/(\d+) mph/)[1]),
    shortForecast: item.category === 'thunder' ? 'Thunderstorms' : item.pop >= 30 ? 'Rain' : 'Partly Sunny',
    humidity: 60,
    precipitation: item.pop,
    category: item.category,
    isNow: item.hour === nowHour,
  });
  const point = item => ({
    ...Object.fromEntries(FIELDS.map(field => [field, null])),
    temperature: (item.temp - 32) * 5 / 9,
    ...windAt(spec, item.hour),
    precipitationProbability: item.pop,
    timestamp: new Date(item.start).toISOString(),
    intervalEnd: new Date(item.start + HOUR).toISOString(),
    precipitationType: null,
    condition: item.category === 'thunder' ? 'Showers And Thunderstorms' : item.pop >= 30 ? 'Rain Showers' : 'Partly Sunny',
    isDaytime: item.hour >= 7 && item.hour < 18,
  });
  const week = spec.week ? weekDays(spec, date) : [];
  // With a week, today also reaches 10 PM, the end of Friday's game window.
  const tonight = spec.week ? [{ ...point(hours.at(-1)), timestamp: new Date(at(22)).toISOString(), intervalEnd: new Date(at(23)).toISOString(), temperature: (hours.at(-1).temp - 3 - 32) * 5 / 9 }] : [];
  const today = { key: date, day: 'Today', date, high: spec.high, low: spec.low, wind: spec.wind, precipitation: Math.max(...spec.pop), category: spec.sky, shortForecast: 'Today' };
  return {
    location: { city: 'Edgemont', state: 'NY', timeZone: 'America/New_York', lat: 41, lon: -73.8 },
    updatedAt: new Date(now - 45 * 60_000).toISOString(),
    hourlyUpdatedAt: new Date(now - 45 * 60_000).toISOString(),
    current: {
      temperature: first.temp, feelsLike: first.temp, shortForecast: 'Partly Sunny', wind: spec.wind,
      humidity: 60, dewPoint: null, pressure: null, visibility: null, category: first.category, cloudCoverPercent: null,
    },
    hourly: later.map(card),
    daily: spec.week ? [today, ...week.map(day => day.row)] : [today, tomorrowRow(spec, date)],
    details: {
      location: { lat: 41, lon: -73.8 }, timeZone: 'America/New_York', updatedAt: null, source: 'NWS', revision: 'test',
      points: [...hours.map(point), ...tonight, ...week.flatMap(day => day.points)], series: Object.fromEntries(FIELDS.map(field => [field, []])), diagnostics: [],
    },
  };
}
