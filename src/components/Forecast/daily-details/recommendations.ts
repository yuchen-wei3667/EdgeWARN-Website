import type { DayDetails } from './types';
import { daypartLabel, extrema, precipitationName, precipitationTiming, precipitationWindows } from './derive';

/** Product planning heuristics in canonical °C and m/s, not official warning thresholds. */
export const ADVICE_THRESHOLDS = { gust: 30 * 0.44704, sustained: 20 * 0.44704, hot: (90 - 32) * 5 / 9, cold: (40 - 32) * 5 / 9, jacket: (60 - 32) * 5 / 9, uv: 3 };
export interface PlanningTip { label: string; text: string }

export function recommendations(day: DayDetails): PlanningTip[] {
  const advice: PlanningTip[] = [];
  const conditions = day.points.map(p => p.condition ?? '').join(' ');
  if (/thunder/i.test(conditions)) advice.push({ label: 'Storms', text: 'Thunderstorms are forecast. Consider indoor options for exposed outdoor plans.' });
  else if (/freezing|sleet|ice pellets/i.test(conditions)) advice.push({ label: 'Travel', text: 'Freezing or mixed precipitation is forecast. Allow extra travel time and check official updates.' });

  const apparent = extrema(day, 'apparentTemperature');
  const temperature = apparent ?? extrema(day, 'temperature');
  if (temperature?.max != null && temperature.max >= ADVICE_THRESHOLDS.hot) advice.push({ label: 'Heat', text: 'Plan for water and breaks during the hottest part of the day.' });
  else if (temperature?.min != null && temperature.min <= ADVICE_THRESHOLDS.cold) advice.push({ label: 'Clothing', text: 'Warm layers may be useful during the colder parts of the day.' });
  else if (temperature?.min != null && temperature.min <= ADVICE_THRESHOLDS.jacket) advice.push({ label: 'Clothing', text: 'A light jacket may be useful during cooler hours.' });

  const wet = precipitationWindows(day);
  if (wet.length) {
    const kind = precipitationName(day);
    const timing = precipitationTiming(day, wet);
    const planTiming = timing === 'all day' || timing === 'at times throughout the day' ? 'throughout the day' : timing === 'at some point during the day' || timing === 'for the rest of the day' ? 'for later plans' : `for ${daypartLabel(wet, day.timeZone)} plans`;
    advice.push({ label: kind === 'precipitation' ? 'Precipitation' : 'Rain', text: kind === 'precipitation' ? `Check the forecast ${planTiming} and consider weather protection.` : `Consider bringing an umbrella ${planTiming}.` });
  }
  if ((extrema(day, 'windGust')?.max ?? -1) >= ADVICE_THRESHOLDS.gust || (extrema(day, 'windSpeed')?.max ?? -1) >= ADVICE_THRESHOLDS.sustained) advice.push({ label: 'Wind', text: 'Secure loose items and consider adjusting plans in exposed areas.' });
  if ((extrema(day, 'uvIndex')?.max ?? -1) >= ADVICE_THRESHOLDS.uv) advice.push({ label: 'Sun', text: 'Consider sun protection during forecast periods with elevated UV.' });
  return advice.slice(0, 3);
}
