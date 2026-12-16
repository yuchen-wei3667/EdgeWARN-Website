'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { CalendarDays, Clock3, Home, ThermometerSun, TriangleAlert, X } from 'lucide-react';
import type { ExtremeStatus } from './DashboardProvider';
import { SidebarAppSection } from './SidebarAppSection';
import { DASHBOARD_LOCATION_PARAM, withLocationParam } from './utils/locationParam';
import styles from './dashboard.module.css';

/** @deprecated Tab-based navigation is replaced by nested routes. Kept for backwards compatibility. */
type DashboardTab = 'home' | 'forecast' | 'hourly';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Home', Icon: Home, exact: true },
  { href: '/dashboard/forecast', label: '10 Day Forecast', Icon: CalendarDays, exact: false },
  { href: '/dashboard/hourly', label: 'Hourly Forecasts', Icon: Clock3, exact: false },
  { href: '/dashboard/extreme-weather', label: 'Severe', Icon: TriangleAlert, exact: false },
  { href: '/dashboard/heat-cold', label: 'Heat & Cold', Icon: ThermometerSun, exact: false },
] as const;

function isNavActive(pathname: string | null, href: string, exact: boolean): boolean {
  if (!pathname) return false;
  if (exact) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function DashboardSidebar({ open, onClose, extremeStatus = 'none', activeTab, onSelect }: {
  open: boolean;
  onClose: () => void;
  extremeStatus?: ExtremeStatus;
  /** @deprecated Use nested routes instead. */
  activeTab?: DashboardTab;
  /** @deprecated Use nested routes instead. */
  onSelect?: (tab: DashboardTab) => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const locationParam = searchParams.get(DASHBOARD_LOCATION_PARAM);
  const hrefFor = (href: string) => withLocationParam(href, locationParam);

  useEffect(() => {
    if (!open) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [open, onClose]);

  const legacyTabFor = (href: string): DashboardTab | null => {
    if (href === '/dashboard') return 'home';
    if (href === '/dashboard/forecast') return 'forecast';
    if (href === '/dashboard/hourly') return 'hourly';
    return null;
  };

  return <>
    <button
      type="button"
      className={`${styles.sidebarBackdrop} ${open ? styles.sidebarBackdropOpen : ''}`}
      aria-label="Close navigation menu"
      tabIndex={open ? 0 : -1}
      onClick={onClose}
    />
    <aside id="dashboard-sidebar" className={`${styles.sidebar} ${open ? styles.sidebarOpen : ''}`} aria-label="Dashboard navigation">
      <Link href="/" className={styles.sidebarBrand} onClick={onClose}>
        <Image src="/assets/EdgeWARN-2026.png" alt="EdgeWARN logo" width={30} height={30} className={styles.brandLogo} priority />
        <span className={styles.brandText}>EdgeWARN</span>
      </Link>
      <div className={styles.sidebarMobileHeader}>
        <strong>Dashboard</strong>
        <button type="button" onClick={onClose} aria-label="Close navigation menu"><X size={18} /></button>
      </div>

      <nav className={styles.sidebarNav} aria-label="Dashboard">
        {NAV_ITEMS.map(({ href, label, Icon }) => {
          const legacyTab = legacyTabFor(href);
          const active = legacyTab && activeTab
            ? activeTab === legacyTab
            : isNavActive(pathname, href, href === '/dashboard');
          const showStatusDot = href === '/dashboard/extreme-weather' && extremeStatus !== 'none';
          return (
            <Link
              key={href}
              href={hrefFor(href)}
              className={`${styles.sidebarItem} ${active ? styles.sidebarItemActive : ''}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                if (legacyTab && onSelect) onSelect(legacyTab);
                onClose();
              }}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
              {showStatusDot && (
                <span
                  className={`${styles.sidebarStatusDot} ${extremeStatus === 'warning' ? styles.headerStatusDotActive : extremeStatus === 'elevated' ? styles.sidebarStatusDotElevated : styles.headerStatusDotQuiet}`}
                  aria-label={extremeStatus === 'warning' ? 'Active warning' : 'Elevated risk'}
                  role="status"
                />
              )}
            </Link>
          );
        })}
      </nav>

      <SidebarAppSection onClose={onClose} />
    </aside>
  </>;
}
