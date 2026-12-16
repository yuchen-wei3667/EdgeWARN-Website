'use client';

import { useEffect, useState, type MutableRefObject } from 'react';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import type { NWSAlertFeature } from '@/types';
import type { DashboardLocation, SourceState } from '../types';
import type { StormProbImpact } from '../utils/stormProb';
import { loadStormProbImpacts } from '../utils/loadStormProb';

const initial: SourceState<StormProbImpact[]> = { data: [], updatedAt: null, error: null, loading: false, stale: false };

/**
 * Location-specific StormProb impact assessment (see `loadStormProbImpacts`).
 * Re-evaluates whenever the snapshot timestamp, the location, or the active
 * alert set changes.
 */
export function useStormProbImpacts(
  location: DashboardLocation | null,
  apiRef: MutableRefObject<EdgeWARNAPI | null>,
  timestamps: string[],
  connected: boolean,
  alerts: NWSAlertFeature[],
): SourceState<StormProbImpact[]> {
  const [state, setState] = useState(initial);

  useEffect(() => {
    if (!location || !connected || !apiRef.current || !timestamps.length) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setState((previous) => ({ ...previous, loading: true, error: null }));
    });
    const timestamp = [...timestamps].sort().at(-1)!;
    loadStormProbImpacts(location, apiRef.current, timestamp, alerts, Date.now()).then((impacts) => {
      if (!cancelled) setState({ data: impacts, updatedAt: new Date().toISOString(), error: null, loading: false, stale: false });
    }, () => {
      if (!cancelled) {
        setState((previous) => ({
          ...previous,
          loading: false,
          error: 'Storm impact guidance is temporarily unavailable.',
          stale: true,
        }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [apiRef, connected, location, timestamps, alerts]);

  return state;
}
