'use client';

import { useMemo, useState } from 'react';
import { useDashboard } from '../DashboardProvider';
import { isDashboardSignificantAlert, isDashboardTopBannerAlert, isSevereTabAlert } from '@edgewarn/web-utils/alerts';
import { isSevereTabHazard } from '@/utils/alerts/severe-scope';
import { useLocationHazards } from './useLocationHazards';
import { alertLine, buildWeek, selectTop, sourceErrors } from './severe';

const DEFAULT_ZONE = 'America/New_York';

/** All data for the Severe page. Components only render it. */
export function useSevereModel() {
  const { location, placeName, weather, discussions, timeZone } = useDashboard();
  const hazards = useLocationHazards(location, weather.forecast.data, weather.alerts.data, discussions.data);
  const [mountedAt] = useState(() => Date.now());

  const zone = timeZone ?? DEFAULT_ZONE;
  // Day labels follow the outlook fetch, so "Today" always means the day the outlooks describe.
  const nowIso = hazards.updatedAt ?? weather.alerts.updatedAt;
  const nowMs = nowIso ? Date.parse(nowIso) : mountedAt;

  const alerts = useMemo(() => weather.alerts.data.filter(isSevereTabAlert), [weather.alerts.data]);
  const severeHazards = useMemo(() => hazards.hazards.filter(isSevereTabHazard), [hazards.hazards]);
  const daily = weather.forecast.data?.daily;

  const model = useMemo(() => {
    const now = new Date(nowMs);
    const top = selectTop({ alerts, hazards: severeHazards, coverage: hazards.coverage, discussions: discussions.data, now, zone });
    // Today can lead with alerts this page has no sign for (a Blizzard Warning, a non-storm statement). They are
    // listed here too, so the page one tap from Today never reads as "nothing expected" while one is in effect.
    const outside = weather.alerts.data
      .filter(alert => !isSevereTabAlert(alert) && (isDashboardTopBannerAlert(alert) || isDashboardSignificantAlert(alert)))
      .map(alert => alertLine(alert, now, zone));
    return {
      top,
      outside,
      week: buildWeek(severeHazards, hazards.coverage, daily ?? [], now, zone),
    };
  }, [alerts, severeHazards, hazards.coverage, discussions.data, daily, nowMs, zone, weather.alerts.data]);

  const status = !location ? 'no-location' : !hazards.updatedAt ? 'loading' : 'ready';

  return {
    status,
    location,
    placeName: placeName ?? 'Selected location',
    updatedAt: hazards.updatedAt,
    zone,
    alerts,
    errors: sourceErrors(hazards.errors, weather.alerts.error),
    ...model,
  };
}
