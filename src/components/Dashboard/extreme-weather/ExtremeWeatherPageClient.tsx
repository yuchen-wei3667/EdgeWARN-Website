'use client';

import { useMediaQuery } from '@/hooks/useMediaQuery';
import { PHONE_QUERY } from '../breakpoints';
import { HazardSwitch, PageHead } from '../home/PageHead';
import { StateCard } from '../home/StateCard';
import { clockTime } from '../utils/timeLabels';
import { WeekAhead } from './OutlookAxis';
import { SevereHeader } from './SevereHeader';
import { SevereSkeleton } from './SevereSkeleton';
import { CalmLine, NewWarningAnnouncer, OtherAlerts, OutlookSign, WarningSign } from './SevereSign';
import { useSevereModel } from './useSevereModel';
import styles from './severe.module.css';

/** The Severe side of the Hazards tab. On a phone it sits in the home frame under the Severe / Heat & Cold switch. */
export function ExtremeWeatherPageClient() {
  const m = useSevereModel();
  const phone = useMediaQuery(PHONE_QUERY);
  const head = phone
    ? <>
      <HazardSwitch />
      <PageHead title="Severe weather" meta={m.updatedAt ? <span>Updated {clockTime(m.updatedAt, m.zone)}</span> : null} />
      {m.errors.length > 0 && <ul className={styles.errors}>{m.errors.map(error => <li key={error}>{error}</li>)}</ul>}
    </>
    : <SevereHeader place={m.placeName} updatedAt={m.updatedAt} errors={m.errors} />;

  if (!m.location) return <div className={styles.page}>{phone && <HazardSwitch />}<StateCard kind="empty" /></div>;

  const { top } = m;
  const onSign = top.kind === 'emergency' || top.kind === 'warning' || top.kind === 'watch';
  const ready = m.status === 'ready';

  return <div className={styles.page}>
    {head}
    <NewWarningAnnouncer top={onSign ? top : null} />
    {/* Alerts are live while outlooks load, so a warning never waits on the skeleton. */}
    {onSign && <WarningSign top={top} alerts={m.alerts} location={m.location} />}
    <OtherAlerts alerts={m.outside} />
    {!ready && <SevereSkeleton sign={!onSign} />}
    {ready && top.kind === 'outlook' && <OutlookSign top={top} />}
    {ready && top.kind === 'calm' && <CalmLine top={top} />}
    {ready && <>
      <WeekAhead week={m.week} />
      <p className={styles.sources}>Outlooks: NOAA Storm Prediction Center and Weather Prediction Center. Alerts: National Weather Service.</p>
    </>}
  </div>;
}
