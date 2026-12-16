'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { MapIcon, Wifi, Settings, AlertTriangle, CloudSun, Columns2, type LucideIcon } from 'lucide-react';
import type { ConnectionStatus } from '@/types';
import type { FloatingWindowId } from './floating/floatingGeometry';
import { railAccessibleName, railBadgeFor, railDetail, type RailBadge } from './railBadges';
import { SHORTCUTS as KEYBINDINGS, type ShortcutId } from '../keyboard/shortcutRegistry';
import { keyName } from '../keyboard/shortcutOverlayModel';

/** What a rail button opens: a floating window, the split view, or the docked Settings panel. */
export type RailItem = FloatingWindowId | 'split' | 'settings';

/** One rail button: what it opens, its name and its icon. */
export interface RailButtonDef<Id extends string = RailItem> {
    item: Id;
    label: string;
    icon: LucideIcon;
}

/** What a rail button shows besides its icon: the key, the badge, the accessible name and the flyout's second line. */
export interface RailLook {
    key?: string;
    badge: RailBadge;
    name: string;
    detail: string | null;
}

interface SideRailProps<Id extends string> {
    isOpen: (item: Id) => boolean;
    onToggle: (item: Id) => void;
    /** The buttons above the spacer. The map's list when left out. */
    items?: RailButtonDef<Id>[];
    /** The buttons below the spacer. The map's Settings button when left out. */
    bottomItems?: RailButtonDef<Id>[];
    /** Key, badge and labels per button, for a page whose rail is not the map's. The map's status badges when left out. */
    look?: (item: Id, label: string) => RailLook;
    connectionStatus?: ConnectionStatus;
    /** Count and worst alert of the filtered list the Active alerts window renders. Primitives, so the badge only changes when they do. */
    alertCount?: number;
    alertWorstEvent?: string | null;
    alertWorstSeverity?: string | null;
}

/** The flyout label for the button under the pointer or focus, placed beside that button. */
interface FlyoutState<Id extends string> {
    item: Id;
    label: string;
    top: number;
    left: number;
    height: number;
}

const BUTTONS: Array<RailButtonDef> = [
    { item: 'layers', label: 'Map layers', icon: MapIcon },
    { item: 'models', label: 'Models', icon: CloudSun },
    { item: 'alerts', label: 'Active alerts', icon: AlertTriangle },
    { item: 'split', label: 'Split view', icon: Columns2 },
    { item: 'connection', label: 'Connection', icon: Wifi },
];

const BOTTOM_BUTTONS: Array<RailButtonDef> = [{ item: 'settings', label: 'Settings', icon: Settings }];

const RAIL_SHORTCUT: Partial<Record<RailItem, ShortcutId>> = {
    layers: 'window.layers',
    models: 'window.models',
    alerts: 'window.alerts',
    split: 'map.split',
};

/** The key a rail button shows, read from the registry so the rail and the shortcut sheet agree. */
const railKey = (item: RailItem): string | undefined => {
    const id = RAIL_SHORTCUT[item];
    const key = KEYBINDINGS.find(def => def.id === id)?.keys[0];
    return key ? keyName(key) : undefined;
};
/** Remembers (per browser) that the Models window has been opened, to drop the "new" dot. */
const MODELS_SEEN_KEY = 'ew-models-window-seen';
const MODELS_SEEN_EVENT = 'ew-models-window-seen';

const readModelsSeen = (): boolean => {
    try { return window.localStorage.getItem(MODELS_SEEN_KEY) === '1'; } catch { return true; }
};
/** Settings › Tour and tips › Reset tips: the "new" dot on Models comes back. */
export function resetModelsSeen(): void {
    try { window.localStorage.removeItem(MODELS_SEEN_KEY); } catch { /* storage unavailable */ }
    window.dispatchEvent(new Event(MODELS_SEEN_EVENT));
}
const subscribeModelsSeen = (onChange: () => void) => {
    window.addEventListener(MODELS_SEEN_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
        window.removeEventListener(MODELS_SEEN_EVENT, onChange);
        window.removeEventListener('storage', onChange);
    };
};

