'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useDashboard } from './DashboardProvider';
import { DashboardHeader } from './DashboardHeader';
import { DashboardSidebar } from './DashboardSidebar';
import { DashboardFooter } from './DashboardFooter';
import { DashboardHorizonBackground } from './DashboardHorizonBackground';
import { FirstVisitHero } from './FirstVisitHero';
import { HomeFrame } from './home/HomeFrame';
import { StateCard } from './home/StateCard';
import { PHONE_QUERY } from './breakpoints';
import homeStyles from './home/home.module.css';
import styles from './dashboard.module.css';

/** Routes that wear the home frame on desktop too. Severe and Heat & Cold join them only on phones. */
const FRAMED_ON_DESKTOP = new Set(['/dashboard/hourly', '/dashboard/forecast']);

export function DashboardShell({ children }: { children: ReactNode }) {
  const {
    placeName,
    weather,
    latestScanAt,
    sidebarOpen,
    setSidebarOpen,
    extremeStatus,
    location,
    hasNearbyThunderstorm,
  } = useDashboard();
  const pathname = usePathname();
  const phone = useMediaQuery(PHONE_QUERY);

  // The home page draws its own frame, because its warning state changes the frame's tokens.
  if (pathname === '/dashboard') {
    return <div className={styles.page}>{children}</div>;
  }
  // One frame on a phone: the same top bar, sky and tab bar on every page.
  if (phone || FRAMED_ON_DESKTOP.has(pathname)) {
    return <div className={styles.page}><HomeFrame>{children}</HomeFrame></div>;
  }

  // Desktop Severe and Heat & Cold keep the older shell until the desktop pass. `briefing` gives it the shared
  // tokens, so the search, the consent strip and the state component look the same here.
  return (
    <main className={`${styles.page} ${homeStyles.briefing}`} data-weather-icons="filled">
      <DashboardHorizonBackground
        category={hasNearbyThunderstorm ? 'thunder' : weather.forecast.data?.current.category ?? null}
        location={location}
        windLabel={weather.forecast.data?.current.wind}
        cloudCoverPercent={weather.forecast.data?.current.cloudCoverPercent}
      />
      <DashboardHeader
        status={{
          locationName: placeName,
          alertCount: weather.alerts.data.length,
          alertsLoading: weather.alerts.loading,
          updatedAt: latestScanAt,
        }}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen(open => !open)}
      />
      <div className={styles.dashboardShell}>
        <DashboardSidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          extremeStatus={extremeStatus}
        />
        <div className={styles.dashboardMain}>
          <div className={styles.content}>
            {location ? children : <StateCard kind="empty" />}
          </div>
          <DashboardFooter />
        </div>
      </div>
      <FirstVisitHero />
    </main>
  );
}
