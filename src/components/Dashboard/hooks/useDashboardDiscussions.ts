'use client';

import { useEffect, useState } from 'react';
import { createExpiryWatch } from '@edgewarn/web-utils/alerts';
import type { DashboardLocation, SourceState } from '../types';
import { activeDiscussions, loadLocalDiscussions, type LocalDiscussion } from '../utils/loadDiscussions';

export type { LocalDiscussion };

const emptyDiscussions: SourceState<LocalDiscussion[]> = {
  data: [], updatedAt: null, error: null, loading: false, stale: false,
};

export function useDashboardDiscussions(location: DashboardLocation | null): SourceState<LocalDiscussion[]> {
  const [state, setState] = useState(emptyDiscussions);

  useEffect(() => {
    if (!location) return;
    let cancelled = false;
    const load = async (refresh = false) => {
      setState(previous => refresh
        ? { ...previous, loading: true, error: null }
        : { ...emptyDiscussions, loading: true });
      try {
        const { discussions, partial } = await loadLocalDiscussions(location);
        if (cancelled) return;
        setState({
          data: discussions,
          updatedAt: new Date().toISOString(),
          error: partial ? 'Some discussion sources are unavailable.' : null,
          loading: false, stale: false,
        });
      } catch {
        if (!cancelled) setState(previous => ({ ...previous, loading: false, stale: true, error: 'Unable to check current mesoscale discussions.' }));
      }
    };
    void load();
    const interval = window.setInterval(() => { void load(true); }, 5 * 60_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [location]);

  // An expired discussion leaves the list at its end time, without waiting for the next fetch.
  useEffect(() => {
    const watch = createExpiryWatch(() => {
      setState(previous => ({ ...previous, data: activeDiscussions(previous.data) }));
    });
    watch.arm(state.data.map(discussion => discussion.expiresAt));
    return watch.clear;
  }, [state.data]);

  return state;
}
