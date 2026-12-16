'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createEdgeWARNClient } from '@/utils/api/clients';
import { DEFAULT_API_BASE_URL } from '@/utils/api/defaultBaseUrl';

/** Lightweight Core connection for the dashboard; avoids loading the map catalog. */
export function useDashboardCore() {
  const api = useMemo(() => createEdgeWARNClient(DEFAULT_API_BASE_URL), []);
  const apiRef = useRef(api);
  const [timestamps, setTimestamps] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const next = await api.fetchTimestamps();
        if (!cancelled) setTimestamps([...next].sort());
      } catch {
        // Alert and forecast requests remain independent of storm tracking.
      }
    };
    void refresh();
    const interval = window.setInterval(refresh, 30_000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [api]);

  return { apiRef, timestamps };
}
