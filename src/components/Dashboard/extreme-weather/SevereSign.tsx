'use client';

import { readTimestampHistory, recordTimestampHistory } from '@/utils/helpers/timestampHistory';

import { useEffect, useId, useState } from 'react';
import type { NWSAlertFeature } from '@/types';
import { DashboardMapLink } from '../DashboardMapLink';
import { useEASVerification } from '../hooks/useEASVerification';
import { alertEASKey } from '@edgewarn/web-utils/alerts';
import type { DashboardLocation } from '../types';
import type { AlertLine, AlertTop, CalmTop, OutlookTop, TopModel } from './severe';
import styles from './severe.module.css';
import { alertMapHref } from '../utils/timeLabels';

const PULSED_KEY = 'severe:pulsed';
const mapHref = (location: DashboardLocation, layers: string) =>
  `/interactive-map?lat=${location.lat.toFixed(4)}&lon=${location.lon.toFixed(4)}&zoom=7&layers=${layers}`;

function readPulsed(): Set<string> {
  try { return new Set(Object.keys(readTimestampHistory(window.sessionStorage, PULSED_KEY))); } catch { return new Set(); }
}

/** True once per EAS key per browser session, so switching tabs never re-alarms. */
function usePulseOnce(key: string | null): boolean {
  const [pulsedKey, setPulsedKey] = useState<string | null>(null);
  useEffect(() => {
    if (!key || readPulsed().has(key)) return;
    // Claim the key in a frame callback so a cancelled effect (Strict Mode) can't burn it.
    const frame = window.requestAnimationFrame(() => {
      const pulsed = readPulsed();
      if (pulsed.has(key)) return;
      try { recordTimestampHistory(window.sessionStorage, PULSED_KEY, [key]); } catch { /* storage unavailable */ }
      setPulsedKey(key);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [key]);
  return key != null && pulsedKey === key;
}

/** Alerts in effect at the location that this page has no sign for, one line each. */
export function OtherAlerts({ alerts }: { alerts: AlertLine[] }) {
  if (!alerts.length) return null;
  return <section className={styles.calm} aria-label="Other alerts in effect">
    {alerts.map(alert => <p key={alert.id || alert.event}>
      Also in effect: {alert.id ? <a className={styles.signInline} href={alertMapHref(alert.id)}>{alert.event}</a> : alert.event}
      {alert.until ? ` until ${alert.until}` : ''}.
    </p>)}
  </section>;
}

function AlsoInEffect({ alerts }: { alerts: AlertLine[] }) {
  if (!alerts.length) return null;
  return <ul className={styles.signList}>{alerts.map(alert => <li key={alert.id || alert.event}>
    Also in effect: {alert.id ? <a className={styles.signInline} href={alertMapHref(alert.id)}>{alert.event}</a> : alert.event}
    {alert.until ? ` until ${alert.until}` : ''}.
  </li>)}</ul>;
}

function Watching({ lines, className }: { lines: string[]; className: string }) {
  if (!lines.length) return null;
  return <ul className={className}>{lines.map(line => <li key={line}>{line}</li>)}</ul>;
}

/** Warning, watch and emergency signs, in the event's official NWS map color. */
export function WarningSign({ top, alerts, location }: { top: AlertTop; alerts: NWSAlertFeature[]; location: DashboardLocation }) {
  const titleId = useId();
  const { currentEasKeys } = useEASVerification(alerts);
  const key = alertEASKey(top.alert);
  const currentEAS = currentEasKeys.has(key);
  const pulse = usePulseOnce(currentEAS ? key : null);

  return <section
    className={`${styles.sign} ${styles.enter}`}
    data-kind={top.kind}
    data-event={top.event}
    data-pulse={pulse ? '' : undefined}
    aria-labelledby={titleId}
  >
    {top.band && <p className={styles.band}>{top.band}</p>}
    <div className={styles.signTop}>
      <h2 id={titleId} className={styles.signLevel}>{top.title}</h2>
      <p className={styles.signSource}>National Weather Service</p>
    </div>
    {top.lead && <p className={styles.signLead}>{top.lead}</p>}
    <p className={styles.signWindow}>{top.until ? `Until ${top.until}.` : 'End time unavailable.'}</p>
    <p className={styles.signCommand}>{top.command}</p>
    {top.hazards && <p className={styles.signAdvisory}>{top.hazards}</p>}
    <div className={styles.signActions}>
      {top.id && <a className={styles.signLink} href={alertMapHref(top.id)}>Read alert</a>}
      <DashboardMapLink href={mapHref(location, 'alerts')} source="severe-sign" className={styles.signLink}>Track on map</DashboardMapLink>
    </div>
    <AlsoInEffect alerts={top.others} />
    <Watching lines={top.watching} className={styles.signList} />
  </section>;
}

/** Tinted sign for a Slight-or-higher outlook in Days 1–3. */
export function OutlookSign({ top }: { top: OutlookTop }) {
  const titleId = useId();
  return <section className={`${styles.sign} ${styles.outlook} ${styles.enter}`} data-category={top.category} aria-labelledby={titleId}>
    <div className={styles.signTop}>
      <h2 id={titleId} className={styles.signLevel}>{top.headline}</h2>
      <p className={styles.signSource}>{top.source === 'SPC' ? 'Storm Prediction Center' : 'Weather Prediction Center'}</p>
    </div>
    <p className={styles.signWindow}>{top.official}{top.threat ? ` ${top.threat}` : ''}</p>
    <p className={styles.signCommand}>{top.command}</p>
    {top.also && <p className={styles.signAdvisory}>{top.also}</p>}
    <AlsoInEffect alerts={top.advisories} />
    <Watching lines={top.watching} className={styles.signList} />
  </section>;
}

/** One quiet sentence when there is nothing to act on. */
export function CalmLine({ top }: { top: CalmTop }) {
  return <div className={styles.calm}>
    <p>{top.message}</p>
    {top.advisories.map(alert => <p key={alert.id || alert.event} className={styles.calmNote}>
      Also in effect: {alert.id ? <a className={styles.signInline} href={alertMapHref(alert.id)}>{alert.event}</a> : alert.event}
      {alert.until ? ` until ${alert.until}` : ''}.
    </p>)}
    {top.watching.map(line => <p key={line} className={styles.calmNote}>{line}</p>)}
  </div>;
}

/**
 * Announces only a new top alert, in one sentence. Silent on first load and on
 * re-renders, so the sign itself never needs to be a live region.
 */
export function NewWarningAnnouncer({ top }: { top: TopModel | null }) {
  const id = top && 'announcement' in top ? top.id : null;
  const sentence = top && 'announcement' in top ? top.announcement : '';
  const [seen, setSeen] = useState(id);
  const [message, setMessage] = useState('');
  if (id !== seen) {
    setSeen(id);
    setMessage(id ? sentence : '');
  }
  return <p className={styles.srOnly} role="alert">{message}</p>;
}
