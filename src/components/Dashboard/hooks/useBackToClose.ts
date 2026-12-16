'use client';

import { useEffect, useRef } from 'react';

/**
 * While `open`, the browser's Back closes the overlay instead of leaving the page: opening pushes one history
 * entry and `popstate` calls `onClose`. Closing another way (X, Escape, backdrop) pops that entry again.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const marker = { dashboardOverlay: Date.now() };
    window.history.pushState({ ...window.history.state, ...marker }, '');
    let poppedByBack = false;
    const onPop = () => { poppedByBack = true; closeRef.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed by X, Escape or the backdrop: drop the entry we pushed, if it is still on top.
      if (!poppedByBack && window.history.state?.dashboardOverlay === marker.dashboardOverlay) window.history.back();
    };
  }, [open]);
}
