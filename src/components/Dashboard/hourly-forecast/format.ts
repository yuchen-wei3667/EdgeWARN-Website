import { convertWindLabel, displayValue, type DisplayUnits } from '@/components/Forecast/daily-details/units';
import type { ForecastField } from '@/components/Forecast/daily-details/types';
import type { FormattedWidget, HourlyWidgetId, HourlyWidgetRow } from './types';

export const WIDGET_LABELS: Record<HourlyWidgetId, string> = {
  temperature: 'Temperature', wind: 'Wind', precipProbability: 'Precipitation chance', humidity: 'Humidity', feelsLike: 'Feels like', windGust: 'Wind gust', dewPoint: 'Dew point', cloudCover: 'Cloud cover', uvIndex: 'UV index', precipAmount: 'Hourly precipitation', snowAmount: 'Hourly snowfall', visibility: 'Visibility', pressure: 'Pressure',
};
const fields: Partial<Record<HourlyWidgetId, ForecastField>> = { temperature: 'temperature', feelsLike: 'apparentTemperature', dewPoint: 'dewPoint', windGust: 'windGust', precipAmount: 'precipitationAmount', snowAmount: 'snowfallAmount' };
const compass: Record<string, string> = { N: 'north', NNE: 'north-northeast', NE: 'northeast', ENE: 'east-northeast', E: 'east', ESE: 'east-southeast', SE: 'southeast', SSE: 'south-southeast', S: 'south', SSW: 'south-southwest', SW: 'southwest', WSW: 'west-southwest', W: 'west', WNW: 'west-northwest', NW: 'northwest', NNW: 'north-northwest' };
export function formatWidget(id: HourlyWidgetId, row: HourlyWidgetRow, units: DisplayUnits): FormattedWidget {
  const measurement = row.values[id];
  const missing = { text: '—', accessible: `${WIDGET_LABELS[id]} data unavailable`, missing: true };
  if (id === 'wind') {
    if (row.wind == null) return missing;
    const text = convertWindLabel(row.wind, units);
    const expanded = text.replace(/\b(NNE|ENE|ESE|SSE|SSW|WSW|WNW|NNW|NE|SE|SW|NW|N|E|S|W)\b/g, direction => `from ${compass[direction]}`).replace(/mph\b/g, 'miles per hour').replace(/km\/h\b/g, 'kilometers per hour').replace(/kts\b/g, 'knots').replace(/–/g, ' to ');
    return { text, accessible: `Wind ${expanded}`, missing: false };
  }
  if (!measurement) return missing;
  const field = fields[id];
  const value = field ? displayValue(measurement.value, field, units) : measurement.value;
  const rounded = Math.round(value);
  let text: string;
  let spoken: string;
  if (id === 'temperature' || id === 'feelsLike' || id === 'dewPoint') {
    text = `${id === 'feelsLike' ? 'Feels ' : ''}${rounded}°${id === 'dewPoint' ? ' DP' : ''}`;
    spoken = `${rounded} degrees ${units.tempUnit === 'F' ? 'Fahrenheit' : 'Celsius'}`;
  } else if (id === 'windGust') {
    text = `${rounded} ${units.windSpeedUnit}`;
    spoken = `${rounded} ${units.windSpeedUnit === 'mph' ? 'miles per hour' : units.windSpeedUnit === 'kts' ? 'knots' : 'kilometers per hour'}`;
  } else if (id === 'precipAmount' || id === 'snowAmount') {
    const number = value.toFixed(units.tempUnit === 'F' ? id === 'snowAmount' ? 1 : 2 : 1);
    text = `${number} ${units.tempUnit === 'F' ? 'in' : 'mm'}`;
    spoken = `${number} ${units.tempUnit === 'F' ? 'inches' : 'millimeters'}`;
  } else if (id === 'uvIndex') {
    text = `UV ${rounded}`;
    spoken = String(rounded);
  } else {
    text = `${rounded}%${id === 'humidity' ? ' RH' : ''}`;
    spoken = `${rounded} percent${id === 'humidity' ? ' relative humidity' : ''}`;
  }
  const forecastNow = row.hour.isNow && !['temperature', 'humidity', 'feelsLike', 'dewPoint'].includes(id);
  return { text, accessible: `${WIDGET_LABELS[id]} ${spoken}${measurement.estimated ? ' (estimated)' : ''}${forecastNow ? '. Forecast for this hour.' : ''}`, missing: false };
}
