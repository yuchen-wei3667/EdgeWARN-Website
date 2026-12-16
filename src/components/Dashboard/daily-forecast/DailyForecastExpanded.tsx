'use client';

import type { DailyRow, ForecastBundle } from '@/components/Forecast/types';
import type { NWSAlertFeature } from '@/types';
import { additionalDetails, selectDay, summary } from '@/components/Forecast/daily-details/derive';
import type { ForecastDetails, ForecastInterval } from '@/components/Forecast/daily-details/types';
import { recommendations } from '@/components/Forecast/daily-details/recommendations';
import { useForecastPreferences } from '../DailyForecastPreferences';
import { ForecastAlertBanner } from '../ForecastAlertBanner';
import { useForecastClock } from './useForecastClock';
import { ForecastChart } from './ForecastChart';
import styles from './daily-forecast.module.css';

export function DailyForecastExpanded({ daily, bundle, details: forecastDetails, uvIntervals, cloudCoverIntervals, alerts, loading }: { daily: DailyRow; bundle: ForecastBundle; details?: ForecastDetails; uvIntervals?: ForecastInterval[]; cloudCoverIntervals?: ForecastInterval[]; alerts?: NWSAlertFeature[]; loading: boolean }) {
  const now = useForecastClock();
  const { settings, preferredVariable, setPreferredVariable } = useForecastPreferences();
  const day = selectDay(forecastDetails, daily.key, bundle.location.timeZone, now, uvIntervals, cloudCoverIntervals);
  const advice = recommendations(day);
  const details = additionalDetails(day, settings);
  return <div className={styles.expanded}>
    <ForecastAlertBanner alerts={alerts} timeZone={day.timeZone} now={now} />
    {daily.source === 'Open-Meteo' && <p className={styles.intervalNote}>Daily forecast and available hourly details from Open-Meteo.</p>}
    <section className={styles.dailySummary}><p className={styles.summary}>{summary(day, daily, settings, bundle.current)}</p></section>
    <ForecastChart day={day} preferred={preferredVariable} onVariableChange={setPreferredVariable} units={settings} advice={advice} details={details} loading={loading && !forecastDetails} />
  </div>;
}
