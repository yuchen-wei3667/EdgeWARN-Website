'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowUpRight, TriangleAlert } from 'lucide-react';
import type { NWSAlertFeature } from '@/types';
import AlertDetailsModal from '@/components/UI/Modals/AlertDetailsModal';
import type { DashboardLocation, NearbyStorm } from '../types';
import type { HomeWarning } from '../utils/homeWarning';
import { DashboardMapLink } from '../DashboardMapLink';
import { DASHBOARD_LOCATION_PARAM, withLocationParam } from '../utils/locationParam';
import { alertsMapHref } from '../utils/homeLinks';
import { alertMapHref, clockTime } from '../utils/timeLabels';
import { hasSevereSign } from '../extreme-weather/severe';
import { hazardLine, warningCopy } from '@edgewarn/web-utils/alerts';
import { alertMotion, warningAreaPhrase, warningHeadline } from './today';
import { TodayRadarMap } from './TodayRadar';
import { Facts } from './TodayNow';
import styles from './home.module.css';
import { validDateString } from '@/utils/helpers/format';

/**
 * The top of the page while a significant NWS alert covers the location. Wording: warningHeadline in today.ts.
 * "What to do now" opens the Severe page when it leads with this alert; otherwise it opens the alert's own
 * instructions here, so the page one tap away never contradicts this one.
 */
export function TodayWarning({ warning, alerts, location, placeName, timeZone, nearestStorm, radarUpdatedAt, onTimestampChange }: {
  warning: HomeWarning;
  alerts: NWSAlertFeature[];
  location: DashboardLocation;
  placeName: string;
  timeZone: string;
  nearestStorm: NearbyStorm | undefined;
  radarUpdatedAt: string | null;
  onTimestampChange: (timestamp: string | null) => void;
}) {
  const param = useSearchParams().get(DASHBOARD_LOCATION_PARAM);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const { alert, event, alertId } = warning;
  const copy = warningCopy(alert);
  const body = [copy.lead, hazardLine(alert), copy.command].filter(Boolean).join(' ');
  const ends = validDateString(alert.properties.ends) ?? validDateString(alert.properties.expires);
  const sent = validDateString(alert.properties.sent);
  const motion = alertMotion(alert) ?? nearestStorm?.motion ?? null;
  const area = warningAreaPhrase(event);
  const others = [...new Set(alerts.filter(other => other !== alert).map(other => other.properties.event))];
  const until = ends ? `Until ${clockTime(ends, timeZone)}` : 'In effect';
  const issued = sent ? [clockTime(sent, timeZone), alert.properties.senderName].filter(Boolean).join(' · ') : null;
  const mapHref = alertsMapHref(location);
  const geometry = alert.geometry;
  // Zone-only alerts have no polygon; the map then shows radar alone.
  const alertArea = geometry?.type === 'Polygon' || geometry?.type === 'MultiPolygon' ? { geometry, color: warning.color } : null;
  const button = `${styles.btn} ${styles.press}`;

  return (
    <section className={styles.warning} aria-label="Active weather alert">
      <div className={styles.warningText}>
        <div className={styles.warningMeta}>
          <p className={styles.eventPill}><TriangleAlert aria-hidden="true" />{event}</p>
          <span>{until}{area ? ` · ${placeName} ${area}` : ''}</span>
        </div>
        <h1>{warningHeadline(alert)}</h1>
        <p className={styles.srOnly} role="alert">{`${event}. ${until}. ${copy.command}`}</p>
        {body && <p className={styles.warningBody}>{body}</p>}
        <div className={styles.actions}>
          {hasSevereSign(alert) ? (
            <Link className={`${button} ${styles.btnPrimary}`} href={withLocationParam('/dashboard/extreme-weather', param)}>What to do now</Link>
          ) : (
            <button type="button" className={`${button} ${styles.btnPrimary}`} onClick={() => setInstructionsOpen(true)}>What to do now</button>
          )}
          {alertId && (
            <Link className={`${button} ${styles.btnSecondary}`} href={alertMapHref(alertId)}>
              Full NWS alert<ArrowUpRight aria-hidden="true" /><span className={styles.srOnly}> (leaves the dashboard)</span>
            </Link>
          )}
        </div>
        <Facts className={`${styles.facts} ${styles.inline}`} items={[
          ['Expires', ends ? clockTime(ends, timeZone) : null],
          ['Storm motion', motion],
          ['Issued', issued],
        ]} />
        {others.length > 0 && <p className={styles.also}>Also in effect: {others.join(', ')}</p>}
      </div>
      <DashboardMapLink href={mapHref} source="extreme-hero" className={`${styles.warningMap} ${styles.press}`}>
        <TodayRadarMap location={location} href={mapHref} onTimestampChange={onTimestampChange} alertArea={alertArea} />
        <span className={styles.mapCaption}>
          <span>{radarUpdatedAt ? `Radar · ${clockTime(radarUpdatedAt, timeZone)}` : 'Radar'}</span>
          <span className={styles.mapCaptionLink}>Open map<ArrowUpRight aria-hidden="true" /><span className={styles.srOnly}> (leaves the dashboard)</span></span>
        </span>
      </DashboardMapLink>
      <AlertDetailsModal isOpen={instructionsOpen} feature={instructionsOpen ? alert : null} onClose={() => setInstructionsOpen(false)} timeZone={timeZone} focusSection="instruction" />
    </section>
  );
}
