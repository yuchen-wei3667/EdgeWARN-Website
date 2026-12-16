'use client';

import { useId, useState, type CSSProperties } from 'react';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import type { NWSAlertFeature } from '@/types';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import AlertDetailsModal from '@/components/UI/Modals/AlertDetailsModal';
import { useForecastClock } from './daily-forecast/useForecastClock';
import { dayClock, durationLabel } from './utils/timeLabels';
import { trackEvent } from '@/utils/analytics';
import homeStyles from './home/home.module.css';

/** "Expires Sun 1:00 AM (10 h 46 min)", "Starts Sat 4:00 PM (2 h)" or "Expired Sat 9:00 AM". */
function alertTiming(alert: NWSAlertFeature, now: number, timeZone: string | undefined): string | null {
  const start = Date.parse(alert.properties.onset || alert.properties.effective || alert.properties.sent);
  const expires = Date.parse(alert.properties.expires);
  const ends = Date.parse(alert.properties.ends);
  const end = Number.isFinite(ends) && Number.isFinite(expires) ? Math.min(ends, expires) : Number.isFinite(ends) ? ends : expires;
  const upcoming = Number.isFinite(start) && start > now;
  const time = upcoming ? start : end;
  if (!Number.isFinite(time)) return null;
  const verb = upcoming ? 'Starts' : time <= now ? 'Expired' : 'Expires';
  return `${verb} ${dayClock(time, timeZone)}${time > now ? ` (${durationLabel(time - now)})` : ''}`;
}

/** The alert banner on Hourly and 10-Day: one shape from the Briefing tokens, the event colour as a straight edge. */
export function ForecastAlertBanner({ alerts, timeZone, now: suppliedNow }: { alerts?: NWSAlertFeature[]; timeZone?: string; now?: number }) {
  const clock = useForecastClock(suppliedNow == null);
  const now = suppliedNow ?? clock;
  const listId = useId();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const applicable = alerts ?? [];
  const top = applicable[0];
  if (!top) return null;
  const selected = applicable.find(alert => alert.id === selectedId) ?? null;
  const color = getEventColors(top.properties.event, top.properties.severity).border;
  const timing = alertTiming(top, now, timeZone);
  const open = (alert: NWSAlertFeature) => {
    trackEvent('dashboard_alert_open', { event_type: alert.properties.event, severity: alert.properties.severity });
    setSelectedId(alert.id);
  };
  const more = applicable.length - 1;

  return <>
    <section role="alert" className={homeStyles.banner} style={{ '--hd-row-alert': color } as CSSProperties}>
      <button className={`${homeStyles.bannerMain} ${homeStyles.press}`} type="button" onClick={() => open(top)} aria-label={`${top.properties.event}. ${timing ?? ''} Open the alert.`}>
        <strong><TriangleAlert aria-hidden="true" />{top.properties.event}</strong>
        {timing && <span>{timing}</span>}
      </button>
      {more > 0 && <>
        <button className={`${homeStyles.bannerMore} ${homeStyles.press}`} type="button" aria-expanded={showMore} aria-controls={listId} onClick={() => setShowMore(value => !value)}>
          {more} more alert{more === 1 ? '' : 's'}<ChevronDown className={homeStyles.chev} aria-hidden="true" />
        </button>
        <div id={listId} className={homeStyles.region} data-open={showMore} inert={!showMore}>
          <ul className={homeStyles.bannerList}>
            {applicable.slice(1).map(alert => <li key={alert.id}><button type="button" className={homeStyles.press} onClick={() => open(alert)}>{alert.properties.event}</button></li>)}
          </ul>
        </div>
      </>}
    </section>
    <AlertDetailsModal isOpen={!!selected} feature={selected} onClose={() => setSelectedId(null)} timeZone={timeZone} />
  </>;
}
