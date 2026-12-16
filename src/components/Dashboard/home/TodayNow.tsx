'use client';

import type { ForecastBundle } from '@/components/Forecast/types';
import type { SourceState } from '../types';
import type { DashboardBrief } from '../hooks/useExtremeWeatherBrief';
import { useMinuteClock } from '../hooks/useMinuteClock';
import { clockTime } from '../utils/timeLabels';
import { precipChanceLabel, windLabel, withoutDuplicateNextHour } from '../utils/hourlyDisplay';
import type { StatusLine } from './today';
import styles from './home.module.css';

const degrees = (value: number | null | undefined) => (value != null ? `${Math.round(value)}°` : null);

/** Chance of precipitation for the current hour, as the strip shows it. */
const rainChance = (data: ForecastBundle) => (data.hourly[0]?.precipitation != null ? `${Math.round(data.hourly[0].precipitation)}%` : null);

/** "No warnings, watches or severe outlooks", or "Can't check alerts right now" with a hollow dot. Freshness is in the footer. */
export function TodayStatus({ status }: { status: StatusLine }) {
  return (
    <p className={styles.pill} role="status">
      <span className={styles.pillDot} data-tone={status.tone} aria-hidden="true" />
      <span>{status.text}</span>
    </p>
  );
}

/** Label and value pairs; pairs without a value are left out rather than shown as a dash. */
export function Facts({ items, className }: { items: Array<[string, string | null]>; className: string }) {
  const shown = items.filter((item): item is [string, string] => item[1] != null);
  if (!shown.length) return null;
  return <dl className={className}>{shown.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

/** The calm hero: place and time, the big temperature, the brief in one line, four readings. */
export function TodayHero({ forecast, brief, briefLoading, placeName }: {
  forecast: SourceState<ForecastBundle | null>;
  brief: DashboardBrief;
  briefLoading: boolean;
  placeName: string;
}) {
  const now = useMinuteClock();
  const data = forecast.data;
  // HomeToday shows the skeleton or the error state until there is data.
  if (!data) return null;
  const temps = withoutDuplicateNextHour(data.hourly, now).slice(0, 12).map(hour => Math.round(hour.temperature));
  const range = temps.length ? `${Math.min(...temps)}° – ${Math.max(...temps)}°` : null;
  // An everyday brief reads as one line: the lead, then what to bring. Any other brief keeps the lead short
  // and puts its detail and action in smaller lines under it, where long official wording still fits.
  const everyday = brief.kind === 'everyday';
  const second = everyday ? brief.action : undefined;
  const notes = [...new Set([...(everyday ? [] : [brief.detail, brief.action]), ...brief.guidance].filter((item): item is string => !!item))];

  return (
    <section className={styles.hero} aria-label="Current conditions">
      <div>
        <p className={styles.where}>{placeName}<time dateTime={new Date(now).toISOString()}>{clockTime(now, data.location.timeZone)}</time></p>
        <p className={styles.temp}>{degrees(data.current.temperature) ?? '--'}</p>
      </div>
      <div className={styles.summary}>
        {briefLoading ? <h1>Reviewing the latest guidance…</h1> : (
          <h1>{brief.title}{/[.!?]$/.test(brief.title) ? '' : '.'}{second && <span className={styles.muted}> {second}</span>}</h1>
        )}
        {!briefLoading && notes.map(item => <p key={item} className={styles.guidance}>{item}</p>)}
        <Facts className={styles.stats} items={[
          ['Feels like', degrees(data.current.feelsLike)],
          [precipChanceLabel(data.current.temperature), rainChance(data)],
          ['Wind', windLabel(data.current.wind)],
          ['Next 12 hours', range],
        ]} />
      </div>
    </section>
  );
}

/** The compact current conditions under a warning. */
export function TodayRightNow({ forecast }: { forecast: SourceState<ForecastBundle | null> }) {
  const data = forecast.data;
  if (!data) return null;
  return (
    <section className={styles.rightNow} aria-label="Right now">
      <div className={styles.rightNowLead}>
        <p className={styles.rightNowTemp}>{degrees(data.current.temperature) ?? '--'}</p>
        <p className={styles.rightNowText}>{data.current.shortForecast}</p>
      </div>
      <Facts className={`${styles.facts} ${styles.inline}`} items={[['Wind', windLabel(data.current.wind)], [precipChanceLabel(data.current.temperature), rainChance(data)]]} />
    </section>
  );
}
