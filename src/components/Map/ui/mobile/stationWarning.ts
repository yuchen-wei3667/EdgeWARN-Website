import { compareAlertPriority, getFeatureAlertCacheKey, isCriticalAlertEvent, type LocationAlert } from '@edgewarn/web-utils/alerts';

/** How long the name-only alert for a new critical warning stays before it leaves on its own. */
export const WARNING_FLASH_MS = 8000;

interface WarningTrack {
    alerts: readonly LocationAlert[];
    stationOpen: boolean;
    /** Alerts already covering the location since the station opened; null while no station is open. */
    seen: ReadonlySet<string> | null;
    /** The new critical warning to announce, or null. */
    flash: LocationAlert | null;
}

export const initialWarningTrack = (alerts: readonly LocationAlert[], stationOpen: boolean): WarningTrack => ({
    alerts,
    stationOpen,
    seen: stationOpen ? new Set(alerts.map(alert => getFeatureAlertCacheKey(alert.feature))) : null,
    flash: null,
});

/** The most severe of `alerts` (event rank, then severity), or null. */
export function mostSevere(alerts: readonly LocationAlert[]): LocationAlert | null {
    return alerts.reduce<LocationAlert | null>((worst, alert) => (!worst || compareAlertPriority(alert.feature, worst.feature) < 0 ? alert : worst), null);
}

/**
 * Next state after the alerts at the user's location or the station change. A warning already in force
 * when the station opens is only a badge. One that is issued, or first covers the location, after the
 * station opened raises the alert, and only when it is critical (Tornado, Severe Thunderstorm, Flash
 * Flood Warning, the list the alert sounds use).
 */
export function advanceWarning(previous: WarningTrack, alerts: readonly LocationAlert[], stationOpen: boolean): WarningTrack {
    if (!stationOpen) return { alerts, stationOpen, seen: null, flash: null };
    if (!previous.stationOpen || previous.seen === null) return initialWarningTrack(alerts, true);
    const seen = new Set(previous.seen);
    const fresh: LocationAlert[] = [];
    for (const alert of alerts) {
        const key = getFeatureAlertCacheKey(alert.feature);
        if (seen.has(key)) continue;
        seen.add(key);
        if (isCriticalAlertEvent(alert.feature.properties.event)) fresh.push(alert);
    }
    return { alerts, stationOpen, seen, flash: mostSevere(fresh) ?? previous.flash };
}
