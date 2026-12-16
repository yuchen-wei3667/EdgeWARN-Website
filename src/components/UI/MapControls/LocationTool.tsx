'use client';

import { useEffect, useLayoutEffect, useRef, useState, useCallback, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import { Locate, LocateFixed, Loader2, Crosshair, MapPin, X, Navigation, Search } from 'lucide-react';
import { ToolButton, useToolLayout } from './MapToolbar';
import { useManualLocation } from '@/hooks/useManualLocation';
import { searchLocation, NominatimResult } from '@/utils/geo/nominatim';
import { popCard, popHeader } from '@/components/Map/popups/popupHtml';
import { openMapPopup, type MapPopupHandle } from '@/components/Map/popups/mapPopup';
import { trackEvent } from '@/utils/analytics';
import { useShortcuts } from '@/components/Map/keyboard/useShortcuts';
import {
    circlePolygonCoords,
    createToolMarker,
    ensureToolFillLayer,
    removeToolLayer,
    setToolFillData,
    type ToolLatLng,
} from '@/components/Map/maplibre/mapTools';
import { compassPoint, wrap360 } from '@/utils/helpers/geo';

interface LocationToolProps {
    map: MapLibreMap | null;
}

const GPS_ACCURACY_SOURCE_ID = 'location-gps-accuracy';
const GPS_ACCURACY_LAYER_ID = 'location-gps-accuracy';
const GPS_CONE_SOURCE_ID = 'location-gps-cone';
const GPS_CONE_LAYER_ID = 'location-gps-cone';
const MANUAL_SOURCE_ID = 'location-manual';
const MANUAL_LAYER_ID = 'location-manual';
/** Space kept between the desktop popup and the viewport top, including its bottom margin. */
const POPUP_VIEWPORT_GAP = 24;

/** "41.0034°N 73.8307°W". */
const coordinateText = (lat: number, lon: number): string =>
    `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;

function normalizeHeading(value: number | null | undefined): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return wrap360(value);
}

function getHeadingFromOrientation(event: DeviceOrientationEvent): number | null {
    const webkitHeading = (event as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
    if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
        return normalizeHeading(webkitHeading);
    }

    if (typeof event.alpha === 'number' && Number.isFinite(event.alpha)) {
        return normalizeHeading(360 - event.alpha);
    }

    return null;
}

function destinationOffset(center: ToolLatLng, bearing: number, distance: number): ToolLatLng {
    const radians = (bearing * Math.PI) / 180;
    const dx = distance * Math.sin(radians);
    const dy = distance * Math.cos(radians);
    const dLat = dy / 111320;
    const dLng = dx / (111320 * Math.cos((center.lat * Math.PI) / 180));
    return { lat: center.lat + dLat, lng: center.lng + dLng };
}

function createHeadingRing(center: ToolLatLng, heading: number, distanceMeters: number): Array<[number, number]> {
    const a = destinationOffset(center, heading - 18, distanceMeters);
    const b = destinationOffset(center, heading, distanceMeters * 1.35);
    const c = destinationOffset(center, heading + 18, distanceMeters);
    return [[center.lng, center.lat], [a.lng, a.lat], [b.lng, b.lat], [c.lng, c.lat], [center.lng, center.lat]];
}

export function LocationTool({ map }: LocationToolProps) {
    const { layout, classes, panelSlot } = useToolLayout();
    const [isLocating, setIsLocating] = useState(false);
    const [hasGPSLocation, setHasGPSLocation] = useState(false);
    const [showPopup, setShowPopup] = useState(false);
    const [gpsHeading, setGpsHeading] = useState<number | null>(null);

    // City search state
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<NominatimResult[]>([]);
    const [isSearching, setIsSearching] = useState(false);

    const gpsMarkerRef = useRef<MapLibreMarker | null>(null);
    const manualMarkerRef = useRef<MapLibreMarker | null>(null);
    const locationPopupRef = useRef<MapPopupHandle | null>(null);
    const popupRef = useRef<HTMLDivElement>(null);
    const anchorRef = useRef<HTMLDivElement>(null);
    const [popupMaxHeight, setPopupMaxHeight] = useState<number | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const gpsWatchIdRef = useRef<number | null>(null);
    const lastGpsFixRef = useRef<{ latlng: ToolLatLng; accuracy: number } | null>(null);
    const gpsHeadingRef = useRef<number | null>(null);

    const { settings: manualSettings, isActive: isManual, setCustomLocation, clearManualLocation, activateGPS } = useManualLocation();

    useEffect(() => {
        gpsHeadingRef.current = gpsHeading;
    }, [gpsHeading]);

    const openLocationPopup = useCallback(async (lngLat: [number, number], html: string) => {
        const { Popup } = await import('maplibre-gl');
        if (!map?.getContainer()) return;
        locationPopupRef.current?.remove();
        locationPopupRef.current = openMapPopup(map, Popup, lngLat, { html });
    }, [map]);

    useEffect(() => () => { locationPopupRef.current?.remove(); }, [map, isManual]);

    const clearGpsVisuals = useCallback(() => {
        if (gpsMarkerRef.current) {
            gpsMarkerRef.current.remove();
            gpsMarkerRef.current = null;
        }
        if (map) {
            setToolFillData(map, GPS_ACCURACY_SOURCE_ID, []);
            setToolFillData(map, GPS_CONE_SOURCE_ID, []);
        }
    }, [map]);

    const renderGpsLocation = useCallback((latlng: ToolLatLng, accuracy: number, heading: number | null) => {
        if (!map) return;

        ensureToolFillLayer(map, GPS_ACCURACY_SOURCE_ID, GPS_ACCURACY_LAYER_ID, '#3b82f6', 0.15, 1);
        setToolFillData(map, GPS_ACCURACY_SOURCE_ID, [circlePolygonCoords(latlng, accuracy)]);

        if (heading !== null) {
            const coneDistance = Math.max(accuracy * 0.7, 55);
            ensureToolFillLayer(map, GPS_CONE_SOURCE_ID, GPS_CONE_LAYER_ID, '#60a5fa', 0.22, 0);
            setToolFillData(map, GPS_CONE_SOURCE_ID, [createHeadingRing(latlng, heading, coneDistance)]);
        } else {
            setToolFillData(map, GPS_CONE_SOURCE_ID, []);
        }

        const markerHtml = heading !== null
            ? `
                <div style="position: relative; width: 28px; height: 28px;">
                    <div style="position: absolute; inset: 5px; border-radius: 9999px; background: #2563eb; border: 3px solid #ffffff; box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15);"></div>
                    <div style="position: absolute; left: 50%; top: 1px; width: 0; height: 0; border-left: 7px solid transparent; border-right: 7px solid transparent; border-bottom: 14px solid #2563eb; transform: translateX(-50%) rotate(${heading}deg); transform-origin: 50% 85%; filter: drop-shadow(0 1px 1px rgba(15, 23, 42, 0.45));"></div>
                </div>
            `
            : `
                <div style="width: 16px; height: 16px; border-radius: 9999px; background: #2563eb; border: 3px solid #ffffff; box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15);"></div>
            `;

        const facing = heading === null ? '' : `, heading ${compassPoint(heading)} ${Math.round(heading)}°`;
        const popupHtml = popCard(popHeader({ icon: 'nav', title: 'You are here', subtitle: `Within ${Math.round(accuracy)} m${facing}` }), { size: 'xs' });
        if (locationPopupRef.current?.isOpen() && locationPopupRef.current.element.querySelector('[data-gps]')) {
            locationPopupRef.current.setHtml(`<div data-gps>${popupHtml}</div>`);
        }

        if (gpsMarkerRef.current) {
            gpsMarkerRef.current.remove();
            gpsMarkerRef.current = null;
        }
        void import('maplibre-gl').then(({ Marker }) => {
            if (!map.getContainer()) return;
            const size = heading !== null ? 28 : 16;
            const element = document.createElement('div');
            element.className = 'edgewarn-gps-marker';
            element.style.width = `${size}px`;
            element.style.height = `${size}px`;
            element.style.cursor = 'pointer';
            element.innerHTML = markerHtml;
            const marker = new Marker({ element, anchor: 'center' });
            marker.setLngLat([latlng.lng, latlng.lat]);
            element.addEventListener('click', (event) => {
                event.stopPropagation();
                void openLocationPopup([latlng.lng, latlng.lat], `<div data-gps>${popupHtml}</div>`);
            });
            marker.addTo(map);
            gpsMarkerRef.current = marker;
        });
    }, [map, openLocationPopup]);

    const clearManualVisuals = useCallback(() => {
        if (manualMarkerRef.current) {
            manualMarkerRef.current.remove();
            manualMarkerRef.current = null;
        }
        if (map) setToolFillData(map, MANUAL_SOURCE_ID, []);
    }, [map]);

    // Ensure tool sources exist and clean up on unmount / map change
    useEffect(() => {
        if (!map) return;
        ensureToolFillLayer(map, GPS_ACCURACY_SOURCE_ID, GPS_ACCURACY_LAYER_ID, '#3b82f6', 0.15, 1);
        ensureToolFillLayer(map, GPS_CONE_SOURCE_ID, GPS_CONE_LAYER_ID, '#60a5fa', 0.22, 0);
        ensureToolFillLayer(map, MANUAL_SOURCE_ID, MANUAL_LAYER_ID, '#f59e0b', 0.1, 2, [5, 8]);
        return () => {
            if (gpsMarkerRef.current) gpsMarkerRef.current.remove();
            if (manualMarkerRef.current) manualMarkerRef.current.remove();
            gpsMarkerRef.current = null;
            manualMarkerRef.current = null;
            removeToolLayer(map, GPS_ACCURACY_SOURCE_ID, [`${GPS_ACCURACY_LAYER_ID}-fill`, `${GPS_ACCURACY_LAYER_ID}-line`]);
            removeToolLayer(map, GPS_CONE_SOURCE_ID, [`${GPS_CONE_LAYER_ID}-fill`, `${GPS_CONE_LAYER_ID}-line`]);
            removeToolLayer(map, MANUAL_SOURCE_ID, [`${MANUAL_LAYER_ID}-fill`, `${MANUAL_LAYER_ID}-line`]);
        };
    }, [map]);

    // Handle manual location updates
    useEffect(() => {
        if (!map) return;

        clearManualVisuals();
        clearGpsVisuals();
        if (!isManual) return;

        if (gpsWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
            navigator.geolocation.clearWatch(gpsWatchIdRef.current);
            gpsWatchIdRef.current = null;
        }
        lastGpsFixRef.current = null;
        gpsHeadingRef.current = null;

        const { lat, lon, accuracy, name } = manualSettings.location;
        const latlng: ToolLatLng = { lat, lng: lon };

        // Amber dashed circle for accuracy
        setToolFillData(map, MANUAL_SOURCE_ID, [circlePolygonCoords(latlng, (accuracy || 10) * 10)]);

        const popupHtml = popCard(popHeader({ icon: 'pin', title: name, subtitle: `Set by hand at ${coordinateText(lat, lon)}` }));
        void createToolMarker(
            map,
            [lon, lat],
            `<div style="width: 16px; height: 16px; border-radius: 9999px; background: #f59e0b; border: 3px solid #ffffff;"></div>`,
            16,
            16,
            'edgewarn-manual-marker',
        ).then((marker) => {
            manualMarkerRef.current = marker;
            const element = marker.getElement();
            element.style.pointerEvents = 'auto';
            element.style.cursor = 'pointer';
            element.addEventListener('click', (event) => {
                event.stopPropagation();
                void openLocationPopup([lon, lat], popupHtml);
            });
        });
    }, [map, isManual, manualSettings.location, clearManualVisuals, clearGpsVisuals, openLocationPopup]);

    useEffect(() => {
        if (typeof window === 'undefined' || isManual || !hasGPSLocation) return;

        const handleOrientation = (event: DeviceOrientationEvent) => {
            const heading = getHeadingFromOrientation(event);
            if (heading !== null) {
                gpsHeadingRef.current = heading;
                setGpsHeading(heading);
                if (lastGpsFixRef.current) {
                    renderGpsLocation(lastGpsFixRef.current.latlng, lastGpsFixRef.current.accuracy, heading);
                }
            }
        };

        window.addEventListener('deviceorientationabsolute', handleOrientation as EventListener);
        window.addEventListener('deviceorientation', handleOrientation as EventListener);

        return () => {
            window.removeEventListener('deviceorientationabsolute', handleOrientation as EventListener);
            window.removeEventListener('deviceorientation', handleOrientation as EventListener);
        };
    }, [hasGPSLocation, isManual, renderGpsLocation]);

    useEffect(() => {
        if (!map || !hasGPSLocation || isManual || typeof navigator === 'undefined' || !navigator.geolocation) {
            return;
        }

        if (gpsWatchIdRef.current !== null) {
            navigator.geolocation.clearWatch(gpsWatchIdRef.current);
        }

        gpsWatchIdRef.current = navigator.geolocation.watchPosition(
            (position) => {
                const latlng: ToolLatLng = { lat: position.coords.latitude, lng: position.coords.longitude };
                const nextHeading = normalizeHeading(position.coords.heading) ?? gpsHeadingRef.current;
                lastGpsFixRef.current = { latlng, accuracy: position.coords.accuracy };

                if (nextHeading !== gpsHeadingRef.current) {
                    gpsHeadingRef.current = nextHeading;
                    setGpsHeading(nextHeading);
                }

                renderGpsLocation(latlng, position.coords.accuracy, nextHeading);
                setHasGPSLocation(true);
                setIsLocating(false);
            },
            () => {
                // Fall back to the one-shot geolocation result if watchPosition fails.
            },
            {
                enableHighAccuracy: true,
                timeout: 10000,
                maximumAge: 5000,
            }
        );

        return () => {
            if (gpsWatchIdRef.current !== null && navigator.geolocation) {
                navigator.geolocation.clearWatch(gpsWatchIdRef.current);
                gpsWatchIdRef.current = null;
            }
        };
    }, [map, hasGPSLocation, isManual, renderGpsLocation]);

    // Close popup when clicking outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (popupRef.current && !popupRef.current.contains(event.target as Node)) {
                setShowPopup(false);
            }
        };

        if (showPopup) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [showPopup]);

    // Debounced city search
    const performSearch = useCallback(async (query: string) => {
        // Cancel any in-flight request
        if (abortRef.current) {
            abortRef.current.abort();
        }

        if (query.length < 3) {
            setSearchResults([]);
            setIsSearching(false);
            return;
        }

        setIsSearching(true);
        const controller = new AbortController();
        abortRef.current = controller;

        const results = await searchLocation(query, controller.signal);
        // Only update if this request wasn't aborted
        if (!controller.signal.aborted) {
            setSearchResults(results);
            setIsSearching(false);
        }
    }, []);

    useEffect(() => {
        if (debounceRef.current) {
            clearTimeout(debounceRef.current);
        }

        debounceRef.current = setTimeout(() => {
            performSearch(searchQuery);
        }, 400);

        return () => {
            if (debounceRef.current) {
                clearTimeout(debounceRef.current);
            }
        };
    }, [searchQuery, performSearch]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            if (abortRef.current) abortRef.current.abort();
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, []);

    const handleLocateGPS = () => {
        if (isLocating) return;
        if (!map || typeof navigator === 'undefined' || !navigator.geolocation) return;

        activateGPS();
        setShowPopup(false);
        setSearchQuery('');
        setSearchResults([]);
        lastGpsFixRef.current = null;
        setGpsHeading(null);

        setIsLocating(true);
        navigator.geolocation.getCurrentPosition(
            (position) => {
                const latlng: ToolLatLng = { lat: position.coords.latitude, lng: position.coords.longitude };
                lastGpsFixRef.current = { latlng, accuracy: position.coords.accuracy };
                setIsLocating(false);
                setHasGPSLocation(true);
                renderGpsLocation(latlng, position.coords.accuracy, gpsHeadingRef.current);
                map.easeTo({ center: [latlng.lng, latlng.lat], zoom: Math.max(map.getZoom(), 12) });
            },
            (error) => {
                console.warn('Location error:', error);
                setIsLocating(false);

                let msg = 'Could not access your location.';
                if (error.code === error.PERMISSION_DENIED) {
                    msg = 'Location access denied. Please allow location access in your browser settings.';
                } else if (error.code === error.TIMEOUT) {
                    msg = 'Location request timed out. Please try again.';
                } else if (error.code === error.POSITION_UNAVAILABLE) {
                    msg = 'Location unavailable. Please check your network or GPS.';
                }
                alert(msg);
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
        );
    };

    const handleSelectResult = (result: NominatimResult) => {
        const lat = parseFloat(result.lat);
        const lon = parseFloat(result.lon);

        // Use a shortened display name (first 2 parts for brevity)
        const parts = result.display_name.split(', ');
        const shortName = parts.slice(0, 3).join(', ');

        setHasGPSLocation(false);
        lastGpsFixRef.current = null;
        setGpsHeading(null);
        setCustomLocation(lat, lon, shortName);
        // Analytics: boolean only — never send the query text (may be a home address).
        trackEvent('map_search_select', { result_selected: true });
        setSearchQuery('');
        setSearchResults([]);
        setShowPopup(false);

        if (map) {
            map.easeTo({ center: [lon, lat], zoom: 10 });
        }
    };

    const handleClearManual = () => {
        setHasGPSLocation(false);
        lastGpsFixRef.current = null;
        setGpsHeading(null);
        clearManualLocation();
        setShowPopup(false);
        setSearchQuery('');
        setSearchResults([]);
    };

    const handleTogglePopup = () => {
        // While a fix is being acquired the button stays focusable (aria-disabled) but a press does nothing.
        if (isLocating) return;
        setShowPopup(!showPopup);
        if (showPopup) {
            setSearchQuery('');
            setSearchResults([]);
        }
    };
    // Same guard as the button: while a locate is running, the key does nothing.
    useShortcuts({ 'tool.locate': () => { if (isLocating) return false; handleTogglePopup(); } });

    // Desktop: the popup opens upward from the rail, so cap it at the room above the button.
    useLayoutEffect(() => {
        if (!showPopup || layout === 'chips') return;
        const measure = () => {
            const anchor = anchorRef.current;
            if (!anchor) return;
            setPopupMaxHeight(Math.max(0, anchor.getBoundingClientRect().top - POPUP_VIEWPORT_GAP));
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [showPopup, layout]);

    const getIcon = () => {
        if (isLocating) return <Loader2 size={20} className="animate-spin" />;
        if (isManual) return <Crosshair size={20} className="text-amber-400" />;
        if (hasGPSLocation && gpsHeading !== null) {
            return <Navigation size={20} style={{ transform: `rotate(${gpsHeading}deg)` }} />;
        }
        if (hasGPSLocation) return <LocateFixed size={20} />;
        return <Locate size={20} />;
    };

    const getLabel = () => {
        if (isManual) return `Manual: ${manualSettings.location.name}`;
        if (hasGPSLocation) return 'Update Location';
        return 'Find My Location';
    };

    const isChips = layout === 'chips' && classes !== null;
    const button = (
        <ToolButton
            icon={getIcon()}
            label={getLabel()} shortcut="tool.locate"
            shortLabel="Locate me"
            active={hasGPSLocation || isManual}
            toggle={false}
            expanded={showPopup}
            onClick={handleTogglePopup}
            disabled={isLocating}
            disabledReason={isLocating ? 'Finding your location' : undefined}
        />
    );

    const popup = showPopup && (
                <div
                    ref={popupRef}
                    className={isChips
                        ? `${classes?.panel ?? ''} flex flex-col overflow-hidden`
                        : 'absolute bottom-full right-0 mb-2 w-72 max-h-[var(--location-popup-max-h)] flex flex-col bg-slate-900/95 backdrop-blur-md border border-slate-700/50 rounded-xl shadow-2xl overflow-hidden z-50'}
                    style={!isChips && popupMaxHeight !== null
                        ? { '--location-popup-max-h': `${popupMaxHeight}px` } as CSSProperties
                        : undefined}
                >
                    {/* Header */}
                    <div className="shrink-0 px-4 py-3 border-b border-slate-700/50 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <MapPin size={16} className="text-slate-400" />
                            <span className="text-sm font-semibold text-slate-200">Location</span>
                        </div>
                        <button
                            type="button"
                            aria-label="Close location options"
                            onClick={() => {
                                setShowPopup(false);
                                setSearchQuery('');
                                setSearchResults([]);
                            }}
                            className="p-1 rounded-lg hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
                        >
                            <X size={14} />
                        </button>
                    </div>

                    {/* Body scrolls when the window is short; the header and close button stay put */}
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
                    {/* Options */}
                    <div className="p-3 space-y-2">
                        {/* GPS Option */}
                        <button
                            onClick={handleLocateGPS}
                            aria-disabled={isLocating || undefined}
                            className={`w-full px-3 py-2.5 rounded-lg text-left flex items-center gap-3 transition-colors ${!isManual
                                ? 'bg-blue-500/20 text-blue-200 border border-blue-500/30'
                                : 'bg-slate-800/50 text-slate-300 hover:bg-slate-700 hover:text-slate-200 border border-transparent'
                                }`}
                        >
                            <Navigation size={16} className={!isManual ? 'text-blue-400' : 'text-slate-500'} />
                            <div className="flex-1">
                                <div className="text-sm font-medium">Use GPS Location</div>
                                <div className="text-xs text-slate-500">
                                    {isLocating
                                        ? 'Acquiring location...'
                                        : gpsHeading !== null
                                            ? `Live heading ${Math.round(gpsHeading)}°`
                                            : 'Get your current position'}
                                </div>
                            </div>
                            {!isManual && <div className="w-2 h-2 bg-blue-400 rounded-full" />}
                        </button>

                        {/* City Search */}
                        <div className="space-y-1.5">
                            <div className="relative">
                                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
                                <input
                                    type="text"
                                    placeholder="Search for a city..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    className="w-full pl-9 pr-3 py-2.5 bg-slate-800/50 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/50 transition-colors"
                                />
                                {isSearching && (
                                    <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 animate-spin" />
                                )}
                            </div>

                            {/* Search Results */}
                            {searchResults.length > 0 && (
                                <div className="max-h-44 overflow-y-auto custom-scrollbar space-y-1">
                                    {searchResults.map((result, i) => {
                                        const parts = result.display_name.split(', ');
                                        const title = parts[0];
                                        const subtitle = parts.slice(1, 3).join(', ');

                                        return (
                                            <button
                                                key={`${result.lat}-${result.lon}-${i}`}
                                                onClick={() => handleSelectResult(result)}
                                                className="w-full px-3 py-2 rounded-lg text-left hover:bg-slate-700/50 transition-colors group border border-transparent hover:border-slate-600/50"
                                            >
                                                <div className="text-sm text-slate-200 group-hover:text-white truncate">{title}</div>
                                                <div className="text-xs text-slate-500 truncate">{subtitle}</div>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {/* No results message */}
                            {searchQuery.length >= 3 && !isSearching && searchResults.length === 0 && (
                                <div className="px-3 py-2 text-xs text-slate-500 text-center">No results found</div>
                            )}
                        </div>

                        {/* Clear Manual Button (only shown when manual is active) */}
                        {isManual && (
                            <button
                                onClick={handleClearManual}
                                className="w-full px-3 py-2 rounded-lg bg-slate-800/50 text-slate-400 text-sm hover:bg-slate-700 hover:text-slate-300 transition-colors border border-slate-700"
                            >
                                Clear Manual Location
                            </button>
                        )}
                    </div>

                    {/* Footer Info */}
                    <div className="px-4 py-2 bg-slate-950/50 border-t border-slate-700/50">
                        <p className="text-[0.65rem] text-slate-600 leading-relaxed">
                            {isManual
                                ? `Manual location active: ${manualSettings.location.lat.toFixed(4)}, ${manualSettings.location.lon.toFixed(4)}`
                                : hasGPSLocation
                                    ? 'Using GPS location for alerts and forecasts'
                                    : 'Set your location to receive local weather alerts'}
                        </p>
                    </div>
                    </div>
                </div>
    );

    if (isChips) {
        return (
            <>
                {button}
                {popup && panelSlot && createPortal(popup, panelSlot)}
            </>
        );
    }

    return (
        <div ref={anchorRef} className="relative">
            {button}

            {/* Manual location indicator dot */}
            {isManual && (
                <div className="absolute -top-1 -right-1 w-3 h-3 bg-amber-500 rounded-full border-2 border-gray-900 animate-pulse" />
            )}

            {popup}
        </div>
    );
}

