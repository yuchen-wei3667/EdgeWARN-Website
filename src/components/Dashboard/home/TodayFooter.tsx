import Link from 'next/link';
import { useIsNativeApp } from '@/hooks/useIsNativeApp';
import { openNativeSettings } from '@/utils/nativeApp';
import type { DashboardWeatherState } from '../types';
import { alertStatus } from '../utils/alertStatus';
import { dataAgeLabel, isDataStale } from '../utils/dataAge';
import styles from './home.module.css';

/** Disclaimer, data freshness and attribution. Says "live" only after a complete alert check and while nothing is delayed. */
export function TodayFooter({ weather, radarUpdatedAt, showForecastAge }: {
  weather: DashboardWeatherState;
  radarUpdatedAt: string | null;
  showForecastAge: boolean;
}) {
  const inApp = useIsNativeApp();
  const age = weather.forecast.updatedAt ? dataAgeLabel(weather.forecast.updatedAt) : null;
  const forecastAge = showForecastAge && age ? `Forecast updated ${age === 'just now' ? 'just now' : `${age} ago`}. ` : '';
  const status = alertStatus(weather);
  const freshness = status === 'unknown' ? 'Alerts can’t be checked right now.'
    : status === 'checking' ? 'Checking alerts.'
      : isDataStale(weather, radarUpdatedAt) ? 'Some weather data may be delayed.' : 'Alerts, radar and outlooks are live.';
  return (
    <footer className={styles.foot}>
      <div className={styles.footText}>
        <p>EdgeWARN supports awareness and does not replace official warnings. Follow the National Weather Service and local authorities.</p>
        <p>{forecastAge}{freshness} Map: OpenFreeMap, © OpenStreetMap contributors. Surface analysis: NOAA WPC.</p>
      </div>
      <nav aria-label="About" className={styles.footLinks}>
        <Link href="/documentation" className={styles.press}>Data sources</Link>
        <Link href="/" className={styles.press}>About EdgeWARN</Link>
        {/* The phone frame has no sidebar, so this is the app's way into its native settings. */}
        {inApp && <button type="button" className={styles.press} onClick={openNativeSettings}>App settings</button>}
      </nav>
    </footer>
  );
}
