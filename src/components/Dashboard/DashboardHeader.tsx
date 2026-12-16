'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { MapPin, Menu } from 'lucide-react';
import { DASHBOARD_LOCATION_PARAM, withLocationParam } from './utils/locationParam';
import { LocationSearch } from './home/LocationSearch';
import styles from './dashboard.module.css';

interface DashboardHeaderStatus {
  locationName?: string | null;
  alertCount?: number;
  alertsLoading?: boolean;
  updatedAt?: string | null;
}

/** The desktop header of the older shell (Severe and Heat & Cold on desktop). The search is the shared one. */
export function DashboardHeader({ status, sidebarOpen, onToggleSidebar }: {
  status?: DashboardHeaderStatus;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const locationParam = searchParams.get(DASHBOARD_LOCATION_PARAM);
  const dashboardHref = withLocationParam('/dashboard', locationParam);
  // A minute clock; the label is derived from it, so a new `updatedAt` shows at once without an effect setting state.
  const [now, setNow] = useState(() => Date.now());
  const updatedMs = status?.updatedAt ? new Date(status.updatedAt).getTime() : Number.NaN;
  const hasUpdated = Number.isFinite(updatedMs);

  useEffect(() => {
    if (!hasUpdated) return;
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, [hasUpdated]);

  const updatedLabel = hasUpdated ? (() => {
    const totalMinutes = Math.max(0, Math.floor((now - updatedMs) / 60_000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours > 0 ? `${hours} h ${minutes} min ago` : `${minutes} min ago`;
  })() : null;

  const isActive = (href: string) => pathname === href || (href !== '/dashboard' && pathname?.startsWith(href));
  const alertCount = status?.alertCount ?? 0;
  const hasAlerts = alertCount > 0;
  const alertsLabel = status?.alertsLoading ? 'Checking alerts…' : hasAlerts ? `${alertCount} active alert${alertCount === 1 ? '' : 's'}` : 'No active alerts';
  // Shorter forms for when the header leaves the status little room (tablet widths).
  const alertsShortLabel = status?.alertsLoading ? 'Checking…' : hasAlerts ? `${alertCount} alert${alertCount === 1 ? '' : 's'}` : 'No alerts';
  const alertsCountLabel = !status?.alertsLoading && hasAlerts ? String(alertCount) : '';

  return <header className={styles.header}>
    <div className={styles.headerSearch}>
      <LocationSearch phone={false} placeName={status?.locationName ?? null} />
    </div>
    {(status?.locationName || status?.updatedAt || status?.alertCount !== undefined) && (
      <div className={styles.headerStatus} aria-live="polite">
        {status?.locationName && <span className={`${styles.headerStatusLocation}${pathname === '/dashboard' ? ` ${styles.headerStatusLocationHome}` : ''}`}><MapPin size={13} />{status.locationName}</span>}
        {status?.alertCount !== undefined && (
          <span className={hasAlerts ? styles.headerStatusAlertsActive : styles.headerStatusAlertsQuiet} title={alertsLabel}>
            <span className={hasAlerts ? styles.headerStatusDotActive : styles.headerStatusDotQuiet} />
            <span className={styles.headerStatusAlertsFull}>{alertsLabel}</span>
            <span className={styles.headerStatusAlertsShort} aria-hidden="true">{alertsShortLabel}</span>
            {alertsCountLabel && <span className={styles.headerStatusAlertsCount} aria-hidden="true">{alertsCountLabel}</span>}
          </span>
        )}
        {updatedLabel && <span className={styles.headerStatusUpdated}>Updated {updatedLabel}</span>}
      </div>
    )}
    <nav className={styles.nav} aria-label="Primary navigation">
      <Link href={dashboardHref} className={`${styles.navLink} ${isActive('/dashboard') ? styles.navLinkActive : ''}`} aria-current={isActive('/dashboard') ? 'page' : undefined}>Dashboard</Link>
      <Link href="/products" className={`${styles.navLink} ${isActive('/products') ? styles.navLinkActive : ''}`} aria-current={isActive('/products') ? 'page' : undefined}>Advanced</Link>
    </nav>
    <button type="button" className={styles.menuButton} aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={sidebarOpen} aria-controls="dashboard-sidebar" onClick={onToggleSidebar}><Menu size={18} /></button>
  </header>;
}
