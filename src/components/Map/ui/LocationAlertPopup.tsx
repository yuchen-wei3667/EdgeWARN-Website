'use client';

import { CACHE_RETENTION_MS, ExpiringMap, ExpiringSet } from '@/utils/helpers/expiringMap';

import { useEffect, useState, useCallback, useRef, type CSSProperties } from 'react';
import { NWSAlertFeature } from '@/types';
import { playAlertSound, initAudioContext, type AlertTone } from '@/utils/helpers/audio';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { getFeatureAlertCacheKey } from '@edgewarn/web-utils/alerts';
import { formatNwsAlertText, getDismissedAlerts as getDismissedAlertsFromPackage, saveDismissedAlert as saveDismissedAlertToPackage, type DismissalStorage } from '@edgewarn/web-utils/alerts';
import { useSPCWatchDetails } from '@/hooks/useSPCWatchDetails';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { SPCWatchSummary } from './SPCWatchSummary';
import { openDiscussionModal } from '../utils/discussionModal';
import { MAP_COMPACT_QUERY } from '../breakpoints';
import { PopupIcon } from '../popups/PopupFrame';
import { alertAdvice, alertColor, alertIcon, alertMotion, timeLeftParts } from '../utils/alertFacts';

interface LocationAlertPopupProps {
    alerts: { feature: NWSAlertFeature; isCritical: boolean }[];
    onDismiss: (alertId: string) => void;
    /** Settings › Alerts › Alert sounds; the popup's sound button writes it. */
    audioEnabled?: boolean;
    onAudioChange: (enabled: boolean) => void;
    tone: AlertTone;
    /** Percent. */
    volume: number;
    isLocationManual?: boolean;
    manualLocationName?: string;
    apiRef?: React.MutableRefObject<EdgeWARNAPI | null>;
}

// localStorage wrapped so storage failures never throw into the UI.
const dismissalStorage: DismissalStorage = {
  getItem: (key) => {
    try { return typeof window === 'undefined' ? null : localStorage.getItem(key); } catch { return null; }
  },
  setItem: (key, value) => {
    try { if (typeof window !== 'undefined') localStorage.setItem(key, value); } catch { /* Storage may be unavailable. */ }
  },
};

type DismissedAlert = { id: string; expires: string; dismissedAt: number };

export function getDismissedAlerts(): DismissedAlert[] {
  return getDismissedAlertsFromPackage(dismissalStorage, CACHE_RETENTION_MS);
}

/** Forgets every dismissal (Settings › Alerts › Dismissed alerts › Restore). A zero retention makes the package keep none. */
export function clearDismissedAlerts(): void {
  getDismissedAlertsFromPackage(dismissalStorage, 0);
}

function saveDismissedAlert(id: string, expires: string) {
  saveDismissedAlertToPackage(id, expires, dismissalStorage, CACHE_RETENTION_MS);
}

