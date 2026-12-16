import type { ForecastBundle, HourlyCard } from '@/components/Forecast/types';
import { withoutDuplicateNextHour } from './hourlyDisplay';

type EverydayCategory = 'pleasant' | 'warm' | 'cool' | 'chilly' | 'rainy' | 'snowy' | 'breezy' | 'cloudy' | 'sunny' | 'variable';

interface PracticalAction {
  id: string;
  category: 'clothing' | 'precipitation' | 'wind' | 'sun';
  priority: number;
  relevantPeriod: { start: number; end: number };
  action: string;
  /** A few words for a tile (the morning card); the home page shows `action`. */
  short: string;
  requiredForecastFields: string[];
}

const SHORT_ACTIONS: Record<string, string> = {
  removable_layers: 'Layers you can take off',
  later_jacket: 'Jacket for later',
  umbrella: 'Umbrella',
  possible_umbrella: 'Maybe an umbrella',
  showers_ending: 'Umbrella for the morning',
  heavy_rain: 'Rain jacket',
  snow_footwear: 'Boots with grip',
  freezing_precipitation: 'Leave early, icy',
  wind_resistant: 'Windbreaker',
  cool_breeze: 'Windbreaker',
  sun_protection: 'Sunscreen',
};
const SHORT_CLOTHING = ['Coat, gloves, hat', 'Winter coat', 'Warm jacket', 'Light jacket', 'Light layer', 'T-shirt weather', 'Light, breathable clothes'];

interface EverydayAnalysis {
  category: EverydayCategory;
  title: string;
  detail: string;
  actions: PracticalAction[];
  source: string;
}

const PRACTICAL_THRESHOLDS = {
  precipitationConsider: 30,
  precipitationBring: 50,
  windNoticeableMph: 10,
  windResistantMph: 20,
  uvProtection: 3,
  temperatureChangeF: 15,
} as const;

type ForecastHour = {
  card: HourlyCard;
  start: number;
  end: number;
  temperature: number;
  apparent: number | null;
  windMph: number | null;
  gustMph: number | null;
  uv: number | null;
  amountMm: number | null;
  daytime: boolean | null;
  precipitationType: string | null;
};

function valid(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function localDate(time: number, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(time);
}

function periodAt(time: number, zone: string, now: number): string {
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: zone }).format(time));
  const laterDate = localDate(time, zone) !== localDate(now, zone);
  if (hour < 5) return 'overnight';
  if (hour < 12) return laterDate ? 'tomorrow morning' : 'this morning';
  if (hour < 17) return laterDate ? 'tomorrow afternoon' : 'this afternoon';
  if (hour < 21) return laterDate ? 'tomorrow evening' : 'this evening';
  return 'tonight';
}

function timeAt(time: number, zone: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: zone }).format(time);
}

function fieldAt(forecast: ForecastBundle, field: 'windGust' | 'uvIndex' | 'precipitationAmount', time: number): number | null {
  const interval = forecast.details?.series[field].find(item => item.start <= time && item.end > time);
  // A multi-hour accumulation cannot establish which hour will be wet.
  if (field === 'precipitationAmount' && interval && interval.end - interval.start > 90 * 60_000) return null;
  return interval ? interval.value : null;
}

function forecastHours(forecast: ForecastBundle, now: number): ForecastHour[] {
  const issuedAt = forecast.hourlyUpdatedAt ? Date.parse(forecast.hourlyUpdatedAt) : NaN;
  if (Number.isFinite(issuedAt) && now - issuedAt > 12 * 3_600_000) return [];
  const points = forecast.details?.points ?? [];
  return withoutDuplicateNextHour(forecast.hourly, now).flatMap((card): ForecastHour[] => {
    const parsed = Date.parse(card.time);
    if (!Number.isFinite(parsed) || parsed > now + 12 * 3_600_000 || parsed < now - 3_600_000) return [];
    const start = card.isNow ? now : parsed;
    if (start < now - 60_000) return [];
    const point = points.find(item => Date.parse(item.timestamp) <= parsed && Date.parse(item.intervalEnd) > parsed);
    const temperature = card.isNow && valid(forecast.current.temperature) ? forecast.current.temperature : card.temperature;
    if (!valid(temperature)) return [];
    const amount = fieldAt(forecast, 'precipitationAmount', parsed);
    const gust = fieldAt(forecast, 'windGust', parsed);
    return [{
      card, start, end: start + 3_600_000, temperature,
      apparent: card.isNow && valid(forecast.current.feelsLike) ? forecast.current.feelsLike : valid(point?.apparentTemperature) ? point.apparentTemperature * 9 / 5 + 32 : null,
      windMph: valid(card.windSpeedMph) ? card.windSpeedMph : null,
      gustMph: valid(gust) ? gust / 0.44704 : null,
      uv: fieldAt(forecast, 'uvIndex', parsed),
      amountMm: amount,
      daytime: point?.isDaytime ?? null,
      precipitationType: point?.precipitationType ?? null,
    }];
  }).sort((a, b) => a.start - b.start);
}

