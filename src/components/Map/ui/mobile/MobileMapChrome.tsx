'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, ChevronDown, ChevronUp, Home, Menu, Wind, Wrench, X } from 'lucide-react';
import type { LocationAlert } from '@edgewarn/web-utils/alerts';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import type { NexradCardState } from '@/types';
import { ToolLayoutContext, type ToolChipClasses } from '@/components/UI/MapControls/MapToolbar';
import { getNexradProductLabel } from '../../layers/nexrad/nexradProducts';
import { receivedLabel } from '../receivedLabel';
import { VelocityControls } from '../station/VelocityControls';
import { WindProfileView, type WindProfileInput } from '../windProfile/WindProfileView';
import { MapStatusLine, type StatusMessage } from './MapStatusLine';
import { OptionLink, OptionSheet } from './MapSheet';
import { PlayButton, TimeBar, useClockState, type TimeBarProps } from './TimeBar';
import { DESKTOP_HINT_COPY, readDesktopNote, shouldShowDesktopHint, writeDesktopHintDismissed } from './desktopHint';
import { WARNING_FLASH_MS, advanceWarning, initialWarningTrack, mostSevere } from './stationWarning';
import styles from './mobileMap.module.css';

const HINT_MS = 2400;

const chipClasses: ToolChipClasses = {
    chips: styles.chips,
    chip: styles.chip,
    panel: styles.panel,
    field: styles.field,
    fieldInput: styles.fieldInput,
    error: styles.error,
};

interface MobileMapChromeProps {
    /** Error, loading or layer status. Wins over tool hints. */
    status: StatusMessage | null;
    /** Radar mode: the open station, shown as a chip in the status slot. */
    station: NexradCardState | null;
    /** The open station's wind profile, unfolded inside its sheet. */
    windProfile: WindProfileInput | null;
    /** Alerts covering the user's location; the station chip carries the most severe one. */
    locationAlerts: readonly LocationAlert[];
    /** Opens one warning: the map flies to it and its text opens. */
    onOpenAlert: (alert: LocationAlert) => void;
    /** `<MapToolbar layout="chips">` with the tools. */
    tools: ReactNode;
    onOpenMenu: () => void;
    bar: TimeBarProps;
    /** The panels sheet; it sits over the chrome. */
    sheet: ReactNode;
}

const warningColor = (alert: LocationAlert) => getEventColors(alert.feature.properties.event, alert.feature.properties.severity).border;

/**
 * Phone map overlay. Top: the menu and home buttons and the status slot (a status sentence, or in radar mode the
 * station chip). Bottom: tool panels, then the collapsed pill (play and time) with the toolbox, or the
 * one-row time bar with the collapse button and the toolbox above its ends.
 */
