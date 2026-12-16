import type { ReactNode } from 'react';
import { MapPin } from 'lucide-react';
import { clockTime } from '../utils/timeLabels';
import styles from './heatCold.module.css';

interface Props { place: string; updatedAt: string | null; zone: string; units: ReactNode }

/** Desktop header (the older shell). Phones use the frame's PageHead instead. */
export function HeatColdHeader({ place, updatedAt, zone, units }: Props) {
  return <header className={styles.header}>
    <h1 className={styles.title}>Heat &amp; Cold</h1>
    {units}
    <p className={styles.meta}>
      <span className={styles.place}><MapPin size={14} aria-hidden="true" />{place}</span>
      {updatedAt && <span>Updated <time dateTime={updatedAt}>{clockTime(updatedAt, zone)}</time></span>}
    </p>
  </header>;
}
