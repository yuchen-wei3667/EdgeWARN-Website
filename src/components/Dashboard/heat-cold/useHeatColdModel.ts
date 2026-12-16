'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDashboard } from '../DashboardProvider';
import { useForecastPreferences } from '../DailyForecastPreferences';
import { fetchOpenMeteoHourlyForecast, type OpenMeteoHourlyForecast } from '@edgewarn/web-utils/net';
import { normalizeOfficialAlertId } from '@edgewarn/web-utils/alerts';
import { buildTop, findStretch, isHeatColdAlert, overnightLows, summarizeDays, tableSeason, type OfficialAlert, type Unit } from './heatCold';

const HOUR_MS = 3_600_000;
const FORECAST_HOURS = 168;
const OUTLOOK_HOURS = 24;
const DEFAULT_ZONE = 'America/New_York';

export type Metric = 'feels' | 'temperature';

/** All fetching and derived data for the page. Components only render it. */
export function useHeatColdModel() {
  const { location, placeName, locationLoading, setLocationOpen, weather } = useDashboard();
  // °F / °C is the shared app setting, so the choice persists and every dashboard page follows it.
  const { settings, updateSetting } = useForecastPreferences();
  const unit: Unit = settings.tempUnit;
  const setUnit = useCallback((next: Unit) => updateSetting('tempUnit', next), [updateSetting]);
  const [forecast, setForecast] = useState<OpenMeteoHourlyForecast | null>(null);
  const [error, setError] = useState(false);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [metric, setMetric] = useState<Metric>('feels');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!location) return;
    const controller = new AbortController();
    void fetchOpenMeteoHourlyForecast(location.lat, location.lon, controller.signal, FORECAST_HOURS, { userAgent: null })
      .then(data => setForecast(data))
      .catch(cause => { if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError(true); });
    return () => controller.abort();
  }, [location, reload]);

  const retry = useCallback(() => { setError(false); setForecast(null); setReload(value => value + 1); }, []);

  const zone = forecast?.timeZone ?? weather.forecast.data?.location.timeZone ?? DEFAULT_ZONE;
  const hours = useMemo(() => forecast?.hours.filter(hour => Date.parse(hour.time) >= Date.parse(forecast.fetchedAt) - HOUR_MS) ?? [], [forecast]);
  const timeline = useMemo(() => {
    if (!forecast) return [];
    const currentHour = Math.floor(Date.parse(forecast.fetchedAt) / HOUR_MS) * HOUR_MS;
    return hours.filter(hour => Date.parse(hour.time) >= currentHour).slice(0, OUTLOOK_HOURS);
  }, [forecast, hours]);
  const selected = timeline.find(hour => hour.time === selectedTime) ?? timeline[0] ?? null;

  const alerts = useMemo<OfficialAlert[]>(() => weather.alerts.data
    .filter(alert => isHeatColdAlert(alert.properties.event))
    .map(alert => ({ event: alert.properties.event, id: normalizeOfficialAlertId(alert.id || alert.properties.id), until: alert.properties.expires ?? null })), [weather.alerts.data]);

  const model = useMemo(() => {
    const top = buildTop(timeline, zone, unit, alerts);
    const days = summarizeDays(hours, zone);
    return { top, days, tonight: overnightLows(hours, zone)[0] ?? null, stretch: findStretch(days), season: tableSeason(top, timeline) };
  }, [timeline, hours, zone, unit, alerts]);

  const status = !location ? 'no-location' : error ? 'error' : !forecast ? 'loading' : timeline.length === 0 ? 'empty' : 'ready';

  return {
    status,
    locationLoading,
    openLocation: () => setLocationOpen(true),
    placeName: placeName ?? 'Selected location',
    updatedAt: forecast?.fetchedAt ?? null,
    zone,
    unit, setUnit,
    metric, setMetric,
    timeline,
    selected,
    select: setSelectedTime,
    retry,
    ...model,
  };
}
