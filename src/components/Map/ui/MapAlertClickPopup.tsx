'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { NWSAlertFeature } from '@/types';
import type { LocationAlert } from '@edgewarn/web-utils/alerts';
import { formatNwsAlertText, getFeatureAlertCacheKey, normalizeOfficialAlertId } from '@edgewarn/web-utils/alerts';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { useSPCWatchDetails } from '@/hooks/useSPCWatchDetails';
import { SPCWatchSummary } from './SPCWatchSummary';
import { debugLog } from '@/utils/helpers/debug';
import { openDiscussionModal } from '../utils/discussionModal';
import { PopupFrame, PopupIcon } from '../popups/PopupFrame';
import { springPageIn } from '../popups/sheetDrag';
import type { ClickPopupAnchor } from '../utils/alertPopup';
import { alertColor, alertHazards, alertIcon, alertMotion, alertNarrative, alertSource, alertUntil, timeLeftParts } from '../utils/alertFacts';

interface MapAlertClickPopupProps {
    alerts: LocationAlert[];
    selectedIndex: number;
    onSelectIndex: (index: number) => void;
    onClose: () => void;
    anchor: ClickPopupAnchor;
    apiRef?: React.MutableRefObject<EdgeWARNAPI | null>;
    onAlertHover?: (alertId: string | null) => void;
    /** Phones: a sheet along the bottom of the map; a sideways swipe pages alerts. */
    docked?: boolean;
}

function getOfficialAlertId(feature: NWSAlertFeature): string {
    return normalizeOfficialAlertId(feature.properties.id || feature.id || '');
}

function needsHydration(feature: NWSAlertFeature): boolean {
    const props = feature.properties;
    return !props.description || props.description.trim().length < 10 || !props.instruction;
}

/** "Inside Tornado Watch until 11:00 PM": a watch stacked over the warning on show. */
function surroundingWatch(alerts: LocationAlert[], active: NWSAlertFeature): NWSAlertFeature | null {
    if (/watch/i.test(active.properties.event)) return null;
    return alerts.find((alert) => /watch/i.test(alert.feature.properties.event))?.feature ?? null;
}