export function MobileMapChrome({ status, station, windProfile,locationAlerts, onOpenAlert, tools, onOpenMenu, bar, sheet }: MobileMapChromeProps) {
    const [panelSlot, setPanelSlot] = useState<HTMLDivElement | null>(null);
    const [hint, setHint] = useState<string | null>(null);
    const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Storage is read on mount (lazily, so nothing is set inside an effect). Null on the server.
    const [desktopNote, setDesktopNote] = useState(readDesktopNote);
    const [barOpen, setBarOpen] = useState(false);
    const [toolsOpen, setToolsOpen] = useState(false);
    const [stationSheet, setStationSheet] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const clock = useClockState(bar);

    const showDesktopNote = desktopNote !== null && shouldShowDesktopHint(desktopNote);

    const dismissDesktopNote = useCallback(() => {
        writeDesktopHintDismissed();
        setDesktopNote(note => note && { ...note, dismissed: true });
    }, []);

    const announceHint = useCallback((text: string) => {
        setHint(text);
        if (hintTimer.current) clearTimeout(hintTimer.current);
        hintTimer.current = setTimeout(() => setHint(null), HINT_MS);
    }, []);

    useEffect(() => () => {
        if (hintTimer.current) clearTimeout(hintTimer.current);
    }, []);

    const toolLayout = useMemo(() => ({
        layout: 'chips' as const,
        classes: chipClasses,
        panelSlot,
        announceHint,
    }), [panelSlot, announceHint]);

    // A warning in force when the station opens is a badge; a new critical one raises the name-only alert.
    const stationOpen = station !== null;
    const [warning, setWarning] = useState(() => initialWarningTrack(locationAlerts, stationOpen));
    if (warning.alerts !== locationAlerts || warning.stationOpen !== stationOpen) {
        setWarning(advanceWarning(warning, locationAlerts, stationOpen));
    }
    const flash = warning.flash;
    useEffect(() => {
        if (!flash) return;
        const timer = setTimeout(() => setWarning(track => ({ ...track, flash: null })), WARNING_FLASH_MS);
        return () => clearTimeout(timer);
    }, [flash]);
    const dismissFlash = () => setWarning(track => ({ ...track, flash: null }));
    const badge = stationOpen ? mostSevere(locationAlerts) : null;
    if (!stationOpen && stationSheet) setStationSheet(false);

    const message: StatusMessage | null = status ?? (hint ? { text: hint } : null);
    const product = station ? getNexradProductLabel(station.selection.product) : '';
    const tilt = station?.elevationOptions.find(option => option.value === station.selection.elevation)?.label ?? null;

    return (
        <div className={`${styles.chrome} ew-map-phone-chrome`}>
            <button type="button" className={`${styles.mapButton} ${styles.press}`} onClick={onOpenMenu} aria-label="Open map panels">
                <Menu aria-hidden="true" />
            </button>
            <Link href="/" className={`${styles.mapButton} ${styles.homeButton} ${styles.press}`} aria-label="EdgeWARN home">
                <Home aria-hidden="true" />
            </Link>

            <div className={styles.statusSlot}>
                {station && (
                    <div className={styles.station}>
                        <button
                            type="button"
                            className={`${styles.stationChip} ${styles.press}`}
                            onClick={() => setStationSheet(true)}
                            aria-haspopup="dialog"
                            aria-label={`Station ${station.site.id}, ${product}${tilt ? `, ${tilt}` : ''}.${badge ? ` ${badge.feature.properties.event} at your location.` : ''} Change product or tilt`}
                        >
                            {badge && <AlertTriangle className={styles.badge} style={{ '--mm-c': warningColor(badge) } as CSSProperties} aria-hidden="true" />}
                            <span className={styles.stationId}>{station.site.id}</span>
                            <span className={styles.stationText}>{product}{tilt ? ` ${tilt}` : ''}</span>
                            <ChevronDown aria-hidden="true" />
                        </button>
                        <button type="button" className={`${styles.stationClose} ${styles.press}`} onClick={station.onClose} aria-label={`Close station ${station.site.id}`}>
                            <X aria-hidden="true" />
                        </button>
                    </div>
                )}
                <MapStatusLine message={message} />
                {flash && (
                    <div className={styles.flash} role="alert" style={{ '--mm-c': warningColor(flash) } as CSSProperties}>
                        <button type="button" className={`${styles.flashOpen} ${styles.press}`} onClick={() => { dismissFlash(); onOpenAlert(flash); }}>
                            <AlertTriangle aria-hidden="true" />
                            {flash.feature.properties.event}
                            <span className="sr-only"> now covers your location</span>
                        </button>
                        <button type="button" className={`${styles.stationClose} ${styles.press}`} onClick={dismissFlash} aria-label="Dismiss warning">
                            <X aria-hidden="true" />
                        </button>
                    </div>
                )}
            </div>

            <div className={styles.bottom} data-open={barOpen}>
                {showDesktopNote && (
                    <div className={styles.hint} role="note">
                        <p className={styles.hintText}>{DESKTOP_HINT_COPY}</p>
                        <button type="button" className={styles.hintDismiss} onClick={dismissDesktopNote} aria-label="Dismiss desktop note">
                            <X aria-hidden="true" />
                        </button>
                    </div>
                )}
                <div ref={setPanelSlot} className={styles.slot} />

                <div className={styles.over}>
                    {barOpen ? (
                        <button type="button" className={`${styles.roundButton} ${styles.press}`} onClick={() => setBarOpen(false)} aria-label="Hide timeline">
                            <ChevronDown aria-hidden="true" />
                        </button>
                    ) : (
                        <div className={styles.pill}>
                            <PlayButton state={clock.state} progress={clock.progress} disabled={!clock.hasFrames || (!bar.connected && clock.state === 'play')} onClick={bar.onTogglePlay} />
                            <span className={styles.pillTime} aria-label={clock.valueText}>
                                {clock.clock.time}
                                {clock.clock.zone && <span className={styles.pillZone}>{clock.clock.zone}</span>}
                            </span>
                            <button type="button" className={`${styles.pillOpen} ${styles.press}`} onClick={() => setBarOpen(true)} aria-label="Show timeline">
                                <ChevronUp aria-hidden="true" />
                            </button>
                        </div>
                    )}
                    <div className={styles.tools} data-open={toolsOpen}>
                        <div inert={!toolsOpen}>
                            <ToolLayoutContext.Provider value={toolLayout}>
                                {tools}
                            </ToolLayoutContext.Provider>
                        </div>
                        <button
                            type="button"
                            className={`${styles.roundButton} ${styles.press}`}
                            aria-expanded={toolsOpen}
                            aria-label="Map tools"
                            onClick={() => setToolsOpen(open => !open)}
                        >
                            <Wrench aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <div className={styles.bar} inert={!barOpen}>
                    <TimeBar {...bar} />
                </div>
            </div>

            {sheet}

            {station && stationSheet && (
                <OptionSheet
                    title={`Station ${station.site.id}`}
                    onClose={() => setStationSheet(false)}
                    lead={<>
                        {badge && (
                            <OptionLink
                                icon={<AlertTriangle aria-hidden="true" />}
                                color={warningColor(badge)}
                                note="Covers your location"
                                onClick={() => { setStationSheet(false); onOpenAlert(badge); }}
                            >
                                {badge.feature.properties.event}
                            </OptionLink>
                        )}
                        {station.velocity && <VelocityControls layout="sheet" velocity={station.velocity} onProductChange={station.onProductChange} />}
                        {windProfile && (
                            <OptionLink icon={<Wind aria-hidden="true" />} note={profileOpen ? 'Hide' : 'Wind by height, shear and helicity'} onClick={() => setProfileOpen(open => !open)}>
                                Wind profile
                            </OptionLink>
                        )}
                        {windProfile && profileOpen && <WindProfileView key={windProfile.siteId} {...windProfile} />}
                    </>}
                    groups={[
                        {
                            label: 'Product',
                            options: station.productOptions.map(option => ({ value: option.value, label: option.label, checked: option.value === station.productGroup })),
                            onSelect: value => { if (value !== station.productGroup) station.onProductChange(value as typeof station.selection.product); },
                        },
                        {
                            label: 'Tilt',
                            options: station.elevationOptions.map(option => {
                                const state = receivedLabel(option.received);
                                return {
                                    value: option.value,
                                    label: option.label,
                                    checked: option.value === station.selection.elevation,
                                    disabled: option.disabled,
                                    state: state.text,
                                    loading: state.loading,
                                };
                            }),
                            onSelect: value => { station.onElevationChange(value); setStationSheet(false); },
                        },
                    ]}
                />
            )}
        </div>
    );
}
