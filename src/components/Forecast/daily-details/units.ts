import type { AppSettings } from '@/hooks/useSettings';
import type { ForecastField } from './types';
import { windLabel } from '@/utils/units/displayUnits';

export type DisplayUnits = Pick<AppSettings, 'tempUnit' | 'windSpeedUnit'>;
export function displayValue(value: number, field: ForecastField, units: DisplayUnits): number {
  if (['temperature', 'apparentTemperature', 'dewPoint'].includes(field)) return units.tempUnit === 'F' ? value * 9 / 5 + 32 : value;
  if (field === 'windSpeed' || field === 'windGust') return value * (units.windSpeedUnit === 'mph' ? 2.2369362921 : units.windSpeedUnit === 'kts' ? 1.9438444924 : 3.6);
  // Until a separate precipitation setting exists, °F uses inches and °C uses mm.
  if (field === 'precipitationAmount' || field === 'snowfallAmount') return units.tempUnit === 'F' ? value / 25.4 : value;
  return value;
}
export function unitLabel(field: ForecastField, units: DisplayUnits): string {
  if (['temperature', 'apparentTemperature', 'dewPoint'].includes(field)) return `°${units.tempUnit}`;
  if (field === 'windSpeed' || field === 'windGust') return units.windSpeedUnit;
  if (field === 'precipitationAmount' || field === 'snowfallAmount') return units.tempUnit === 'F' ? 'in' : 'mm';
  if (field === 'relativeHumidity' || field === 'precipitationProbability' || field === 'cloudCover') return '%';
  return field === 'windDirection' ? '°' : '';
}
export function formatValue(value: number | null, field: ForecastField, units: DisplayUnits): string {
  if (value == null) return 'Unavailable';
  const amount = field === 'precipitationAmount' || field === 'snowfallAmount';
  const number = displayValue(value, field, units);
  return `${amount ? number.toFixed(units.tempUnit === 'F' ? 2 : 1) : Math.round(number)}${unitLabel(field, units) === '%' ? '' : ' '}${unitLabel(field, units)}`.trim();
}
export function fahrenheitLabel(value: number | null, units: DisplayUnits): string {
  return value == null ? '—' : `${Math.round(displayValue((value - 32) * 5 / 9, 'temperature', units))}°`;
}
export function convertWindLabel(label: string, units: DisplayUnits): string {
  return label.replace(/(\d+(?:\.\d+)?)(?:\s+to\s+(\d+(?:\.\d+)?))?\s*mph\b/gi, (_, first: string, last?: string) => `${Math.round(displayValue(Number(first) * 0.44704, 'windSpeed', units))}${last ? `–${Math.round(displayValue(Number(last) * 0.44704, 'windSpeed', units))}` : ''} ${windLabel(units.windSpeedUnit)}`);
}
export function convertNarrative(text: string, units: DisplayUnits): string {
  return convertWindLabel(text, units).replace(/(-?\d+(?:\.\d+)?)\s*(?:°\s*F|degrees? Fahrenheit)\b/gi, (_, n: string) => formatValue((Number(n) - 32) * 5 / 9, 'temperature', units))
    .replace(/\b(high|low|temperature)\s+(near|around|of)\s+(-?\d+)\b/gi, (_, kind: string, near: string, n: string) => `${kind} ${near} ${formatValue((Number(n) - 32) * 5 / 9, 'temperature', units)}`);
}