export function SideRail<Id extends string = RailItem>({
    isOpen, onToggle, items, bottomItems, look, connectionStatus = 'idle', alertCount = 0, alertWorstEvent = null, alertWorstSeverity = null,
}: SideRailProps<Id>) {
    const [flyout, setFlyout] = useState<FlyoutState<Id> | null>(null);
    // The map's rail marks Models as seen once opened; another page's rail leaves that alone.
    const modelsOpen = !look && isOpen('models' as Id);
    // The server render shows no dot; the browser reads whether Models was opened before.
    const modelsSeen = useSyncExternalStore(subscribeModelsSeen, readModelsSeen, () => true);
    useEffect(() => {
        if (!modelsOpen || readModelsSeen()) return;
        try { window.localStorage.setItem(MODELS_SEEN_KEY, '1'); } catch { /* storage unavailable */ }
        window.dispatchEvent(new Event(MODELS_SEEN_EVENT));
    }, [modelsOpen]);

    // Only the alert numbers and connection state feed the badges, so the status object is rebuilt when those change.
    const status = useMemo(() => ({
        connectionStatus,
        alerts: { count: alertCount, worstEvent: alertWorstEvent, worstSeverity: alertWorstSeverity },
        modelsSeen,
    }), [connectionStatus, alertCount, alertWorstEvent, alertWorstSeverity, modelsSeen]);

    const showFlyout = (item: Id, label: string, element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        setFlyout({ item, label, top: rect.top, left: rect.right, height: rect.height });
    };

    const lookOf = (item: Id, label: string): RailLook => look ? look(item, label) : {
        key: railKey(item as RailItem),
        badge: railBadgeFor(item as RailItem, status),
        name: railAccessibleName(item as RailItem, label, status),
        detail: railDetail(item as RailItem, status),
    };

    const renderButton = ({ item, label, icon: Icon }: RailButtonDef<Id>) => {
        const { key: shortcut, badge, name } = lookOf(item, label);
        const isNew = badge?.kind === 'new';
        return (
            <button
                key={item}
                type="button"
                onClick={() => { setFlyout(null); onToggle(item); }}
                onPointerEnter={(event) => { if (event.pointerType === 'mouse') showFlyout(item, label, event.currentTarget); }}
                onPointerLeave={() => setFlyout(null)}
                onFocus={(event) => showFlyout(item, label, event.currentTarget)}
                onBlur={() => setFlyout(null)}
                className={`ew-map-side-rail__button ${isOpen(item) ? 'ew-map-side-rail__button--active' : ''} ${isNew ? 'ew-map-side-rail__button--new' : ''}`}
                aria-label={name}
                aria-keyshortcuts={shortcut}
                aria-pressed={isOpen(item)}
                data-tour={`rail-${item}`}
            >
                <Icon size={22} aria-hidden="true" />
                {badge?.kind === 'status' && (
                    <span className={`ew-map-side-rail__status ew-map-side-rail__status--${badge.tone}`} aria-hidden="true">
                        {badge.tone === 'bad' ? '!' : null}
                    </span>
                )}
                {badge?.kind === 'count' && (
                    <span
                        className={`ew-map-side-rail__count ew-map-side-rail__count--${badge.ink}`}
                        style={{ backgroundColor: badge.color }}
                        aria-hidden="true"
                    >
                        {badge.display}
                    </span>
                )}
            </button>
        );
    };

    const flyoutLook = flyout ? lookOf(flyout.item, flyout.label) : null;
    const flyoutDetail = flyoutLook?.detail ?? null;

    return (
        <div className="ew-map-side-rail">
            {/* Logo Container */}
            <div className="ew-map-side-rail__logo-wrap">
                <Link href="/" className="ew-map-side-rail__logo-link">
                    <Image src="/assets/EdgeWARN-2026.png" alt="EdgeWARN" width={32} height={32} className="ew-map-side-rail__logo" />
                </Link>
            </div>

            {/* Rail Content */}
            <div className="ew-map-side-rail__content custom-scrollbar">
                {(items ?? (BUTTONS as unknown as RailButtonDef<Id>[])).map(renderButton)}

                <div className="ew-map-side-rail__spacer" />

                {(bottomItems ?? (BOTTOM_BUTTONS as unknown as RailButtonDef<Id>[])).map(renderButton)}
            </div>

            {flyout && (
                <div
                    className="ew-map-side-rail__flyout"
                    style={{ top: flyout.top, left: flyout.left, height: flyout.height }}
                    aria-hidden="true"
                >
                    <span className="ew-map-side-rail__flyout-box">
                        <span className="ew-map-side-rail__flyout-row">
                            <span>{flyout.label}</span>
                            {flyoutLook?.key && <kbd>{flyoutLook.key}</kbd>}
                        </span>
                        {flyoutDetail && <span className="ew-map-side-rail__flyout-detail">{flyoutDetail}</span>}
                    </span>
                </div>
            )}
        </div>
    );
}
