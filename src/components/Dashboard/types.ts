import type { ForecastBundle } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';

export interface DashboardLocation {
  lat: number;
  lon: number;
  name: string;
  source: 'gps' | 'manual';
}

export interface SourceState<T> {
  data: T;
  updatedAt: string | null;
  error: string | null;
  loading: boolean;
  stale: boolean;
}

export type OutlookKind = 'spc' | 'wpc-ero' | 'wpc-winter';

export interface OutlookHit {
  kind: OutlookKind;
  title: string;
  summary: string;
  technical: string;
  priority: number;
  /** Product day, where 1 is today. */
  day?: number;
  /** The product's own category, e.g. `SLGT`, `Slight` or `MODERATE`. */
  level?: string;
}

export interface NearbyStorm {
  id: string | number;
  lat: number;
  lon: number;
  distanceMiles: number;
  direction: string;
  motion: string | null;
  probability: number | null;
  label: string;
}

export interface DashboardWeatherState {
  alerts: SourceState<NWSAlertFeature[]>;
  forecast: SourceState<ForecastBundle | null>;
  outlook: SourceState<OutlookHit[]>;
  storms: SourceState<NearbyStorm[]>;
}
