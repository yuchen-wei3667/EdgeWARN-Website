'use client';

import dynamic from 'next/dynamic';
import type { RadarAlertArea } from '@/components/Forecast/ForecastRadarViewer';
import type { DashboardLocation } from '../types';
import styles from './home.module.css';

const ForecastRadarViewer = dynamic(() => import('@/components/Forecast/ForecastRadarViewer').then(module => module.ForecastRadarViewer), {
  ssr: false,
  loading: () => <span className={`${styles.skel} ${styles.radarSkeleton}`} aria-hidden="true" />,
});

/**
 * The live radar preview: a still picture of the latest frame. It takes no pan or zoom, so a drag on it scrolls
 * the page; the card around it is the link to the map.
 */
export function TodayRadarMap({ location, href, onTimestampChange, alertArea }: {
  location: DashboardLocation;
  href: string;
  onTimestampChange?: (timestamp: string | null) => void;
  /** The picked warning's polygon, drawn over the radar. */
  alertArea?: RadarAlertArea | null;
}) {
  return (
    <div className={styles.radarFill}>
      <ForecastRadarViewer location={{ ...location, city: location.name }} mapHref={href} showControls={false} showLocationLabel={false} onTimestampChange={onTimestampChange} alertArea={alertArea} interactive={false} />
    </div>
  );
}
