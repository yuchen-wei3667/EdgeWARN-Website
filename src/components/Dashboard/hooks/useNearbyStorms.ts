'use client';

import { useEffect, useState, type MutableRefObject } from 'react';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { normalizeStormcellFeatures } from '@edgewarn/web-utils/net';
import { calculateBearing, distanceMiles, getPolygonCentroid } from '@edgewarn/web-utils/geo';
import { getNumberProperty, getStormMotionMps, getStormProbData, normalizeCellBbox } from '@/components/Map/utils/stormCells';
import type { DashboardLocation, NearbyStorm, SourceState } from '../types';

const MS_PER_KNOT = 0.514444;

const initial: SourceState<NearbyStorm[]> = { data: [], updatedAt: null, error: null, loading: false, stale: false };
const compass = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

function directionLabel(bearing: number) {
  return compass[Math.round(bearing / 22.5) % compass.length];
}

export function useNearbyStorms(location: DashboardLocation | null, apiRef: MutableRefObject<EdgeWARNAPI | null>, timestamps: string[], connected: boolean) {
  const [state, setState] = useState(initial);

  useEffect(() => {
    if (!location || !connected || !apiRef.current || !timestamps.length) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setState(previous => ({ ...previous, loading: true, error: null }));
    });
    const timestamp = [...timestamps].sort().at(-1)!;
    void apiRef.current.downloadStormcellList(timestamp).then(payload => {
      const storms = normalizeStormcellFeatures(payload).flatMap((cell) => {
        if (!cell.bbox?.length) return [];
        const [lat, lon] = getPolygonCentroid(normalizeCellBbox(cell.bbox) as [number, number][]);
        const distance = distanceMiles(location.lat, location.lon, lat, lon);
        if (!Number.isFinite(distance) || distance > 100) return [];
        const probability = getNumberProperty(cell, 'ProbSevere', 'prob_severe') ?? null;

        // --- explicit StormProb motion (preferred) ---
        const modules = cell.modules || cell.properties?.modules;
        let stormU: number | undefined = undefined;
        let stormV: number | undefined = undefined;
        let stormHasData = false;

        if (modules) {
          const sp = getStormProbData(modules as Record<string, unknown>);
          if (sp && Array.isArray(sp.initial_wind_mps) && sp.initial_wind_mps.length >= 2) {
            const u = Number(sp.initial_wind_mps[0]);
            const v = Number(sp.initial_wind_mps[1]);
            if (Number.isFinite(u) && Number.isFinite(v) && (Math.abs(u) > 0.1 || Math.abs(v) > 0.1)) {
              stormU = u;
              stormV = v;
              stormHasData = true;
            }
          }
        }

        // Fall back to getStormMotionMps if StormProb didn't yield useable data
        const motionFromHook = stormHasData
          ? `${directionLabel(Math.round(((Math.atan2(stormU!, stormV!) * 180 / Math.PI) + 360) % 360))} at ${Math.round(Math.hypot(stormU!, stormV!) / MS_PER_KNOT)} mph`
          : null;

        const stormMotion = getStormMotionMps(
          modules as Record<string, unknown> | undefined,
          cell.properties as Record<string, unknown> | undefined,
        );
        const u = stormMotion?.u;
        const v = stormMotion?.v;
        const propSpeed = getNumberProperty(cell, 'speed');
        const propDirection = getNumberProperty(cell, 'direction');
        const hasMotionVector = u !== undefined && v !== undefined && Number.isFinite(u) && Number.isFinite(v);
        const speed = hasMotionVector ? Math.hypot(u as number, v as number) * 2.23694 : propSpeed != null ? propSpeed * 1.15078 : null;
        const motionDirection = hasMotionVector ? (Math.atan2(u as number, v as number) * 180 / Math.PI + 360) % 360 : propDirection;
        const motion = motionFromHook ?? (speed != null && motionDirection != null ? `${directionLabel(motionDirection)} at ${Math.round(speed)} mph` : null);
        return [{
          storm: {
            id: cell.id, lat, lon, distanceMiles: Math.round(distance),
            direction: directionLabel(calculateBearing(location.lat, location.lon, lat, lon)),
            motion, probability,
            label: probability != null && probability >= 60 ? 'Strong Thunderstorm' : 'Tracked Thunderstorm',
          },
          distance,
        }];
      }).sort((a, b) => a.distance - b.distance).slice(0, 4).map(({ storm }) => storm);
      if (!cancelled) setState({ data: storms, updatedAt: new Date().toISOString(), error: null, loading: false, stale: false });
    }).catch(() => {
      if (!cancelled) setState(previous => ({ ...previous, loading: false, error: 'Nearby storm tracking is temporarily unavailable.', stale: true }));
    });
    return () => { cancelled = true; };
  }, [apiRef, connected, location, timestamps]);

  return state;
}