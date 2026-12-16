'use client';

import { useEffect, useState } from 'react';
import styles from './dashboard.module.css';

export function ForecastAge({ updatedAt }: { updatedAt: string }) {
  const [age, setAge] = useState<{ updatedAt: string; minutes: number } | null>(null);

  useEffect(() => {
    const updateAge = () => setAge({ updatedAt, minutes: Math.max(0, Math.floor((Date.now() - Date.parse(updatedAt)) / 60_000)) });
    updateAge();
    const interval = window.setInterval(updateAge, 60_000);
    document.addEventListener('visibilitychange', updateAge);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', updateAge);
    };
  }, [updatedAt]);

  if (!age || age.updatedAt !== updatedAt) return <span className={styles.tenDayUpdated}>Checking update time…</span>;
  const label = age.minutes === 0 ? 'just now' : age.minutes < 60
    ? `${age.minutes} min ago`
    : `${Math.floor(age.minutes / 60)} hr${age.minutes >= 120 ? 's' : ''}${age.minutes % 60 ? ` ${age.minutes % 60} min` : ''} ago`;
  return <span className={styles.tenDayUpdated}>Updated {label}</span>;
}