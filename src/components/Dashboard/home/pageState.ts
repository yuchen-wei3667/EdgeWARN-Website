import type { ForecastBundle } from '@/components/Forecast/types';
import type { ForecastFailure } from '../hooks/useDashboardWeather';
import type { DashboardLocation, SourceState } from '../types';

type PageState = 'empty' | 'loading' | 'error' | 'unsupported' | 'ready';

/**
 * What a forecast page shows: data (also when a later refresh failed), else the skeleton, an error with a retry,
 * the unsupported-place state or the empty state. Every page ends in one of these, never in "Loading…" for ever.
 */
export function pageState(location: DashboardLocation | null, forecast: SourceState<ForecastBundle | null>, failure: ForecastFailure | null): PageState {
  if (!location) return 'empty';
  if (forecast.data) return 'ready';
  if (forecast.loading) return 'loading';
  return failure === 'unsupported' ? 'unsupported' : 'error';
}
