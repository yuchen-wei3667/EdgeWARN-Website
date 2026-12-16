'use client';

import { useEffect, useRef, useState } from 'react';
import { defaultPreferences, readPreferences, STORAGE_KEY, validatePreferences } from './preferences';
import type { HourlyWidgetId } from './types';

export function useHourlyWidgetPreferences() {
  const [preferences, setPreferences] = useState(defaultPreferences);
  const [loaded, setLoaded] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const ready = useRef(false);
  useEffect(() => {
    // Read browser-only storage after the identical server/client initial render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { setPreferences(readPreferences(window.localStorage.getItem(STORAGE_KEY))); }
    catch { setStorageFailed(true); }
    ready.current = true;
    setLoaded(true);
  }, []);
  function commit(widgets: HourlyWidgetId[]) {
    if (!ready.current) return;
    const next = validatePreferences({ version: 1, widgets });
    setPreferences(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setStorageFailed(false);
    } catch { setStorageFailed(true); }
  }
  return { widgets: preferences.widgets, loaded, storageFailed, commit };
}