function clothingBand(temperature: number): number {
  if (temperature < 20) return 0;
  if (temperature < 40) return 1;
  if (temperature < 50) return 2;
  if (temperature < 60) return 3;
  if (temperature < 70) return 4;
  if (temperature < 80) return 5;
  if (temperature < 90) return 6;
  return 7;
}

function clothingAction(band: number): string | null {
  return [
    'Wear an insulated coat, gloves, and a warm hat',
    'Wear a winter coat and consider gloves or a hat',
    'Wear a warm jacket or multiple layers',
    'A light jacket or sweater may be useful',
    'A light layer may be useful',
    'Light everyday clothing should be comfortable',
    'Wear lightweight, breathable clothing',
    null,
  ][band];
}

function wet(hour: ForecastHour): boolean {
  return (valid(hour.card.precipitation) && hour.card.precipitation >= PRACTICAL_THRESHOLDS.precipitationConsider)
    || (valid(hour.amountMm) && hour.amountMm > 0)
    || ['rain', 'light-rain', 'heavy-rain', 'drizzle', 'snow', 'sleet', 'freezing-rain'].includes(hour.card.category);
}

function makeAction(id: string, category: PracticalAction['category'], priority: number, hour: ForecastHour, action: string, requiredForecastFields: string[], short = SHORT_ACTIONS[id]): PracticalAction {
  return { id, category, priority, relevantPeriod: { start: hour.start, end: hour.end }, action, short, requiredForecastFields };
}

