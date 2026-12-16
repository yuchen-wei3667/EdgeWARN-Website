import type { NWSAlertFeature } from '@/types';
import { mapAlertSeverity, type MapAlertSeverity } from './alertSeverities';

/** What Settings › Alerts hides on the map: the severity levels turned off. */
export interface MapAlertSettings {
    severities: readonly MapAlertSeverity[];
}

export function shouldRenderFeature(feature: NWSAlertFeature, filterSeverity: string, filterEventType: string, settings?: MapAlertSettings): boolean {
    const props = feature.properties;

    if (filterSeverity !== 'All' && (props.severity || 'Unknown') !== filterSeverity) {
        return false;
    }

    if (filterEventType !== 'All' && props.event !== filterEventType) {
        return false;
    }

    if (settings && !settings.severities.includes(mapAlertSeverity(props.severity))) return false;

    return true;
}
