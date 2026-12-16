import { SHORTCUTS, type ShortcutId } from './shortcutRegistry';

/** Column order in the shortcut overlay. */
export const OVERLAY_GROUPS = ['Windows', 'Tools', 'Timeline', 'Map', 'General'] as const;
type OverlayGroup = (typeof OVERLAY_GROUPS)[number];

interface OverlayRow {
    id: ShortcutId;
    label: string;
    /** Key caps to draw, in order. */
    keys: string[];
    /** Why the key does nothing right now, or null when it is available. */
    reason: string | null;
}

interface OverlayGroupModel {
    name: OverlayGroup;
    rows: OverlayRow[];
}

const KEY_NAMES: Record<string, string> = {
    ' ': 'Space',
    ArrowLeft: '←',
    ArrowRight: '→',
    PageUp: 'Page Up',
    PageDown: 'Page Down',
    Escape: 'Esc',
};

/** The name a key cap shows: letters in capitals, named keys spelled out. */
export function keyName(key: string): string {
    return KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** The key cap for a registry row (its first key, spelled), or null when the id has no row. */
export function shortcutKeyLabel(id: ShortcutId): string | null {
    const row = SHORTCUTS.find(def => def.id === id);
    return row ? keyName(row.keys[0]) : null;
}

const ARIA_KEY_NAMES: Record<string, string> = {
    ' ': 'Space',
    Escape: 'Escape',
};

/**
 * A key in the spelling `aria-keyshortcuts` expects: KeyboardEvent.key values, never display glyphs.
 * Single characters stay printable (`S`, `?`, `/`); named keys keep their DOM name (`ArrowLeft`).
 */
export function ariaKeyName(key: string): string {
    return ARIA_KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** Every key of a registry row, in ARIA spelling, for `aria-keyshortcuts`. */
export function ariaKeyshortcuts(id: ShortcutId): string[] {
    return SHORTCUTS.find(def => def.id === id)?.keys.map(ariaKeyName) ?? [];
}

/** What the map can say about a row right now, besides the browser's own capabilities. */
interface ShortcutAvailability {
    /** Playback cannot start right now (offline and not already running). Pausing still works. */
    offline?: boolean;
    /** Split view needs a desktop map; the key and the rail button are off on phones. */
    splitAvailable?: boolean;
    /** The open NEXRAD station's loaded volume count, or null when no station is open. */
    stationVolumes?: number | null;
}

/** The map's own state, reduced to what the shortcut sheet needs to explain unavailable rows. */
export function mapShortcutAvailability(input: {
    isPhone: boolean;
    connected: boolean;
    playing: boolean;
    buffering: boolean;
    stationVolumes: number | null;
}): ShortcutAvailability {
    return {
        offline: !input.connected && !input.playing && !input.buffering,
        splitAvailable: !input.isPhone,
        stationVolumes: input.stationVolumes,
    };
}

/** Reasons a row does nothing right now. The volume tools need Web Workers and DecompressionStream. */
export function unavailableReasons(
    volumeSupported: boolean,
    state: ShortcutAvailability = {},
): Partial<Record<ShortcutId, string>> {
    const reasons: Partial<Record<ShortcutId, string>> = {};
    if (!volumeSupported) {
        reasons['tool.profile'] = 'Not supported in this browser';
        reasons['tool.box'] = 'Not supported in this browser';
    }
    if (state.offline) reasons['timeline.play'] = 'Cannot start while offline';
    if (state.splitAvailable === false) reasons['map.split'] = 'Only on desktop';
    // In radar mode the tools read the station's sweeps; with none loaded the tool buttons are disabled too.
    if (volumeSupported && state.stationVolumes === 0) {
        reasons['tool.profile'] = 'Waiting for station data';
        reasons['tool.box'] = 'Waiting for station data';
    }
    return reasons;
}

/**
 * Every registry row, grouped for the overlay. `reasons` says why a row is unavailable right now;
 * those rows still list, with the reason beside them. On a phone, a desktop-only row says so.
 */
export function overlayGroups(reasons: Partial<Record<ShortcutId, string>> = {}, phone = false): OverlayGroupModel[] {
    return OVERLAY_GROUPS.map(name => ({
        name,
        rows: SHORTCUTS
            .filter(row => row.group === name)
            .map(row => ({
                id: row.id,
                label: row.label,
                keys: row.keys.map(keyName),
                reason: reasons[row.id] ?? (phone && row.desktopOnly ? 'Desktop only' : null),
            })),
    })).filter(group => group.rows.length > 0);
}