/** Forecast-derived advice, separate from hazard ranking and briefing selection. */
export function generatePracticalActions(forecast: ForecastBundle | null, now = Date.now()): PracticalAction[] {
  if (!forecast || !valid(forecast.current.temperature)) return [];
  const hours = forecastHours(forecast, now);
  if (!hours.length) return [];
  const zone = forecast.location.timeZone;
  const first = hours[0];
  const firstBand = clothingBand(first.apparent ?? first.temperature);
  const actions: PracticalAction[] = [];
  const later = hours.find(hour => hour.start >= now + 3 * 3_600_000 && Math.abs(hour.temperature - first.temperature) >= PRACTICAL_THRESHOLDS.temperatureChangeF && clothingBand(hour.apparent ?? hour.temperature) !== firstBand);
  if (later && clothingBand(later.apparent ?? later.temperature) > firstBand && firstBand <= 3) {
    actions.push(makeAction('removable_layers', 'clothing', 2, first, `Wear a jacket now and choose layers you can remove ${periodAt(later.start, zone, now)}`, ['temperature']));
  } else if (later && clothingBand(later.apparent ?? later.temperature) < firstBand) {
    actions.push(makeAction('later_jacket', 'clothing', 2, later, `Bring a jacket if you will be outdoors ${periodAt(later.start, zone, now)}`, ['temperature']));
  } else if (firstBand < 7) {
    const advice = clothingAction(firstBand);
    if (advice) actions.push(makeAction('clothing', 'clothing', 4, first, advice, ['temperature'], SHORT_CLOTHING[firstBand]));
  }

  const firstWet = hours.find(wet);
  if (firstWet) {
    const chance = firstWet.card.precipitation;
    const snow = firstWet.card.category === 'snow' || firstWet.precipitationType === 'snow';
    const freezing = firstWet.card.category === 'freezing-rain' || firstWet.card.category === 'sleet' || /freezing|sleet/i.test(firstWet.precipitationType ?? '');
    const heavy = firstWet.card.category === 'heavy-rain' || (valid(firstWet.amountMm) && firstWet.amountMm >= 5);
    const timing = firstWet.start > now + 90 * 60_000 ? ` ${periodAt(firstWet.start, zone, now)}` : '';
    const endingSoon = firstWet.start < now + 90 * 60_000 && hours.slice(-2).every(hour => !wet(hour));
    if (freezing) actions.push(makeAction('freezing_precipitation', 'precipitation', 1, firstWet, 'Allow extra travel time and watch for slippery surfaces', ['precipitation_type']));
    else if (snow) actions.push(makeAction('snow_footwear', 'precipitation', 2, firstWet, `Wear warm footwear with good traction${timing}`, ['precipitation_type']));
    else if (heavy) actions.push(makeAction('heavy_rain', 'precipitation', 2, firstWet, `Wear waterproof clothing and allow extra travel time${timing}`, ['precipitation_amount']));
    else if (endingSoon) actions.push(makeAction('showers_ending', 'precipitation', 3, firstWet, 'Rain protection may only be needed for early outdoor activities', ['precipitation_timing']));
    else if ((chance ?? 0) >= PRACTICAL_THRESHOLDS.precipitationBring || (firstWet.amountMm ?? 0) > 0 || ['rain', 'light-rain', 'drizzle'].includes(firstWet.card.category)) {
      actions.push(makeAction('umbrella', 'precipitation', 2, firstWet, `Bring an umbrella or rain jacket if heading outdoors${timing}`, ['precipitation_probability_or_amount_or_condition']));
    } else if ((chance ?? 0) >= PRACTICAL_THRESHOLDS.precipitationConsider) {
      actions.push(makeAction('possible_umbrella', 'precipitation', 3, firstWet, `Consider an umbrella if spending time outdoors${timing}`, ['precipitation_probability']));
    }
  }

  const wind = hours.find(hour => (hour.windMph ?? 0) >= PRACTICAL_THRESHOLDS.windNoticeableMph || (hour.gustMph ?? 0) >= 25);
  if (wind && (wind.windMph ?? 0) >= PRACTICAL_THRESHOLDS.windResistantMph) {
    actions.push(makeAction('wind_resistant', 'wind', 2, wind, 'Wear wind-resistant clothing and secure lightweight outdoor items', ['wind_speed']));
  } else if (wind && (wind.apparent ?? wind.temperature) < 65) {
    actions.push(makeAction('cool_breeze', 'wind', 3, wind, 'A wind-resistant jacket may help in exposed areas', ['wind_speed', 'temperature']));
  }

  const sunny = hours.filter(hour => hour.daytime === true && valid(hour.uv) && hour.uv >= PRACTICAL_THRESHOLDS.uvProtection);
  const peak = sunny.sort((a, b) => (b.uv ?? 0) - (a.uv ?? 0))[0];
  if (peak) {
    const uv = peak.uv!;
    const advice = uv >= 8 ? 'Use broad-spectrum SPF 30+ sunscreen and sunglasses, and limit prolonged exposure during peak UV hours'
      : uv >= 6 ? 'Use broad-spectrum SPF 30+ sunscreen and sunglasses when outdoors'
        : 'Consider broad-spectrum SPF 30+ sunscreen and sunglasses when outdoors';
    actions.push(makeAction('sun_protection', 'sun', uv >= 6 ? 3 : 4, peak, advice, ['uv_index', 'daylight']));
  }
  return actions;
}

export function selectPracticalActions(actions: PracticalAction[], maxActions = 2): PracticalAction[] {
  const unique = new Map<string, PracticalAction>();
  for (const action of actions) if (!unique.has(action.category)) unique.set(action.category, action);
  return [...unique.values()].sort((a, b) => a.priority - b.priority || a.relevantPeriod.start - b.relevantPeriod.start).slice(0, maxActions);
}

