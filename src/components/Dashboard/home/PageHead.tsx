'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { MapPin } from 'lucide-react';
import { useDashboard } from '../DashboardProvider';
import { DASHBOARD_LOCATION_PARAM, withLocationParam } from '../utils/locationParam';
import { HAZARD_ROUTES } from './TodayNav';
import styles from './home.module.css';

/**
 * The title block of every page inside the frame except Today: one h1 style, the place under it (a skeleton line
 * while it is still being named) and, on the right, the page's own control.
 */
export function PageHead({ title, actions, meta, id }: { title: string; actions?: ReactNode; meta?: ReactNode; id?: string }) {
  const { placeName, location } = useDashboard();
  return (
    <div className={styles.pagehead}>
      <div className={styles.pageheadRow}>
        <h1 id={id}>{title}</h1>
        {actions}
      </div>
      {location && (
        <p className={styles.pageheadMeta}>
          <MapPin aria-hidden="true" />
          {placeName ?? <span className={`${styles.skel} ${styles.skelLine} ${styles.skelPlace}`} aria-label="Finding the place name" />}
          {meta}
        </p>
      )}
    </div>
  );
}

/**
 * Severe / Heat & Cold, the two sides of the Hazards tab. Two links, not buttons, so Back and deep links work and
 * the lit tab says where you are.
 */
export function HazardSwitch() {
  const param = useSearchParams().get(DASHBOARD_LOCATION_PARAM);
  const path = usePathname();
  const items = [
    { href: HAZARD_ROUTES[0], label: 'Severe' },
    { href: HAZARD_ROUTES[1], label: 'Heat & Cold' },
  ];
  return (
    <nav className={`${styles.segctl} ${styles.segwide}`} aria-label="Hazards">
      {items.map(item => (
        <Link key={item.href} href={withLocationParam(item.href, param)} className={styles.press} aria-current={path === item.href ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
