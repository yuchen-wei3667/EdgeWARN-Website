'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Subscribes to a CSS media query. The server snapshot is `false`, so the server renders the desktop layout. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((notify: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener('change', notify);
    return () => list.removeEventListener('change', notify);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}
