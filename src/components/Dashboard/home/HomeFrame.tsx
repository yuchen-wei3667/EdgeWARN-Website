'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useDashboard } from '../DashboardProvider';
import { DashboardHorizonBackground } from '../DashboardHorizonBackground';
import { PHONE_QUERY } from '../breakpoints';
import { FirstVisitHero } from '../FirstVisitHero';
import type { HomeWarning } from '../utils/homeWarning';
import { skyFor } from './today';
import { TodayHeader, TodayTabBar } from './TodayNav';
import { TodayFooter } from './TodayFooter';
import styles from './home.module.css';

/**
 * The chrome every dashboard page wears on a phone (and Today, Hourly and 10-Day on desktop): the sun-and-ground
 * background under a scrim that keeps text legible, the sky tokens that follow the weather, the top bar with the
 * location search, the footer, the consent strip and the phone tab bar. A significant alert (`warning`) switches
 * the tokens to the warning state, where the event glow replaces the landscape.
 */
export function HomeFrame({ warning = null, children }: { warning?: HomeWarning | null; children: ReactNode }) {
  const { location, placeName, weather, hasNearbyThunderstorm, radarUpdatedAt } = useDashboard();
  const phone = useMediaQuery(PHONE_QUERY);
  const sky = skyFor(weather.forecast.data?.current.category, hasNearbyThunderstorm);
  const tone = warning ? { '--hd-event': warning.color, '--hd-event-ink': warning.ink } as CSSProperties : undefined;

  return (
    <div className={styles.home} data-layout={phone ? 'phone' : 'desktop'} data-sky={sky} data-state={warning ? 'alert' : 'calm'} style={tone}>
      {/* The warning ground and event glow are the whole background: no sun or hills behind an alert. */}
      {!warning && (
        <DashboardHorizonBackground
          category={hasNearbyThunderstorm ? 'thunder' : weather.forecast.data?.current.category ?? null}
          location={location}
          windLabel={weather.forecast.data?.current.wind}
          cloudCoverPercent={weather.forecast.data?.current.cloudCoverPercent}
          band={phone}
        />
      )}
      <div className={styles.scrim} aria-hidden="true" />
      <TodayHeader phone={phone} location={location} placeName={placeName} placePending={!!location && placeName == null} />
      <main className={styles.main}>
        {children}
        <TodayFooter weather={weather} radarUpdatedAt={radarUpdatedAt} showForecastAge={!warning} />
      </main>
      <FirstVisitHero />
      {phone && <TodayTabBar location={location} />}
    </div>
  );
}