export function MapAlertClickPopup({
    alerts,
    selectedIndex,
    onSelectIndex,
    onClose,
    anchor,
    apiRef,
    onAlertHover,
    docked = false,
}: MapAlertClickPopupProps) {
    const cardRef = useRef<HTMLDivElement>(null);
    // Which side the next card comes in from, and the swipe velocity it carries.
    const pageRef = useRef<{ direction: number; velocity: number } | null>(null);
    const [hydratedAlerts, setHydratedAlerts] = useState<Map<string, NWSAlertFeature>>(new Map());
    const [hydratingAlertId, setHydratingAlertId] = useState<string | null>(null);
    const [currentTime, setCurrentTime] = useState(() => Date.now());
    const attemptedHydrationRef = useRef<Set<string>>(new Set());
    // Drag offset persists across map pans (anchor updates) and resets only
    // when the user switches to a different alert popup.
    const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
    const dragStateRef = useRef<{ id: number; x: number; y: number; origin: { x: number; y: number } } | null>(null);
    const isHoveredRef = useRef(false);

    useEffect(() => {
        const intervalId = window.setInterval(() => {
            setCurrentTime(Date.now());
        }, 30000);

        return () => {
            window.clearInterval(intervalId);
        };
    }, []);

    const safeIndex = alerts.length > 0
        ? ((selectedIndex % alerts.length) + alerts.length) % alerts.length
        : 0;
    const activeAlert = alerts[safeIndex];

    const activeAlertId = activeAlert ? getOfficialAlertId(activeAlert.feature) : '';
    const hydratedFeature = activeAlertId ? hydratedAlerts.get(activeAlertId) : undefined;
    const feature = hydratedFeature ?? activeAlert?.feature;
    const activeNeedsHydration = Boolean(feature && needsHydration(feature));
    const isActiveAlertHydrated = Boolean(activeAlertId && hydratedAlerts.has(activeAlertId));

    // Reset the manual drag offset only when a different alert set is shown
    // (new map click). Paging between alerts in the same popup keeps the
    // popup where the user dragged it. Anchor changes from map pan/zoom
    // intentionally preserve the offset as well.
    const alertsSignature = alerts.map((alert) => getFeatureAlertCacheKey(alert.feature)).sort().join('|');
    useEffect(() => {
        setDragOffset({ x: 0, y: 0 });
    }, [alertsSignature]);

    useLayoutEffect(() => {
        const page = pageRef.current;
        pageRef.current = null;
        if (page && cardRef.current) return springPageIn(cardRef.current, page.direction, page.velocity);
    }, [safeIndex]);

    // Hovering the popup card highlights the alert polygon in white. The map
    // layer matches on the shared cache key (`official:<id>`). Derive the key
    // from the original clicked feature: the hydrated replacement can carry a
    // different id form (full URL vs short id) and would miss the match.
    const activeAlertCacheKey = activeAlert?.feature ? getFeatureAlertCacheKey(activeAlert.feature) : '';
    useEffect(() => {
        if (isHoveredRef.current && activeAlertCacheKey) {
            onAlertHover?.(activeAlertCacheKey);
        }
    }, [activeAlertCacheKey, onAlertHover]);

    useEffect(() => {
        return () => {
            if (isHoveredRef.current) {
                isHoveredRef.current = false;
                onAlertHover?.(null);
            }
        };
    }, [onAlertHover]);

    const handleCardMouseEnter = () => {
        isHoveredRef.current = true;
        if (activeAlertCacheKey) {
            onAlertHover?.(activeAlertCacheKey);
        }
    };

    const handleCardMouseLeave = () => {
        isHoveredRef.current = false;
        onAlertHover?.(null);
    };

    useEffect(() => {
        if (!feature || !activeAlertId) {
            debugLog('MapAlertClickPopup', 'Hydration skipped: missing feature or alert ID', {
                hasFeature: Boolean(feature),
                activeAlertId,
            });
            return;
        }

        if (!apiRef?.current) {
            debugLog('MapAlertClickPopup', 'Hydration skipped: apiRef unavailable', {
                activeAlertId,
            });
            return;
        }

        if (!activeNeedsHydration) {
            debugLog('MapAlertClickPopup', 'Hydration skipped: alert already complete', {
                activeAlertId,
                hasDescription: Boolean(feature.properties.description),
                hasInstruction: Boolean(feature.properties.instruction),
            });
            setHydratingAlertId(prev => (prev === activeAlertId ? null : prev));
            return;
        }

        if (isActiveAlertHydrated) {
            debugLog('MapAlertClickPopup', 'Hydration skipped: already hydrated', {
                activeAlertId,
            });
            setHydratingAlertId(prev => (prev === activeAlertId ? null : prev));
            return;
        }

        if (attemptedHydrationRef.current.has(activeAlertId)) {
            debugLog('MapAlertClickPopup', 'Hydration skipped: request already in flight', {
                activeAlertId,
            });
            return;
        }

        attemptedHydrationRef.current.add(activeAlertId);
        const api = apiRef.current;
        if (!api) {
            attemptedHydrationRef.current.delete(activeAlertId);
            return;
        }

        const requestAlertId = activeAlertId;
        const hydrate = async () => {
            setHydratingAlertId(requestAlertId);
            debugLog('MapAlertClickPopup', 'Starting hydration request', {
                activeAlertId: requestAlertId,
            });

            try {
                const fullAlert = await api.downloadNWSAlert(requestAlertId);
                if (fullAlert) {
                    debugLog('MapAlertClickPopup', 'Hydration succeeded', {
                        activeAlertId: requestAlertId,
                        hydratedFeatureId: fullAlert.id,
                    });
                    setHydratedAlerts(prev => new Map(prev).set(requestAlertId, fullAlert));
                } else if (!fullAlert) {
                    debugLog('MapAlertClickPopup', 'Hydration returned no feature', {
                        activeAlertId: requestAlertId,
                    });
                }
            } catch (error) {
                console.warn('[MapAlertClickPopup] Failed to hydrate alert:', requestAlertId, error);
            } finally {
                setHydratingAlertId(prev => (prev === requestAlertId ? null : prev));
                attemptedHydrationRef.current.delete(requestAlertId);
            }
        };

        void hydrate();
    }, [activeAlertId, activeNeedsHydration, apiRef, feature, isActiveAlertHydrated]);

    const page = (direction: 1 | -1, velocity = 0) => {
        pageRef.current = { direction, velocity };
        onSelectIndex(safeIndex + direction);
    };
    const pageStep = useRef(page);
    useEffect(() => { pageStep.current = page; });

    useEffect(() => {
        if (!alerts.length) {
            return;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            } else if (alerts.length > 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                event.preventDefault();
                pageStep.current(event.key === 'ArrowLeft' ? -1 : 1);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [alerts.length, onClose]);

    const { watchNumber, watchType, details, status, sourceUrls } = useSPCWatchDetails(feature);

    if (!alerts.length || !feature) {
        return null;
    }

    const props = feature.properties;
    const color = alertColor(feature);
    const canPage = alerts.length > 1;
    const title = watchNumber ? `${props.event} ${watchNumber}` : props.event;
    const left = timeLeftParts(props.expires, currentTime);
    const until = alertUntil(feature);
    const hazards = alertHazards(feature);
    const motion = hazards.length === 0 ? alertMotion(props.description) : null;
    const facts: Array<[string, string]> = motion ? [['Moving', motion]] : hazards;
    const summary = alertNarrative(feature);
    const watch = surroundingWatch(alerts, feature);

    const openOfficialAlertModal = () => {
        openDiscussionModal({
            title: props.headline || props.event,
            sourceLabel: 'NWS',
            accentColor: color,
            loadContent: async () => {
                const fullAlert = activeAlertId && apiRef?.current
                    ? await apiRef.current.downloadNWSAlert(activeAlertId)
                    : null;
                return formatNwsAlertText(fullAlert ?? feature);
            },
        });
    };

    const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (docked || event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragStateRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: dragOffset };
    };
    const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
        const drag = dragStateRef.current;
        if (!drag || drag.id !== event.pointerId) return;
        setDragOffset({ x: drag.origin.x + event.clientX - drag.x, y: drag.origin.y + event.clientY - drag.y });
    };
    const endDrag = () => { dragStateRef.current = null; };

    return (
        <PopupFrame
            docked={docked}
            anchor={anchor}
            offset={dragOffset}
            onDismiss={onClose}
            onPage={canPage ? page : undefined}
            onMouseEnter={handleCardMouseEnter}
            onMouseLeave={handleCardMouseLeave}
        >
            <div ref={cardRef} className="ew-pop" data-size="xxl" data-edge="" style={{ '--pp-edge': color } as CSSProperties}>
                <div
                    className="ew-pop__head"
                    {...(docked ? {} : {
                        'data-drag': '',
                        title: 'Drag to move',
                        onPointerDown: startDrag,
                        onPointerMove: moveDrag,
                        onPointerUp: endDrag,
                        onPointerCancel: endDrag,
                    })}
                >
                    <div className="ew-pop__icon" style={{ '--pp-tone': color } as CSSProperties}><PopupIcon name={alertIcon(props.event)} /></div>
                    <div className="ew-pop__tx">
                        <h3 className="ew-pop__title">{title}</h3>
                        <p className="ew-pop__sub">{alertSource(feature)}</p>
                    </div>
                    <button type="button" className="ew-pop__x" aria-label="Close alert popup" onClick={onClose}><PopupIcon name="x" /></button>
                </div>

                <div className="ew-pop__scroll">
                    <div className="ew-pop__read" data-layout="lead">
                        <div>
                            <p className="ew-pop__label">Expires in</p>
                            <p className="ew-pop__value">
                                {left ? left.map(([value, unit]) => <span key={unit}>{value}<span className="ew-pop__unit">{unit}</span> </span>) : 'Expired'}
                            </p>
                            {until && <p className="ew-pop__sub">{until}</p>}
                        </div>
                        {facts.slice(0, 2).map(([label, value]) => (
                            <div key={label}>
                                <p className="ew-pop__label">{label}</p>
                                <p className="ew-pop__value" data-small="">{value}</p>
                            </div>
                        ))}
                    </div>
                    {facts.slice(2).map(([label, value]) => (
                        <div key={label} className="ew-pop__row"><span>{label}</span><span>{value}</span></div>
                    ))}
                    {watchNumber && (
                        <div className="ew-pop__text">
                            <SPCWatchSummary watchNumber={watchNumber} watchType={watchType} details={details} status={status} sourceUrls={sourceUrls} hideHeader />
                        </div>
                    )}
                    {summary && <p className="ew-pop__text" data-clamp="">{summary}</p>}
                    {hydratingAlertId === activeAlertId && <p className="ew-pop__source">Loading full alert details…</p>}
                    {watch && (
                        <div className="ew-pop__row" data-plain="">
                            <span>
                                <i className="ew-pop__swatch" style={{ '--pp-c': alertColor(watch) } as CSSProperties} />
                                Inside {watch.properties.event} {alertUntil(watch)}
                            </span>
                        </div>
                    )}
                </div>

                {(!watchNumber || canPage) && (
                    <div className="ew-pop__foot">
                        {/* TOR and SVR watches come from the SPC summary above. */}
                        {!watchNumber && <button type="button" className="ew-pop__btn" data-primary="" onClick={openOfficialAlertModal}>Read full alert</button>}
                        {canPage && (
                            <div className="ew-pop__pager">
                                <button type="button" className="ew-pop__x" aria-label="Previous alert" onClick={() => page(-1)}><PopupIcon name="left" /></button>
                                <span>{safeIndex + 1} of {alerts.length}</span>
                                <button type="button" className="ew-pop__x" aria-label="Next alert" onClick={() => page(1)}><PopupIcon name="right" /></button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </PopupFrame>
    );
}
