import type { RailBadge } from '../Map/ui/railBadges';

/** The windows the `/models` rail opens: a subset of the map's floating window ids, plus the export studio overlay and the docked Settings panel. */
export type ViewerWindowId = 'models' | 'locations' | 'connection' | 'help' | 'point' | 'export' | 'settings';

interface ViewerRailEntry {
    item: ViewerWindowId;
    label: string;
}

/** What the rail needs to know to badge itself. */
export interface ViewerRailState {
    /** The selected run is still being published. */
    runPublishing: boolean;
    /** The listing could not reach the data host. */
    hostUnreachable: boolean;
    /** The frame on screen was computed from fewer members than the model has. */
    membersPartial: boolean;
    /** How many locations are saved. */
    locationCount?: number;
}

/** Counts above this read as "99+" on the rail, as on the map. The list is capped lower, so this is a guard. */
const COUNT_MAX = 99;

const KEYS: Partial<Record<ViewerWindowId, string>> = { models: 'M', locations: 'L', export: 'E', help: '?' };

/** Buttons above the spacer, in order; Shortcuts and Settings sit below it, Settings last as on the map. */
export function viewerRailEntries(): { top: ViewerRailEntry[]; bottom: ViewerRailEntry[] } {
    return {
        top: [
            { item: 'models', label: 'Models' },
            { item: 'locations', label: 'Locations' },
            { item: 'point', label: 'Meteogram' },
            { item: 'export', label: 'Export' },
            { item: 'connection', label: 'Data host' },
        ],
        bottom: [{ item: 'help', label: 'Shortcuts' }, { item: 'settings', label: 'Settings' }],
    };
}

/** A warning dot on Models while the run publishes, on Ensemble while members are missing, and "!" when the host cannot be reached. */
export function viewerRailBadge(item: ViewerWindowId, state: ViewerRailState): RailBadge {
    if (item === 'models' && (state.runPublishing || state.membersPartial)) return { kind: 'status', tone: 'warn' };
    if (item === 'connection') return state.hostUnreachable ? { kind: 'status', tone: 'bad' } : { kind: 'status', tone: 'ok' };
    const count = state.locationCount ?? 0;
    if (item === 'locations' && count > 0) return { kind: 'count', display: count > COUNT_MAX ? `${COUNT_MAX}+` : String(count), color: 'var(--mv-accent)', ink: 'dark' };
    return null;
}

const DETAIL: Record<ViewerWindowId, (state: ViewerRailState) => string | null> = {
    models: (state) => (state.membersPartial ? 'some members are not published yet' : state.runPublishing ? 'newest run still publishing' : null),
    locations: (state) => (state.locationCount ? `${state.locationCount} saved` : 'none saved'),
    connection: (state) => (state.hostUnreachable ? 'cannot reach the data host' : 'reachable'),
    help: () => null,
    point: () => null,
    export: () => null,
    settings: () => null,
};

export function viewerRailDetail(item: ViewerWindowId, state: ViewerRailState): string | null {
    return DETAIL[item](state);
}

export function viewerRailKey(item: ViewerWindowId): string | undefined {
    return KEYS[item];
}

/** The accessible name: the label, then the state a sighted person reads off the badge. */
export function viewerRailName(item: ViewerWindowId, label: string, state: ViewerRailState): string {
    const detail = viewerRailDetail(item, state);
    const key = viewerRailKey(item);
    return [label, detail, key ? `shortcut ${key}` : null].filter(Boolean).join(', ');
}
