'use client';

import type { MouseEvent, ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ArrowUpRight, CalendarDays, Clock3, Map as MapIcon, Sun, TriangleAlert, type LucideIcon } from 'lucide-react';
import { DashboardMapLink } from '../DashboardMapLink';
import { DASHBOARD_LOCATION_PARAM, withLocationParam } from '../utils/locationParam';
import { radarMapHref } from '../utils/homeLinks';
import type { DashboardLocation } from '../types';
import { LocationSearch } from './LocationSearch';
import styles from './home.module.css';
import { prefersReducedMotion } from '../../../utils/helpers/dom';

interface View {
  label: string;
  href: string;
  Icon: LucideIcon;
  map?: boolean;
  current?: boolean;
}

/** The Hazards tab holds Severe and Heat & Cold behind a switch at the top of each page. */
export const HAZARD_ROUTES = ['/dashboard/extreme-weather', '/dashboard/heat-cold'] as const;

function useViews(location: DashboardLocation | null, hazards: boolean): View[] {
  const param = useSearchParams().get(DASHBOARD_LOCATION_PARAM);
  const path = usePathname();
  return [
    { label: 'Today', href: withLocationParam('/dashboard', param), Icon: Sun, current: path === '/dashboard' },
    { label: 'Hourly', href: withLocationParam('/dashboard/hourly', param), Icon: Clock3, current: path === '/dashboard/hourly' },
    { label: '10-Day', href: withLocationParam('/dashboard/forecast', param), Icon: CalendarDays, current: path === '/dashboard/forecast' },
    ...(hazards ? [{ label: 'Hazards', href: withLocationParam(HAZARD_ROUTES[0], param), Icon: TriangleAlert, current: (HAZARD_ROUTES as readonly string[]).includes(path) }] : []),
    { label: 'Map', href: location ? radarMapHref(location) : '/interactive-map', Icon: MapIcon, map: true },
  ];
}

/** Tapping the tab you are on scrolls back to the top, as native tab bars do. Smooth unless motion is reduced. */
function scrollToTopIfCurrent(event: MouseEvent<HTMLAnchorElement>, current: boolean | undefined) {
  if (!current) return;
  event.preventDefault();
  const reduce = prefersReducedMotion();
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
}

function ViewLink({ view, className, children }: { view: View; className: string; children: ReactNode }) {
  if (view.map) return <DashboardMapLink href={view.href} source="home-nav" className={className}>{children}</DashboardMapLink>;
  return <Link href={view.href} className={className} aria-current={view.current ? 'page' : undefined} onClick={event => scrollToTopIfCurrent(event, view.current)}>{children}</Link>;
}

/** Logo, location search and (on desktop) the view switcher. */
export function TodayHeader({ phone, location, placeName, placePending }: {
  phone: boolean;
  location: DashboardLocation | null;
  placeName: string | null;
  placePending: boolean;
}) {
  const views = useViews(location, false);
  return (
    <header className={styles.top}>
      <div className={styles.topInner}>
        <Link href="/" className={`${styles.brand} ${styles.press}`} aria-label="EdgeWARN home">
          <Image src="/assets/EdgeWARN-2026.png" alt="" width={44} height={44} priority />
        </Link>
        <LocationSearch phone={phone} placeName={placeName} pending={placePending} />
        {!phone && (
          <nav aria-label="Views" className={styles.tabs}>
            {views.map(view => (
              <ViewLink key={view.label} view={view} className={`${styles.tab} ${styles.press}`}>
                {view.label}
                {view.map && <><ArrowUpRight className={styles.tabOut} aria-hidden="true" /><span className={styles.srOnly}> (leaves the dashboard)</span></>}
              </ViewLink>
            ))}
          </nav>
        )}
      </div>
    </header>
  );
}

/** Phone: the views as a bottom tab bar, with Hazards for Severe and Heat & Cold. Map leaves the dashboard. */
export function TodayTabBar({ location }: { location: DashboardLocation | null }) {
  const views = useViews(location, true);
  return (
    <nav aria-label="Views" className={styles.tabbar}>
      {views.map(view => (
        <ViewLink key={view.label} view={view} className={`${styles.tabbarItem} ${styles.press}`}>
          <view.Icon aria-hidden="true" />
          {view.label}
          {view.map && <><ArrowUpRight className={styles.tabOut} aria-hidden="true" /><span className={styles.srOnly}> (leaves the dashboard)</span></>}
        </ViewLink>
      ))}
    </nav>
  );
}
