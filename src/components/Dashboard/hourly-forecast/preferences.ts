import { HOURLY_WIDGET_IDS, type HourlyWidgetId, type HourlyWidgetPreferences } from './types';

export const STORAGE_KEY = 'edgewarn.hourly.widgets.v1';
export const DEFAULT_WIDGETS: readonly HourlyWidgetId[] = ['temperature', 'wind', 'precipProbability', 'humidity'];
export const MAX_WIDGETS = 6;
const REQUIRED_WIDGET: HourlyWidgetId = 'temperature';
export const defaultPreferences = (): HourlyWidgetPreferences => ({ version: 1, widgets: [...DEFAULT_WIDGETS] });
function withRequiredTemperature(widgets: HourlyWidgetId[]): HourlyWidgetId[] {
  return widgets.length <= MAX_WIDGETS && widgets[0] === REQUIRED_WIDGET && widgets.filter(id => id === REQUIRED_WIDGET).length === 1
    ? widgets
    : [REQUIRED_WIDGET, ...widgets.filter(id => id !== REQUIRED_WIDGET)].slice(0, MAX_WIDGETS);
}
export function validatePreferences(value: unknown): HourlyWidgetPreferences {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 || !('widgets' in value) || !Array.isArray(value.widgets)) return defaultPreferences();
  const valid = [...new Set(value.widgets.filter((id): id is HourlyWidgetId => HOURLY_WIDGET_IDS.includes(id)))];
  return value.widgets.length && !valid.length ? defaultPreferences() : { version: 1, widgets: withRequiredTemperature(valid).slice(0, MAX_WIDGETS) };
}
export function readPreferences(raw: string | null): HourlyWidgetPreferences {
  try { return validatePreferences(raw == null ? null : JSON.parse(raw)); } catch { return defaultPreferences(); }
}
export function addWidget(widgets: HourlyWidgetId[], id: HourlyWidgetId): HourlyWidgetId[] {
  const selected = withRequiredTemperature(widgets);
  return selected.length >= MAX_WIDGETS || selected.includes(id) || !HOURLY_WIDGET_IDS.includes(id) ? selected : [...selected, id];
}
export function removeWidget(widgets: HourlyWidgetId[], id: HourlyWidgetId): HourlyWidgetId[] {
  const selected = withRequiredTemperature(widgets);
  return id === REQUIRED_WIDGET ? selected : selected.filter(widget => widget !== id);
}
export function moveWidget(widgets: HourlyWidgetId[], id: HourlyWidgetId, target: number): HourlyWidgetId[] {
  const selected = withRequiredTemperature(widgets);
  const from = selected.indexOf(id);
  if (id === REQUIRED_WIDGET || from < 0 || target < 1 || target >= selected.length || !Number.isInteger(target) || from === target) return selected;
  const result = [...selected];
  result.splice(from, 1);
  result.splice(target, 0, id);
  return result;
}
