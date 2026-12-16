import type { NWSAlertFeature } from '@/types';
import { alertPriorityRank } from '@edgewarn/web-utils/alerts';
import { normalizeOfficialAlertId } from '@edgewarn/web-utils/alerts';
import { isDashboardSignificantAlert, isDashboardTopBannerAlert } from '@edgewarn/web-utils/alerts';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import { hazardParts, heroTitleForAlert } from '@edgewarn/web-utils/alerts';
import { readableInk } from './eventInk';

export interface HomeWarning {
  alert: NWSAlertFeature;
  event: string;
  isStatement: boolean;
  /** Official event fill and the black or white ink that reads on it. */
  color: string;
  ink: string;
  /** "until 4:30 PM", or "in effect" when the expiry is unknown. */
  until: string;
  lead: string;
  hazards: string[];
  alertId: string | null;
}

function untilLabel(value: string | null | undefined, timeZone?: string) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? `until ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone })}`
    : 'in effect';
}

/** The one alert the home page leads with: top-banner alerts first, then other significant ones, by priority. */
export function pickHomeWarning(alerts: NWSAlertFeature[], timeZone?: string): HomeWarning | null {
  const banner = alerts.filter(isDashboardTopBannerAlert);
  const candidates = banner.length ? banner : alerts.filter(isDashboardSignificantAlert);
  if (!candidates.length) return null;

  const alert = [...candidates].sort((a, b) => alertPriorityRank(a) - alertPriorityRank(b))[0];
  const event = alert.properties.event;
  const isStatement = /^special weather statement$/i.test(event.trim());
  const color = getEventColors(event, alert.properties.severity).border;
  return {
    alert,
    event,
    isStatement,
    color,
    ink: readableInk(color),
    until: untilLabel(alert.properties.expires, timeZone),
    lead: isStatement ? (alert.properties.headline || heroTitleForAlert(alert)) : heroTitleForAlert(alert),
    hazards: isStatement ? [] : hazardParts(alert),
    alertId: normalizeOfficialAlertId(alert.id || alert.properties.id),
  };
}
