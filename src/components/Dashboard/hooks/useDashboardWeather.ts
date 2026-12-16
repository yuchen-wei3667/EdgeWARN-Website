'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { NWSAlertFeature } from '@/types';
import { fetchForecastBundle } from '@/components/Forecast/forecast-utils';
import type { ForecastBundle } from '@/components/Forecast/types';
import { ALERT_POLL_MS, FORECAST_TIMEOUT_MS } from '@/config/dashboard';
import type { DashboardLocation, OutlookHit, SourceState } from '../types';
import { loadLocationAlerts } from '../utils/loadAlerts';
import { loadOutlookHits } from '../utils/loadOutlooks';
import { isLoadTimeout, settleWithin } from '../utils/settleWithin';
import { useNearbyStorms } from './useNearbyStorms';

const emptyForecast: SourceState<ForecastBundle | null> = { data: null, updatedAt: null, error: null, loading: false, stale: false };
const emptyAlerts: SourceState<NWSAlertFeature[]> = { data: [], updatedAt: null, error: null, loading: false, stale: false };
const emptyOutlook: SourceState<OutlookHit[]> = { data: [], updatedAt: null, error: null, loading: false, stale: false };

/** Why the forecast failed: `unsupported` when NWS has no grid at the point (outside the United States). */
export type ForecastFailure = 'error' | 'unsupported';

const FORECAST_ERROR = 'Can’t load the forecast.';
const ALERTS_ERROR = 'Can’t check alerts right now.';

/** NWS answers a point outside its grid with 404 (or 400 for points it cannot parse). */
const isUnsupportedPoint = (error: unknown) => error instanceof Error && /\((?:400|404)\) for \S*\/points\//.test(error.message);

const keyOf = (location: DashboardLocation | null) => (location ? `${location.lat},${location.lon}` : null);

/**
 * Forecast, alerts and outlooks for the location. Every source ends in data or an error: the forecast load has one
 * deadline (FORECAST_TIMEOUT_MS) and `retry` starts it again.
 */
export function useDashboardWeather(location: DashboardLocation | null, apiRef: MutableRefObject<EdgeWARNAPI | null>, timestamps: string[]) {
  // Each state remembers which location it belongs to, so a failure for this place is never read as "still loading".
  const [forecast, setForecast] = useState<{ key: string | null; state: SourceState<ForecastBundle | null>; failure: ForecastFailure | null }>({ key: null, state: emptyForecast, failure: null });
  const [alerts, setAlerts] = useState<{ key: string | null; state: SourceState<NWSAlertFeature[]> }>({ key: null, state: emptyAlerts });
  const [outlook, setOutlook] = useState(emptyOutlook);
  const [attempt, setAttempt] = useState(0);
  const storms = useNearbyStorms(location, apiRef, timestamps, true);
  const forecastRequest = useRef(0);
  const locationKey = keyOf(location);

  useEffect(() => {
    const request = ++forecastRequest.current;
    if (!location) return;
    const key = keyOf(location);
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marks the request this effect starts as loading.
    setForecast(previous => ({
      key,
      state: { ...(previous.key === key ? previous.state : emptyForecast), loading: true, error: null },
      failure: null,
    }));
    void settleWithin(signal => fetchForecastBundle(location, signal), FORECAST_TIMEOUT_MS, controller.signal).then(({ data, partialErrors }) => {
      if (controller.signal.aborted || request !== forecastRequest.current) return;
      setForecast({ key, state: { data, updatedAt: data.updatedAt ?? new Date().toISOString(), error: partialErrors.join(' ') || null, loading: false, stale: false }, failure: null });
    }).catch(error => {
      if (controller.signal.aborted || request !== forecastRequest.current) return;
      // A timeout is a failure the user can retry; only the unmount abort above is silent.
      if (!isLoadTimeout(error) && error instanceof DOMException && error.name === 'AbortError') return;
      const failure: ForecastFailure = isUnsupportedPoint(error) ? 'unsupported' : 'error';
      setForecast(previous => ({ key, state: { ...(previous.key === key ? previous.state : emptyForecast), loading: false, error: FORECAST_ERROR, stale: true }, failure }));
    });
    return () => controller.abort();
  }, [location, attempt]);

  // Alerts run with or without EdgeWARN Core: the NWS and WWA sources need only the browser.
  useEffect(() => {
    if (!location) return;
    const key = keyOf(location);
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marks the check this effect starts as loading.
    setAlerts(previous => ({ key, state: { ...(previous.key === key ? previous.state : emptyAlerts), loading: true, error: null } }));
    const load = async () => {
      try {
        const { alerts: data, complete } = await loadLocationAlerts(location, apiRef.current);
        if (!cancelled) setAlerts({ key, state: { data, updatedAt: new Date().toISOString(), error: complete ? null : ALERTS_ERROR, loading: false, stale: !complete } });
      } catch {
        if (!cancelled) setAlerts(previous => ({ key, state: { ...(previous.key === key ? previous.state : emptyAlerts), loading: false, error: ALERTS_ERROR, stale: true } }));
      }
    };
    void load();
    const poll = window.setInterval(load, ALERT_POLL_MS);
    return () => { cancelled = true; window.clearInterval(poll); };
  }, [apiRef, location, attempt]);

  useEffect(() => {
    if (!location) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marks the load this effect starts as loading.
    setOutlook(previous => ({ ...previous, loading: true, error: null }));
    loadOutlookHits(location).then(({ hits, partial }) => {
      if (!cancelled) setOutlook({ data: hits, updatedAt: new Date().toISOString(), error: partial ? 'Some outlook sources are unavailable.' : null, loading: false, stale: false });
    }, () => {
      if (!cancelled) setOutlook(previous => ({ ...previous, loading: false, error: 'Weather outlook guidance is temporarily unavailable.', stale: true }));
    });
    return () => { cancelled = true; };
  }, [location, attempt]);

  const retry = useCallback(() => setAttempt(value => value + 1), []);

  // Before an effect has run for a new location, its sources read as loading.
  const current = forecast.key === locationKey;
  return {
    alerts: alerts.key === locationKey ? alerts.state : { ...emptyAlerts, loading: !!location },
    forecast: current ? forecast.state : { ...emptyForecast, loading: !!location },
    forecastFailure: current ? forecast.failure : null,
    outlook,
    storms,
    retry,
  };
}