export function LocationAlertPopup({ alerts, onDismiss, audioEnabled = true, onAudioChange, tone, volume, isLocationManual = false, manualLocationName, apiRef }: LocationAlertPopupProps) {
    const isPhone = useMediaQuery(MAP_COMPACT_QUERY);
    const [currentTime, setCurrentTime] = useState(() => Date.now());
    const [hydratedAlerts, setHydratedAlerts] = useState(() => new ExpiringMap<string, NWSAlertFeature>());
    const playedAlertsRef = useRef(new ExpiringSet<string>());

    useEffect(() => {
        const intervalId = window.setInterval(() => {
            setCurrentTime(Date.now());
        }, 30000);

        return () => {
            window.clearInterval(intervalId);
        };
    }, []);

    // Hydrate alerts on mount - only hydrates if description is missing
    // Note: Parent already filters out dismissed alerts before passing 'alerts'
    useEffect(() => {
        if (!(alerts.length > 0 && apiRef?.current)) return;

        let cancelled = false;

        const hydrateAlerts = async () => {
            const newHydrated = new Map<string, NWSAlertFeature>();

            // Hydrate concurrently: each downloadAlert is an independent request,
            // so a serial loop made the popup wait through them one at a time.
            const toHydrate = alerts.filter(alert => {
                const props = alert.feature.properties;
                return !(props.description && props.description.length > 10);
            });

            await Promise.allSettled(
                toHydrate.map(async (alert) => {
                    const props = alert.feature.properties;
                    if (!apiRef?.current) return;
                    try {
                        const fullAlert = await apiRef.current.downloadNWSAlert(props.id);
                        if (fullAlert) {
                            newHydrated.set(props.id, fullAlert);
                        }
                    } catch (error) {
                        console.warn('[LocationAlertPopup] Failed to hydrate alert:', props.id, error);
                    }
                })
            );

            if (!cancelled && newHydrated.size > 0) {
                setHydratedAlerts(previous => {
                    const next = previous.copy();
                    newHydrated.forEach((feature, id) => next.set(id, feature));
                    return next;
                });
            }
        };

        hydrateAlerts();

        return () => {
            cancelled = true;
        };
    }, [alerts, apiRef]);

    // Re-read on clock updates too, so expired hydration is no longer displayed.
    const visibleAlerts = alerts.map(a => {
        const alertId = getFeatureAlertCacheKey(a.feature);
        const hydrated = hydratedAlerts.get(a.feature.properties.id);
        if (hydrated) {
            return {
                alertId,
                isCritical: a.isCritical,
                feature: hydrated,
            };
        }
        return {
            alertId,
            isCritical: a.isCritical,
            feature: a.feature,
        };
    });

    // Play alert sounds for new critical alerts
    useEffect(() => {
        if (!audioEnabled || visibleAlerts.length === 0) return;

        // Initialize audio context on first alert
        initAudioContext();

        // Play sound for the most critical unplayed alert
        for (const alert of visibleAlerts) {
            const alertId = alert.alertId;
            if (!playedAlertsRef.current.has(alertId)) {
                playedAlertsRef.current.add(alertId);
                playAlertSound(alert.feature.properties.event, { tone, volume });

                // Only play one sound per batch to avoid cacophony
                // Critical alerts take priority
                if (alert.isCritical) break;
            }
        }
    }, [visibleAlerts, audioEnabled, tone, volume]);

    const handleDismiss = useCallback((alertId: string, expires: string) => {
        if (!alertId) return;
        saveDismissedAlert(alertId, expires);
        onDismiss(alertId);
    }, [onDismiss]);

    // Dismissing drops the alert from the list, so the first one left is always the next to show.
    const currentAlert = visibleAlerts[0] ?? null;
    const feature = currentAlert?.feature;
    const { watchNumber, watchType, details, status, sourceUrls } = useSPCWatchDetails(feature);

    const handleEnableAudio = () => {
        initAudioContext();
        onAudioChange(true);
        // Replay sound for current alert
        if (feature) {
            playAlertSound(feature.properties.event, { tone, volume });
        }
    };

    if (!currentAlert || !feature) return null;

    const props = feature.properties;
    const color = alertColor(feature);
    const left = timeLeftParts(props.expires, currentTime);
    const motion = alertMotion(props.description);
    const advice = alertAdvice(feature);
    const place = isLocationManual && manualLocationName ? `At your location, ${manualLocationName}` : 'At your location';
    const count = visibleAlerts.length > 1 ? `1 of ${visibleAlerts.length} here` : null;

    const openFullAlert = () => {
        openDiscussionModal({
            title: props.headline || props.event,
            sourceLabel: 'NWS',
            accentColor: color,
            loadContent: async () => {
                const fullAlert = apiRef?.current
                    ? await apiRef.current.downloadNWSAlert(props.id)
                    : null;
                return formatNwsAlertText(fullAlert ?? feature);
            },
        });
    };

    return (
        <div className="ew-pop-modal" data-touch={isPhone ? '' : undefined}>
            <div key={currentAlert.alertId} className="ew-pop" data-size="alert" data-edge="" style={{ '--pp-edge': color, '--pp-wash': color, '--pp-kicker': color } as CSSProperties}>
                <div className="ew-pop__head" data-wash="">
                    <div className="ew-pop__icon" style={{ '--pp-tone': color } as CSSProperties}><PopupIcon name={alertIcon(props.event)} /></div>
                    <div className="ew-pop__tx">
                        <p className="ew-pop__kicker">{place}</p>
                        <h2 className="ew-pop__title">{watchNumber ? `${props.event} ${watchNumber}` : props.event}</h2>
                    </div>
                    {/* The same switch as Settings › Alerts › Alert sounds, so muting here is remembered. */}
                    <button
                        type="button"
                        className="ew-pop__x"
                        aria-pressed={audioEnabled}
                        aria-label={audioEnabled ? 'Alert sound on' : 'Alert sound off'}
                        onClick={() => (audioEnabled ? onAudioChange(false) : handleEnableAudio())}
                    >
                        <PopupIcon name={audioEnabled ? 'volume' : 'mute'} />
                    </button>
                </div>

                <div className="ew-pop__scroll">
                    <div className="ew-pop__read">
                        <div>
                            <p className="ew-pop__label">Expires in</p>
                            <p className="ew-pop__value">
                                {left ? left.map(([value, unit]) => <span key={unit}>{value}<span className="ew-pop__unit">{unit}</span> </span>) : 'Expired'}
                            </p>
                        </div>
                        {motion && (
                            <div>
                                <p className="ew-pop__label">Moving</p>
                                <p className="ew-pop__value" data-small="">{motion}</p>
                            </div>
                        )}
                    </div>
                    {watchNumber && (
                        <div className="ew-pop__text">
                            <SPCWatchSummary watchNumber={watchNumber} watchType={watchType} details={details} status={status} sourceUrls={sourceUrls} hideHeader />
                        </div>
                    )}
                    {advice && <p className="ew-pop__text" data-clamp={isPhone ? undefined : ''}>{advice}</p>}
                </div>

                <div className="ew-pop__foot" data-split={isPhone && !watchNumber ? '' : undefined}>
                    {/* TOR and SVR watches come from the SPC summary above. */}
                    {!watchNumber && <button type="button" className="ew-pop__btn" data-primary="" onClick={openFullAlert}>Read full alert</button>}
                    <button type="button" className="ew-pop__btn" onClick={() => handleDismiss(currentAlert.alertId, props.expires)}>Dismiss</button>
                    {!isPhone && count && <span className="ew-pop__end">{count}</span>}
                </div>
                {isPhone && count && <p className="ew-pop__source" data-bare="">{count}</p>}
            </div>
        </div>
    );
}
