'use client';

import { useEffect, useState } from 'react';
import { fetchRiverGauges } from '@/utils/api/nwps';
import type { DashboardLocation, SourceState } from '../types';
import { nearbyRivers, riverArea, type NearbyRiver } from '../utils/nearbyRivers';

/** NOAA rebuilds the gauge table about every 10 minutes. */
const RIVER_POLL_MS = 10 * 60_000;
const RIVERS_ERROR = 'Can’t check river levels right now.';
const empty: SourceState<NearbyRiver[]> = { data: [], updatedAt: null, error: null, loading: false, stale: false };

/** River gauges near the location with their official flood category, now and forecast. */
export function useNearbyRivers(location: DashboardLocation | null): SourceState<NearbyRiver[]> {
  const [loaded, setLoaded] = useState<{ key: string; state: SourceState<NearbyRiver[]> } | null>(null);
  const lat = location?.lat;
  const lon = location?.lon;
  const key = lat == null || lon == null ? null : `${lat},${lon}`;

  useEffect(() => {
    if (lat == null || lon == null || key == null) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const data = nearbyRivers({ lat, lon }, await fetchRiverGauges(controller.signal, riverArea({ lat, lon })));
        if (!controller.signal.aborted) setLoaded({ key, state: { data, updatedAt: new Date().toISOString(), error: null, loading: false, stale: false } });
      } catch {
        // The last good answer for this place stays, marked stale.
        if (!controller.signal.aborted) setLoaded(previous => ({ key, state: { ...(previous?.key === key ? previous.state : empty), error: RIVERS_ERROR, stale: true } }));
      }
    };
    void load();
    const poll = window.setInterval(load, RIVER_POLL_MS);
    return () => { controller.abort(); window.clearInterval(poll); };
  }, [lat, lon, key]);

  return loaded && loaded.key === key ? loaded.state : { ...empty, loading: key !== null };
}
