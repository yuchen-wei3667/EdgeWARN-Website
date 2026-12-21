import type { ConnectionStatus, NWSAlertFeature } from '@/types';
import { compareAlertPriority } from '@edgewarn/web-utils/alerts';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import type { RailItem } from './SideRail';

/** Counts above this read as "99+" on the rail. */
export const RAIL_COUNT_MAX = 99;

/** Relative luminance where black and white text give the same contrast. */
const INK_SPLIT_LUMINANCE = 0.179;

type ConnectionTone = 'ok' | 'warn' | 'bad';

/** What the rail shows beside a button. `null` means nothing is shown. */
export type RailBadge =
    | { kind: 'status'; tone: ConnectionTone }
    | { kind: 'count'; display: string; color: string; ink: 'light' | 'dark' }
    | { kind: 'new' }
    | null;

/** The alert numbers the rail needs, taken from the filtered list the Active alerts window renders. */
interface RailAlertSummary {
    count: number;
    /** Event and severity of the first row the window shows (highest priority). */
    worstEvent: string | null;
    worstSeverity: string | null;
}

interface RailStatusInput {
    connectionStatus: ConnectionStatus;
    alerts: RailAlertSummary;
    modelsSeen: boolean;
}

const CONNECTION_TONE: Record<ConnectionStatus, ConnectionTone | null> = {
    idle: null,
    connecting: 'warn',
    online: 'ok',
    degraded: 'warn',
    offline: 'bad',
    standalone: 'warn',
};

const CONNECTION_TEXT: Record<ConnectionStatus, string> = {
    idle: 'idle',
    connecting: 'connecting',
    online: 'online',
    degraded: 'degraded',
    offline: 'offline',
    standalone: 'MRMS only, no EdgeWARN-Core',
};

/** Highest-priority alert wins, using the same ordering as the Active alerts window. */
export function summarizeRailAlerts(alerts: readonly NWSAlertFeature[]): RailAlertSummary {
    let worst: NWSAlertFeature | null = null;
    for (const alert of alerts) {
        if (!worst || compareAlertPriority(alert, worst) < 0) worst = alert;
    }
    if (!worst) return { count: 0, worstEvent: null, worstSeverity: null };
    return {
        count: alerts.length,
        worstEvent: worst.properties.event || null,
        worstSeverity: worst.properties.severity || 'Unknown',
    };
}

/** Relative luminance of a `#rrggbb` colour (WCAG formula). */
export function relativeLuminance(hex: string): number {
    const channel = (index: number) => {
        const value = parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** Text on a count pill: dark ink on light fills, light ink on dark fills. */
const inkFor = (hex: string): 'light' | 'dark' => (relativeLuminance(hex) > INK_SPLIT_LUMINANCE ? 'dark' : 'light');

export function alertDetail(alerts: RailAlertSummary): string {
    if (alerts.count === 0) return 'none active';
    return `${alerts.count} active, worst ${alerts.worstEvent ?? alerts.worstSeverity ?? 'Unknown'}`;
}

/** Badge for one rail button. Connection and alerts carry state; Models shows "new" until opened once. */
export function railBadgeFor(item: RailItem, state: RailStatusInput): RailBadge {
    if (item === 'connection') {
        const tone = CONNECTION_TONE[state.connectionStatus];
        return tone ? { kind: 'status', tone } : null;
    }
    if (item === 'alerts') {
        const { count, worstEvent, worstSeverity } = state.alerts;
        if (count === 0) return null;
        const color = getEventColors(worstEvent ?? '', worstSeverity ?? 'Unknown').border;
        return {
            kind: 'count',
            display: count > RAIL_COUNT_MAX ? `${RAIL_COUNT_MAX}+` : String(count),
            color,
            ink: inkFor(color),
        };
    }
    if (item === 'models' && !state.modelsSeen) return { kind: 'new' };
    return null;
}

/** Accessible name for a rail button, including the status or count. */
export function railAccessibleName(item: RailItem, label: string, state: RailStatusInput): string {
    if (item === 'connection') return `${label}, ${CONNECTION_TEXT[state.connectionStatus]}`;
    if (item === 'alerts') return `${label}, ${alertDetail(state.alerts)}`;
    if (item === 'models' && !state.modelsSeen) return `${label}, new`;
    return label;
}

/** Second line of the flyout label. Null when the name says everything. */
export function railDetail(item: RailItem, state: RailStatusInput): string | null {
    if (item === 'connection') return CONNECTION_TEXT[state.connectionStatus];
    if (item === 'alerts') return alertDetail(state.alerts);
    return null;
}
