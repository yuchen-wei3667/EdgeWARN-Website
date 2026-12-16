'use client';

import { useEffect, useState } from 'react';

const TICK_MS = 60_000;

/** The current time, refreshed each minute so time-based displays keep pace. */
export function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
