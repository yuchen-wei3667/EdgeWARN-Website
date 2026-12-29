'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MutableRefObject } from 'react';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { useDashboardLocation } from './hooks/useDashboardLocation';
import { useDashboardCore } from './hooks/useDashboardCore';
import { useDashboardWeather, type ForecastFailure } from './hooks/useDashboardWeather';
import { useDashboardDiscussions, type LocalDiscussion } from './hooks/useDashboardDiscussions';
import { useExtremeWeatherBrief, type DashboardBrief } from './hooks/useExtremeWeatherBrief';
import { useStormProbImpacts } from './hooks/useStormProbImpacts';
import { useLightningAssessment } from './hooks/useLightningAssessment';
import { isDashboardSignificantAlert, isDashboardTopBannerAlert } from '@edgewarn/web-utils/alerts';
import { useNearbyRivers } from './hooks/useNearbyRivers';
import type { NearbyRiver } from './utils/nearbyRivers';
import type { DashboardLocation, DashboardWeatherState, SourceState } from './types';
import type { ManualLocation } from '@/hooks/useManualLocation';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';

export type ExtremeStatus = 'none' | 'elevated' | 'warning';

interface DashboardContextValue {
  location: DashboardLocation | null;
  locationLoading: boolean;
  /** The one line under the search field after a locate tap failed; cleared by the next input. */
  locateError: string | null;
  clearLocateError: () => void;
  locating: boolean;
  selectManual: (selected: ManualLocation) => void;
  locate: () => void;
  apiRef: MutableRefObject<EdgeWARNAPI | null>;
  timestamps: string[];
  weather: DashboardWeatherState;
  /** Set when the forecast failed: `unsupported` outside the area NWS forecasts cover. */
  forecastFailure: ForecastFailure | null;
  /** Loads the forecast, alerts and outlooks again. */
  retryWeather: () => void;
  /** Official river gauges near the location, worst flooding first. */
  rivers: SourceState<NearbyRiver[]>;
  discussions: { data: LocalDiscussion[]; updatedAt: string | null; error: string | null; loading: boolean; stale: boolean };
  brief: DashboardBrief;
  briefLoading: boolean;
  hasNearbyThunderstorm: boolean;
  /** The place as every page shows it ("Tulsa, OK"). Null while it is still being resolved: show a skeleton. */
  placeName: string | null;
  timeZone: string | undefined;
  radarUpdatedAt: string | null;
  latestScanAt: string | null;
  handleRadarTimestamp: (timestamp: string | null) => void;
  extremeStatus: ExtremeStatus;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean | ((previous: boolean) => boolean)) => void;
  /** Set by "Choose city or ZIP"; the search field takes focus and clears it. */
  locationOpen: boolean;
  setLocationOpen: (open: boolean | ((previous: boolean) => boolean)) => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

function resolveExtremeStatus(weather: DashboardWeatherState): ExtremeStatus {
  if (weather.alerts.data.some(isDashboardTopBannerAlert)) return 'warning';
  if (weather.alerts.data.some(isDashboardSignificantAlert)) return 'elevated';
  if (weather.outlook.data.some(hit => hit.priority >= 3)) return 'elevated';
  return 'none';
}

/** NWS names a point without a nearby city "Selected Point"; that is not a place name. */
const UNNAMED_POINT = 'Selected Point';
const FALLBACK_PLACE = 'Current location';

export function DashboardProvider({ children }: { children: ReactNode }) {
  const [locationOpen, setLocationOpenState] = useState(false);
  const [sidebarOpen, setSidebarOpenState] = useState(false);
  const [radarUpdatedAt, setRadarUpdatedAt] = useState<string | null>(null);
  const resolved = useDashboardLocation();
  const { apiRef, timestamps } = useDashboardCore();
  // Weather follows the coordinates only: naming a place must not reload its forecast.
  const lat = resolved.location?.lat;
  const lon = resolved.location?.lon;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the coordinates on purpose (see above).
  const weatherLocation = useMemo(() => resolved.location, [lat, lon]);
  const { retry: retryWeather, forecastFailure, ...weather } = useDashboardWeather(weatherLocation, apiRef, timestamps);
  const rivers = useNearbyRivers(weatherLocation);
  const discussions = useDashboardDiscussions(weatherLocation);
  const stormProb = useStormProbImpacts(weatherLocation, apiRef, timestamps, true, weather.alerts.data);
  const lightning = useLightningAssessment(weatherLocation);
  const brief = useExtremeWeatherBrief(weather.alerts.data, weather.outlook.data, weather.forecast.data, discussions.data, stormProb.data, lightning.data);

  const hasNearbyThunderstorm = useMemo(
    () => weather.storms.data.some(storm => storm.distanceMiles <= 6.2),
    [weather.storms.data],
  );
  const timeZone = weather.forecast.data?.location.timeZone;
  const latestScan = timestamps.at(-1);
  const latestScanAt = latestScan ? parseTimestampUTC(latestScan)?.toISOString() ?? null : null;
  const handleRadarTimestamp = useCallback((timestamp: string | null) => {
    setRadarUpdatedAt(timestamp ? parseTimestampUTC(timestamp)?.toISOString() ?? null : null);
  }, []);

  const setSidebarOpen = useCallback((open: boolean | ((previous: boolean) => boolean)) => {
    setSidebarOpenState(previous => (typeof open === 'function' ? (open as (p: boolean) => boolean)(previous) : open));
  }, []);
  const setLocationOpen = useCallback((open: boolean | ((previous: boolean) => boolean)) => {
    setLocationOpenState(previous => (typeof open === 'function' ? (open as (p: boolean) => boolean)(previous) : open));
  }, []);

  const pointLocation = weather.forecast.data?.location;
  const forecastName = pointLocation && pointLocation.city !== UNNAMED_POINT
    ? [pointLocation.city, pointLocation.state].filter(Boolean).join(', ')
    : null;
  const storedName = resolved.location?.name || null;
  const placeName = !resolved.location ? null : forecastName ?? storedName ?? (weather.forecast.loading ? null : FALLBACK_PLACE);

  // A shared `?location=lat,lon` link arrives without a name; keep the one the forecast found.
  const { nameLocation } = resolved;
  useEffect(() => {
    if (forecastName && !storedName) nameLocation(forecastName);
  }, [forecastName, storedName, nameLocation]);

  const extremeStatus = resolveExtremeStatus(weather);
  const loadingBrief = weather.alerts.loading || weather.outlook.loading || weather.forecast.loading || stormProb.loading || lightning.loading;

  const value: DashboardContextValue = {
    location: resolved.location,
    locationLoading: resolved.loading,
    locateError: resolved.locateError,
    clearLocateError: resolved.clearLocateError,
    locating: resolved.locating,
    selectManual: resolved.selectManual,
    locate: resolved.locate,
    apiRef,
    timestamps,
    weather,
    forecastFailure,
    retryWeather,
    rivers,
    discussions,
    brief,
    briefLoading: loadingBrief && !weather.forecast.data,
    hasNearbyThunderstorm,
    placeName,
    timeZone,
    radarUpdatedAt,
    latestScanAt,
    handleRadarTimestamp,
    extremeStatus,
    sidebarOpen,
    setSidebarOpen,
    locationOpen,
    setLocationOpen,
  };

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}

export function useDashboard(): DashboardContextValue {
  const context = useContext(DashboardContext);
  if (!context) throw new Error('useDashboard must be used within DashboardProvider');
  return context;
}
