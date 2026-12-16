import type { ReactNode } from 'react';
import type { HourlyCard } from '@/components/Forecast/types';
import type { ForecastInterval } from '@/components/Forecast/daily-details/types';
import type { DisplayUnits } from '@/components/Forecast/daily-details/units';

export const HOURLY_WIDGET_IDS = ['temperature', 'wind', 'precipProbability', 'humidity', 'feelsLike', 'windGust', 'dewPoint', 'cloudCover', 'uvIndex', 'precipAmount', 'snowAmount', 'visibility', 'pressure'] as const;
export type HourlyWidgetId = typeof HOURLY_WIDGET_IDS[number];
export type HourlyWidgetPreferences = { version: 1; widgets: HourlyWidgetId[] };
export type HourlyMeasurement = Omit<ForecastInterval, 'source'> & {
  source: ForecastInterval['source'] | 'Hourly card' | 'Current conditions';
  estimated?: boolean;
};
export type HourlyWidgetRow = {
  hour: HourlyCard;
  values: Partial<Record<HourlyWidgetId, HourlyMeasurement>>;
  wind: string | null;
};
export type HourlyWidgetData = { rows: Map<number, HourlyWidgetRow>; available: Set<HourlyWidgetId> };
export type FormattedWidget = { text: string; accessible: string; missing: boolean };
export type HourlyWidgetDefinition = {
  label: string;
  available: (row: HourlyWidgetRow) => boolean;
  format: (row: HourlyWidgetRow, units: DisplayUnits) => FormattedWidget;
  render: (row: HourlyWidgetRow, value: FormattedWidget) => ReactNode;
};
