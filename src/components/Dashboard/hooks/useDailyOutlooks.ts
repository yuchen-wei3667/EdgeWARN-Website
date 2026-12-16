'use client';

import { useEffect, useMemo, useState } from 'react';
import { fetchSPCOutlook } from '@edgewarn/web-utils/net';
import { fetchWPCEro } from '@edgewarn/web-utils/net';
import { fetchWSSI } from '@edgewarn/web-utils/net';
import type { OutlookHit, OutlookKind } from '../types';
import { outlookHitsAtPoint } from '../utils/outlookHits';

const OUTLOOK_SOURCE_ERROR = 'Some outlook sources are unavailable.';

interface OutlookRequest { kind: OutlookKind; day: number; load: () => Promise<GeoJSON.FeatureCollection> }

// Day 1 already lives in the dashboard's weather state, so only Days 2 and later load here.
const REQUESTS: OutlookRequest[] = [
  { kind: 'spc', day: 2, load: () => fetchSPCOutlook(2, 'categorical', { userAgent: null }) },
  { kind: 'spc', day: 3, load: () => fetchSPCOutlook(3, 'categorical', { userAgent: null }) },
  { kind: 'wpc-ero', day: 2, load: () => fetchWPCEro(2, { userAgent: null }) },
  { kind: 'wpc-ero', day: 3, load: () => fetchWPCEro(3, { userAgent: null }) },
  { kind: 'wpc-ero', day: 4, load: () => fetchWPCEro(4, { userAgent: null }) },
  { kind: 'wpc-ero', day: 5, load: () => fetchWPCEro(5, { userAgent: null }) },
  { kind: 'wpc-winter', day: 2, load: () => fetchWSSI(2, { userAgent: null }) },
  { kind: 'wpc-winter', day: 3, load: () => fetchWSSI(3, { userAgent: null }) },
];

interface Loaded { locationKey: string; byDay: Record<number, OutlookHit[]>; failed: boolean }

/** Official outlooks at a point for forecast Days 1–5, keyed by product day (today is Day 1). */
export function useDailyOutlooks(location: { lat: number; lon: number } | null, dayOne: OutlookHit[], enabled: boolean) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const lat = location?.lat;
  const lon = location?.lon;
  const locationKey = lat == null || lon == null ? null : `${lat},${lon}`;

  useEffect(() => {
    if (!enabled || lat == null || lon == null || locationKey == null) return;
    let cancelled = false;
    void Promise.allSettled(REQUESTS.map(request => request.load())).then(results => {
      if (cancelled) return;
      const byDay: Record<number, OutlookHit[]> = {};
      for (const day of new Set(REQUESTS.map(request => request.day))) {
        const collections = results.flatMap((result, index) => result.status === 'fulfilled' && REQUESTS[index].day === day
          ? [{ kind: REQUESTS[index].kind, day, data: result.value }] : []);
        byDay[day] = outlookHitsAtPoint({ lat, lon }, collections);
      }
      setLoaded({ locationKey, byDay, failed: results.some(result => result.status === 'rejected') });
    });
    return () => { cancelled = true; };
  }, [enabled, lat, lon, locationKey]);

  const current = loaded?.locationKey === locationKey ? loaded : null;
  const loadedByDay = current?.byDay;
  const byDay = useMemo<Record<number, OutlookHit[]>>(() => ({ ...loadedByDay, 1: dayOne }), [loadedByDay, dayOne]);
  return { byDay, error: current?.failed ? OUTLOOK_SOURCE_ERROR : null };
}
