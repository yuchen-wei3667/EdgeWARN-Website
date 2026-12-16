import { displayValue, unitLabel, type DisplayUnits } from '@/components/Forecast/daily-details/units';
import { precipitationName } from '@/components/Forecast/daily-details/derive';
import { VARIABLE_FIELDS, type DayDetails, type ForecastField, type ForecastInterval, type ForecastVariable } from '@/components/Forecast/daily-details/types';

export const VARIABLE_LABELS: Record<ForecastVariable, string> = { temperature: 'Temperature', precipitation: 'Precipitation', wind: 'Wind', humidity: 'Humidity', cloudCover: 'Cloud cover', uv: 'UV' };
const FIELD_LABELS: Record<ForecastField, string> = { temperature: 'Air temperature', apparentTemperature: 'Feels like', precipitationProbability: 'Chance', precipitationAmount: 'Amount (liquid equivalent)', snowfallAmount: 'Snow depth', windSpeed: 'Sustained', windGust: 'Gust', windDirection: 'Direction', relativeHumidity: 'Humidity', uvIndex: 'UV index', dewPoint: 'Dew point', cloudCover: 'Cloud cover' };
export interface ChartSeries { field: ForecastField; label: string; unit: string; intervals: ForecastInterval[]; color: string; dashed: boolean; bars: boolean; secondary: boolean }
export interface ChartConfiguration { series: ChartSeries[]; minimum: number; maximum: number; amountMaximum: number; unit: string }

/** Interpolate through the requested Fahrenheit thresholds, clamped at both ends. */
export function temperatureColor(value: number, unit: string): string {
  const fahrenheit = unit === '°F' ? value : value * 9 / 5 + 32;
  const stops = [
    { temperature: 32, color: [103, 232, 249] }, // existing blue
    { temperature: 50, color: [34, 197, 94] },
    { temperature: 66, color: [250, 204, 21] },
    { temperature: 80, color: [249, 115, 22] },
    { temperature: 94, color: [239, 68, 68] },
    { temperature: 104, color: [255, 105, 180] },
  ];
  const clamped = Math.min(104, Math.max(32, fahrenheit));
  const index = stops.findIndex((stop, i) => i < stops.length - 1 && clamped <= stops[i + 1].temperature);
  const lower = stops[index === -1 ? stops.length - 2 : index];
  const upper = stops[index === -1 ? stops.length - 1 : index + 1];
  const fraction = (clamped - lower.temperature) / (upper.temperature - lower.temperature);
  return `rgb(${lower.color.map((channel, i) => Math.round(channel + (upper.color[i] - channel) * fraction)).join(', ')})`;
}

export function chartConfiguration(day: DayDetails, variable: ForecastVariable, units: DisplayUnits): ChartConfiguration {
  const rain = precipitationName(day) !== 'precipitation';
  const series = VARIABLE_FIELDS[variable].filter(field => day.series[field].length).map(field => ({
    field, label: field === 'precipitationProbability' ? rain ? 'Rain chance' : 'Precipitation chance' : field === 'precipitationAmount' ? rain ? 'Rainfall' : 'Liquid equivalent' : FIELD_LABELS[field], unit: unitLabel(field, units),
    intervals: day.series[field].map(i => ({ ...i, value: displayValue(i.value, field, units) })),
    color: field === 'relativeHumidity' ? '#4ade80' : field === 'apparentTemperature' || field === 'windGust' ? '#fbbf24' : field === 'precipitationAmount' ? '#718aa4' : '#67e8f9',
    dashed: field === 'apparentTemperature' || field === 'windGust', bars: field === 'precipitationAmount', secondary: field === 'precipitationAmount',
  }));
  const values = series.filter(s => !s.secondary).flatMap(s => s.intervals.map(i => i.value));
  let minimum = 0, maximum = 1;
  if (variable === 'temperature' && values.length) { const min = Math.min(...values), max = Math.max(...values); const padding = Math.max(2, (max - min) * 0.15); minimum = Math.floor(min - padding); maximum = Math.ceil(max + padding); }
  else if (variable === 'humidity' || variable === 'precipitation' || variable === 'cloudCover') maximum = 100;
  else maximum = Math.max(variable === 'uv' ? 3 : 1, Math.ceil(Math.max(0, ...values) * 1.15));
  return { series, minimum, maximum, amountMaximum: Math.max(units.tempUnit === 'F' ? 0.01 : 0.1, ...series.filter(s => s.secondary).flatMap(s => s.intervals.map(i => i.value * 1.15))), unit: variable === 'precipitation' ? series.some(s => s.field === 'precipitationProbability') ? rain ? 'Rain chance (%)' : 'Precipitation chance (%)' : '' : variable === 'uv' ? 'UV index' : unitLabel(VARIABLE_FIELDS[variable][0], units) };
}

/** Join adjacent readings with straight lines; leave missing forecast intervals as gaps. */
export function intervalPath(intervals: ForecastInterval[], start: number, end: number, minimum: number, maximum: number, remainingStart: number): string {
  const x = (time: number) => (time - start) / (end - start) * 1000;
  const y = (value: number) => 200 - (value - minimum) / (maximum - minimum) * 200;
  const point = (time: number, value: number) => `${x(time).toFixed(2)},${y(value).toFixed(2)}`;
  const commands: string[] = [];
  let previous: { end: number; value: number; anchor: number } | null = null;
  for (const interval of intervals) {
    const left = Math.max(remainingStart, interval.start), right = Math.min(end, interval.end);
    if (right <= left) continue;
    if (!previous || previous.end !== left) {
      if (previous && previous.end > previous.anchor) commands.push(`L${point(previous.end, previous.value)}`);
      commands.push(`M${point(left, interval.value)}`);
    } else {
      commands.push(`L${point(left, interval.value)}`);
    }
    previous = { end: right, value: interval.value, anchor: left };
  }
  if (previous && previous.end > previous.anchor) commands.push(`L${point(previous.end, previous.value)}`);
  return commands.join(' ');
}