export function analyzeEverydayWeather(forecast: ForecastBundle | null, now = Date.now()): EverydayAnalysis | null {
  if (!forecast || !valid(forecast.current.temperature)) return null;
  const hours = forecastHours(forecast, now);
  if (hours.length < 2 || hours[0].start > now + 2 * 3_600_000) return null;
  const zone = forecast.location.timeZone;
  const first = hours[0];
  const last = hours.at(-1)!;
  const temperatures = hours.map(hour => hour.temperature);
  const low = Math.min(...temperatures), high = Math.max(...temperatures);
  const wetHours = hours.filter(wet);
  const firstWet = wetHours[0];
  const isSnow = firstWet?.card.category === 'snow' || firstWet?.precipitationType === 'snow';
  const firstBand = clothingBand(first.temperature);
  const lastBand = clothingBand(last.temperature);
  const meaningfulTemperatureChange = Math.abs(last.temperature - first.temperature) >= PRACTICAL_THRESHOLDS.temperatureChangeF && firstBand !== lastBand;
  const conditionCounts = new Map<string, number>();
  for (const hour of hours) conditionCounts.set(hour.card.category, (conditionCounts.get(hour.card.category) ?? 0) + 1);
  const sunnyCount = (conditionCounts.get('clear-day') ?? 0) + (conditionCounts.get('partly-cloudy-day') ?? 0);
  const cloudyCount = (conditionCounts.get('cloud') ?? 0) + (conditionCounts.get('cloud-night') ?? 0);
  const breezy = hours.filter(hour => (hour.windMph ?? 0) >= PRACTICAL_THRESHOLDS.windNoticeableMph).length >= Math.ceil(hours.length / 2);
  let category: EverydayCategory;
  let title: string;
  if (firstWet && firstWet.start > now + 90 * 60_000) {
    category = isSnow ? 'snowy' : 'rainy';
    title = `${isSnow ? 'Light snow' : 'Rain'} expected ${periodAt(firstWet.start, zone, now)}`;
  } else if (firstWet && !wet(last)) {
    category = isSnow ? 'snowy' : 'rainy';
    title = `${isSnow ? 'Snow' : 'Showers'} ending ${periodAt(wetHours.at(-1)!.end, zone, now)}`;
  } else if (firstWet) {
    category = isSnow ? 'snowy' : 'rainy';
    title = isSnow ? 'Light snow possible' : 'Showers expected';
  } else if (meaningfulTemperatureChange) {
    category = 'variable';
    title = last.temperature > first.temperature ? 'A cool start followed by warmer weather' : `Temperatures turning cooler ${periodAt(last.start, zone, now)}`;
  } else if (breezy && high < 70) {
    category = 'breezy'; title = 'A breezy and cool day ahead';
  } else if (high >= 80) {
    category = 'warm'; title = sunnyCount > cloudyCount ? 'Warm and sunny weather ahead' : 'A warm day ahead';
  } else if (high < 50) {
    category = 'chilly'; title = 'Chilly weather ahead';
  } else if (high < 60) {
    category = 'cool'; title = 'A cool day ahead';
  } else if (cloudyCount > hours.length / 2) {
    category = 'cloudy'; title = 'Mostly cloudy conditions ahead';
  } else if (sunnyCount > hours.length / 2 && high >= 70) {
    category = 'pleasant'; title = first.daytime === false ? 'Comfortable conditions overnight' : 'Pleasant weather today';
  } else if (sunnyCount > hours.length / 2) {
    category = 'sunny'; title = 'Sunny weather ahead';
  } else {
    category = 'pleasant'; title = 'Comfortable weather ahead';
  }
  const conditions = first.card.shortForecast && first.card.shortForecast !== 'Forecast unavailable' ? first.card.shortForecast.toLowerCase() : null;
  const temperatureText = high - low >= 8
    ? `Temperatures will range from about ${Math.round(low)}°F to ${Math.round(high)}°F over the next 12 hours.`
    : `Temperatures will remain near ${Math.round(first.temperature)}°F over the next several hours.`;
  const changeText = firstWet && firstWet.start > now + 90 * 60_000
    ? ` ${isSnow ? 'Snow' : 'Rain'} may arrive around ${timeAt(firstWet.start, zone)}.`
    : firstWet && !wet(last) ? ` Conditions should improve after about ${timeAt(wetHours.at(-1)!.end, zone)}.`
      : meaningfulTemperatureChange ? ` It will feel ${last.temperature > first.temperature ? 'warmer' : 'cooler'} ${periodAt(last.start, zone, now)}.` : '';
  return { category, title, detail: `${temperatureText}${conditions ? ` Current conditions are ${conditions}.` : ''}${changeText}`, actions: generatePracticalActions(forecast, now), source: forecast.details?.source === 'Open-Meteo' ? 'Open-Meteo' : 'National Weather Service' };
}
