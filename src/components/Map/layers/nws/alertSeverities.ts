/**
 * The NWS severity levels the Settings window lets people hide on the map. An alert whose severity is
 * missing or not one of the four ranked levels counts as Unknown, so it can still be shown or hidden.
 */
export const MAP_ALERT_SEVERITIES = ['Extreme', 'Severe', 'Moderate', 'Minor', 'Unknown'] as const;
export type MapAlertSeverity = typeof MAP_ALERT_SEVERITIES[number];

/** The chip an alert's `severity` property falls under. */
export function mapAlertSeverity(severity: string | undefined): MapAlertSeverity {
    return MAP_ALERT_SEVERITIES.find((level) => level === severity) ?? 'Unknown';
}
