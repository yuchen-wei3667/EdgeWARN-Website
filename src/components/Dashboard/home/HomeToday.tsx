'use client';

import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useDashboard } from '../DashboardProvider';
import { PHONE_QUERY } from '../breakpoints';
import { pickHomeWarning } from '../utils/homeWarning';
import { statusLine } from './today';
import { HomeFrame } from './HomeFrame';
import { TodayHero, TodayRightNow, TodayStatus } from './TodayNow';
import { TodayHours } from './TodayHours';
import { TodayDetailsCard, TodayRadarCard } from './TodayDetails';
import { TodayRivers } from './TodayRivers';
import { TodayWarning } from './TodayWarning';
import { StateCard } from './StateCard';
import { pageState } from './pageState';
import { TodaySkeleton } from './Skeletons';
import styles from './home.module.css';

/**
 * The dashboard home. Calm: the sky follows the current condition (skyFor). A significant NWS alert at the
 * location (pickHomeWarning) switches the whole page to the warning state, lit by the official event colour.
 * Every state ends in data, the skeleton, an error with a retry, or the empty state.
 */
export function HomeToday() {
  const {
    location, placeName, weather, forecastFailure, brief, briefLoading, timeZone,
    radarUpdatedAt, handleRadarTimestamp, rivers,
  } = useDashboard();
  const phone = useMediaQuery(PHONE_QUERY);
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const warning = location ? pickHomeWarning(weather.alerts.data, zone) : null;
  const state = pageState(location, weather.forecast, forecastFailure);
  const place = placeName ?? location?.name ?? '';

  if (!location) return <HomeFrame><StateCard kind="empty" /></HomeFrame>;

  if (warning) {
    return (
      <HomeFrame warning={warning}>
        <TodayWarning
          warning={warning}
          alerts={weather.alerts.data}
          location={location}
          placeName={place}
          timeZone={zone}
          nearestStorm={weather.storms.data[0]}
          radarUpdatedAt={radarUpdatedAt}
          onTimestampChange={handleRadarTimestamp}
        />
        {state === 'ready' ? <>
          <TodayRightNow forecast={weather.forecast} />
          <TodayHours state={weather.forecast} phone={phone} />
        </> : state === 'loading' ? null : <StateCard kind={state === 'unsupported' ? 'unsupported' : 'error'} />}
        {state !== 'loading' && <TodayRivers rivers={rivers.data} timeZone={zone} />}
      </HomeFrame>
    );
  }

  return (
    <HomeFrame>
      {state === 'loading' && <TodaySkeleton label={placeName ? `Loading the forecast for ${placeName}` : 'Loading the forecast'} />}
      {(state === 'error' || state === 'unsupported') && <>
        <TodayStatus status={statusLine(weather.alerts, weather.outlook)} />
        <StateCard kind={state} />
        <TodayRivers rivers={rivers.data} timeZone={zone} />
        {/* Radar does not depend on the forecast, so it stays useful while the forecast is down. */}
        {state === 'error' && (
          <div className={styles.lower}>
            <TodayRadarCard location={location} storms={weather.storms} precipRateInHr={null} onTimestampChange={handleRadarTimestamp} />
          </div>
        )}
      </>}
      {state === 'ready' && <>
        <TodayStatus status={statusLine(weather.alerts, weather.outlook)} />
        <TodayHero forecast={weather.forecast} brief={brief} briefLoading={briefLoading} placeName={place} />
        <TodayHours state={weather.forecast} phone={phone} />
        <TodayRivers rivers={rivers.data} timeZone={zone} />
        <div className={styles.lower}>
          <TodayRadarCard location={location} storms={weather.storms} precipRateInHr={weather.forecast.data?.current.precipRateInHr} onTimestampChange={handleRadarTimestamp} />
          <TodayDetailsCard forecast={weather.forecast} outlook={weather.outlook} rivers={rivers} location={location} />
        </div>
      </>}
    </HomeFrame>
  );
}
