'use client';

import { Globe, MapPin, WifiOff, type LucideIcon } from 'lucide-react';
import { useDashboard } from '../DashboardProvider';
import styles from './home.module.css';

type Kind = 'error' | 'empty' | 'unsupported';

const ICONS: Record<Kind, LucideIcon> = { error: WifiOff, empty: MapPin, unsupported: Globe };

/**
 * Error, empty and unsupported states, as text on the sky (over the scrim) with one quiet button. Each page uses
 * this instead of its own sentence. `title` and `body` override the forecast wording (Heat & Cold has its own source).
 */
export function StateCard({ kind, title, body, onAction }: { kind: Kind; title?: string; body?: string; onAction?: () => void }) {
  const { retryWeather, setLocationOpen, placeName, locationLoading } = useDashboard();
  const Icon = ICONS[kind];
  const copy = {
    error: { title: 'Can’t load the forecast.', body: 'Check your connection, then try again.', action: 'Try again', run: retryWeather },
    empty: {
      title: locationLoading ? 'Finding your location…' : 'Choose a place to see its forecast.',
      body: locationLoading ? 'You can search for a city or ZIP instead.' : null,
      action: 'Choose city or ZIP',
      run: () => setLocationOpen(true),
    },
    unsupported: {
      title: 'EdgeWARN forecasts cover the United States.',
      body: placeName && placeName !== 'Current location' ? `${placeName} is outside that area.` : 'This place is outside that area.',
      action: 'Choose another place',
      run: () => setLocationOpen(true),
    },
  }[kind];
  const text = body ?? copy.body;

  return (
    <section className={styles.state} role={kind === 'error' ? 'alert' : 'status'} aria-live={kind === 'error' ? undefined : 'polite'}>
      <span className={styles.stateIcon} aria-hidden="true"><Icon /></span>
      <div>
        <h2>{title ?? copy.title}</h2>
        {text && <p>{text}</p>}
      </div>
      <button type="button" className={`${styles.btn} ${styles.btnQuiet} ${styles.press}`} onClick={onAction ?? copy.run}>{copy.action}</button>
    </section>
  );
}
