'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { loadBundledColormaps } from '@/utils/colormaps/bundle';
import type { EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { createEdgeWARNClient } from '@/utils/api/clients';
import { Colormap, LayerState } from '@/types';
import { DEFAULT_MAP_PRODUCT, DEFAULT_PRODUCT } from '../constants';
import { radarOpacityDefault } from '@/hooks/useSettings';
import { touchEndpoint, saveEndpoint, generateEndpointName } from '@/utils/api/endpoint-cache';
import { DEFAULT_API_BASE_URL } from '@/utils/api/defaultBaseUrl';
import { UseMapConnectionReturn } from '@/types';
import { debugLog } from '@/utils/helpers/debug';
import { fetchMrmsTimelineNear, isMrmsProduct, MRMS_UNAVAILABLE_REASON, MRMS_UNSUPPORTED_REASON } from './mrms/mrmsSource';
import { isMrmsPipelineSupported } from './mrms/mrmsPipelineSingleton';
import { GOES_PRODUCTS, GOES_RGB_PRODUCTS, DEFAULT_GOES_SECTOR } from '@edgewarn/web-utils/goes';
import { DEFAULT_GOES_SATELLITE } from '@/config/goes';
import { goesViewKey } from './goes/goesView';
import { fetchGoesBandTimelineNear, GOES_UNAVAILABLE_REASON, isGoesS3Product } from './goes/goesSource';
import { MRMS_PRODUCTS } from '@edgewarn/web-utils/mrms';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { fillTimelineGaps } from '@/utils/helpers/timelineGaps';
import { archiveTimestamps, type ArchiveSpan } from '../archive/archiveModel';
import { DEFAULT_LIVE_CLOCK, fetchLiveClockFrames, liveClockKey, refreshLiveClockFrames, warmLiveClock, type LiveClock } from './liveClock';
import { nearestIndexByTime } from '../ui/timeline/timelineModel';
import { CORE_AVAILABILITY_TEXT, probeCoreAvailability, withTimeout, type CoreAvailability } from '@/utils/api/coreStatus';

const DEFAULT_UNIFIED_API_URL = DEFAULT_API_BASE_URL;
const HEALTH_WARNING = 'The unified API health check is failing. Displayed data may be stale.';
/** How long the first frame list from EdgeWARN Core may take before the map stops waiting and falls back to MRMS. */
const CORE_CONNECT_TIMEOUT_MS = 12_000;

function normalizeEndpoint(value: string): string {
    const endpoint = value.trim().replace(/\/$/, '');
    if (!endpoint) return DEFAULT_UNIFIED_API_URL;
    if (endpoint.startsWith('/')) return endpoint;
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('The unified API endpoint must use HTTP or HTTPS.');
    }
    return parsed.toString().replace(/\/$/, '');
}

function routeUsesUnifiedApi(pathname: string): boolean {
    return pathname === '/' || pathname === '/interactive-map';
}

/** The interactive map draws the latest NOAA scans on its own when EdgeWARN Core cannot give it frames. */
function routeRunsWithoutCore(pathname: string): boolean {
    return pathname === '/interactive-map';
}

/** Where the live timeline's frames come from: Core's list, or the scans of the product on the map (`liveClock.ts`). */
type LiveSource = 'core' | 'noaa';


export function useMapConnection(): UseMapConnectionReturn {
    // URLs - initialize with defaults, will be updated from cache in useEffect
    const pathname = usePathname();
    const [apiUrl, setApiUrl] = useState(DEFAULT_UNIFIED_API_URL);

    // Connection state
    const [isConnected, setIsConnected] = useState(false);
    const [isAutoConnecting, setIsAutoConnecting] = useState(false);
    const [connectionStatus, setConnectionStatus] = useState<UseMapConnectionReturn['connectionStatus']>('idle');
    const [degradedReasons, setDegradedReasons] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Why the map runs without Core, and which step of loading the live frames is under way.
    const [coreAvailability, setCoreAvailability] = useState<CoreAvailability | null>(null);
    const [liveLoading, setLiveLoading] = useState<UseMapConnectionReturn['liveLoading']>(null);
    const liveSourceRef = useRef<LiveSource | null>(null);
    // Without Core: the product whose scans are the frames, and the scans the timeline was last built from, so a
    // refresh lists only newer ones.
    const liveClockRef = useRef<LiveClock>(DEFAULT_LIVE_CLOCK);
    const liveFramesRef = useRef<string[]>([]);

    // API refs
    const apiRef = useRef<EdgeWARNAPI | null>(null);

    // Data
    const [timestamps, setTimestamps] = useState<string[]>([]);
    const [products, setProducts] = useState<string[]>([]);
    const [activeLayers, setActiveLayers] = useState<Record<string, LayerState>>({});
    const [productTimestamps, setProductTimestamps] = useState<Record<string, string[]>>({});
    const [colormaps, setColormaps] = useState<Colormap[]>([]);

    // Current state
    const [currentIndex, setCurrentIndex] = useState(0);
    // Read when the clock product changes, to keep the cursor's moment on the new frames.
    const timelineRef = useRef({ timestamps, currentIndex });
    useEffect(() => { timelineRef.current = { timestamps, currentIndex }; }, [timestamps, currentIndex]);

    // Flash state
    const [isFlashing, setIsFlashing] = useState(false);

    // Archive mode. The ref is read inside async work, which must not overwrite the archive's timeline.
    const [archive, setArchive] = useState<ArchiveSpan | null>(null);
    const archiveRef = useRef<ArchiveSpan | null>(null);
    const catalogLoadedRef = useRef(false);

    /** The products, colormaps and layer defaults. None of it comes from EdgeWARN Core, so archive mode can load it alone. */
    const loadCatalog = useCallback(async () => {
        const warnings: string[] = [];
        const prods = [...MRMS_PRODUCTS.filter(p => p.available).map(p => p.id), ...GOES_PRODUCTS, ...GOES_RGB_PRODUCTS];
        if (!isMrmsPipelineSupported()) warnings.push(MRMS_UNSUPPORTED_REASON);
        setProducts(prods);

        try {
            const fetchedColormaps = await loadBundledColormaps();
            debugLog('useMapConnection', 'Loaded colormaps', {
                count: fetchedColormaps.length,
                types: fetchedColormaps.map((colormap) => colormap.type),
            });
            setColormaps(fetchedColormaps);
        } catch (e) {
            console.warn("Failed to fetch colormaps", e);
            warnings.push('Colormaps are unavailable. Some legends or raster colors may be missing.');
            setColormaps([]);
        }

        const initialLayers: Record<string, LayerState> = {};
        const shown = [DEFAULT_MAP_PRODUCT, DEFAULT_PRODUCT].find(p => prods.includes(p)) ?? prods[0];
        prods.forEach(p => {
            initialLayers[p] = {
                visible: p === shown,
                opacity: radarOpacityDefault()
            };
        });
        setActiveLayers(initialLayers);
        catalogLoadedRef.current = true;
        return { prods, initialLayers, warnings };
    }, []);

    const enterArchive = useCallback((span: ArchiveSpan) => {
        archiveRef.current = span;
        setArchive(span);
        setTimestamps(archiveTimestamps(span, Date.now()));
        if (catalogLoadedRef.current) return;
        void loadCatalog()
            .then(({ warnings }) => setDegradedReasons(prev => [...new Set([...prev, ...warnings])]))
            .catch((e) => console.warn('Archive catalog failed', e));
    }, [loadCatalog]);

    /**
     * The last 6 hours of the clock product's scans. If the product changes while they are listed, the new one is
     * listed instead, so the frames returned are always the current clock's.
     */
    const loadClockFrames = useCallback(async (): Promise<string[]> => {
        for (;;) {
            const clock = liveClockRef.current;
            const frames = await fetchLiveClockFrames(clock, new Date());
            if (liveClockRef.current === clock) {
                // `setLiveClock` swaps the clock only for one with other scans, so the same object is the same scans.
                liveFramesRef.current = frames;
                return frames;
            }
        }
    }, []);

    /**
     * The newest live frames, from whichever source the map is running on. Polled every 30 s. Core's frames have
     * their gaps filled so MRMS and GOES still play through them; without Core the frames are the product's own scans.
     */
    const fetchLiveFrames = useCallback(async (): Promise<string[]> => {
        if (liveSourceRef.current === 'noaa') {
            const clock = liveClockRef.current;
            const frames = await refreshLiveClockFrames(clock, liveFramesRef.current, new Date());
            // The product changed during the refresh: its own frames are being listed, so these are dropped.
            if (liveClockRef.current !== clock) return liveFramesRef.current;
            liveFramesRef.current = frames;
            return frames;
        }
        return apiRef.current ? fillTimelineGaps(await apiRef.current.fetchTimestamps()) : [];
    }, []);

    /**
     * Without Core, the frames follow the product on the map: an MRMS product, else a GOES product in its sector
     * (`liveClockFor`). A new product lists its own scans and the cursor keeps its moment, or stays on the newest frame.
     */
    const setLiveClock = useCallback((clock: LiveClock) => {
        if (liveClockKey(clock) === liveClockKey(liveClockRef.current)) return;
        liveClockRef.current = clock;
        liveFramesRef.current = [];
        // Before the map runs without Core, `runWithoutCore` lists the current clock itself.
        if (liveSourceRef.current !== 'noaa' || archiveRef.current) return;
        void loadClockFrames()
            .then((frames) => {
                if (liveSourceRef.current !== 'noaa' || archiveRef.current) return;
                const { timestamps: shownFrames, currentIndex: shownIndex } = timelineRef.current;
                const shown = shownIndex < shownFrames.length - 1 ? shownFrames[shownIndex] : null;
                const kept = shown ? nearestIndexByTime(frames, shown) : -1;
                setTimestamps(frames);
                setCurrentIndex(kept >= 0 ? kept : frames.length - 1);
            })
            .catch((e) => console.warn('Scans of the product on the map are unavailable', e));
    }, [loadClockFrames]);

    const exitArchive = useCallback(() => {
        archiveRef.current = null;
        setArchive(null);
        if (liveSourceRef.current === 'noaa') {
            void fetchLiveFrames()
                .catch(() => liveFramesRef.current)
                .then((frames) => {
                    if (archiveRef.current) return;
                    setTimestamps(frames);
                    setCurrentIndex(Math.max(0, frames.length - 1));
                });
            return;
        }
        const api = apiRef.current;
        // Without EdgeWARN Core the bar is empty until it connects, as it is on a live page.
        if (!api) {
            setTimestamps([]);
            setCurrentIndex(0);
            return;
        }
        void api.fetchTimestamps()
            .then((list) => {
                if (archiveRef.current) return;
                const ts = fillTimelineGaps(list);
                setTimestamps(ts);
                setCurrentIndex(Math.max(0, ts.length - 1));
            })
            .catch((e) => {
                if (archiveRef.current) return;
                console.warn('Failed to reload EdgeWARN frames', e);
                setTimestamps([]);
                setCurrentIndex(0);
            });
    }, [fetchLiveFrames]);

    /**
     * Run the map on the latest scans of the product it shows: Core could not give it frames. The layers, colormaps
     * and picker need nothing from Core; storm cells, StormProb and Core's alert feed stay off until it connects.
     * Why Core is missing is only said, so the map does not wait for the health check that finds out.
     */
    const runWithoutCore = useCallback(async (reason: CoreAvailability | Promise<CoreAvailability>) => {
        apiRef.current = null;
        liveSourceRef.current = null;
        const availability = Promise.resolve(reason);
        void availability.then((known) => { if (liveSourceRef.current !== 'core') setCoreAvailability(known); });
        setIsConnected(false);
        setLiveLoading('noaa');
        try {
            const warnings: string[] = [];
            if (!archiveRef.current) warnings.push(...(await loadCatalog()).warnings);
            const frames = await loadClockFrames();
            // From here a change of product lists its own scans (`setLiveClock`).
            liveSourceRef.current = 'noaa';
            if (!archiveRef.current) {
                setTimestamps(frames);
                setCurrentIndex(frames.length - 1);
                setDegradedReasons(warnings);
            }
            setError(null);
            setConnectionStatus('standalone');
        } catch (e) {
            console.warn('NOAA scans are unavailable without EdgeWARN Core', e);
            liveFramesRef.current = [];
            const unavailable = liveClockRef.current.kind === 'goes' ? GOES_UNAVAILABLE_REASON : MRMS_UNAVAILABLE_REASON;
            setError(`${CORE_AVAILABILITY_TEXT[await availability]}, and ${unavailable}.`);
            setConnectionStatus('offline');
        } finally {
            setLiveLoading(null);
        }
    }, [loadCatalog, loadClockFrames]);

    // Connect handler
    const handleConnect = useCallback(async (overrideApiUrl?: string) => {
        let finalApiUrl: string;
        try {
            finalApiUrl = normalizeEndpoint(overrideApiUrl ?? apiUrl);
        } catch (err) {
            setError((err as Error).message);
            setConnectionStatus('offline');
            return;
        }

        setApiUrl(finalApiUrl);

        setLoading(true);
        setError(null);
        if (!archiveRef.current) setDegradedReasons([]);
        setConnectionStatus('connecting');
        setLiveLoading('core');
        // The map needs these whether Core answers or not, so they load while it is asked. Whoever needs them next
        // (`loadCatalog`, the frame list, the layers) shares these requests.
        void loadBundledColormaps().catch(() => {});
        if (routeRunsWithoutCore(pathname)) warmLiveClock(liveClockRef.current);

        try {
            // Protocol validation
            if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
                if (finalApiUrl.toLowerCase().startsWith('http:')) {
                    throw new Error('Mixed Content: Cannot connect to an insecure HTTP API from an HTTPS page. Please use an HTTPS API URL.');
                }
            }

            apiRef.current = createEdgeWARNClient(finalApiUrl);

            const ts = fillTimelineGaps(await withTimeout(apiRef.current.fetchTimestamps(), CORE_CONNECT_TIMEOUT_MS, 'EdgeWARN Core did not answer in time'));
            // A Core with no frames yet (before its first storm snapshot) gives the timeline nothing to draw MRMS or
            // GOES at, so the interactive map runs on the product's own scans as it does when Core does not answer.
            if (ts.length === 0 && routeRunsWithoutCore(pathname)) {
                setIsConnected(false);
                await runWithoutCore('no-frames');
                return;
            }
            liveSourceRef.current = 'core';
            setCoreAvailability(null);
            // In archive mode the timeline is the archive's; EdgeWARN's list waits until LIVE.
            if (!archiveRef.current) {
                setTimestamps(ts);
                // The cursor opens on the newest frame together with the list. Setting it after the awaits below
                // overwrote a link's `t`, which is applied as soon as the list is in, so shared frames opened live.
                if (ts.length > 0) setCurrentIndex(ts.length - 1);
            }

            const serviceWarnings: string[] = [];
            if (!archiveRef.current) {
                try {
                    const { prods, initialLayers, warnings } = await loadCatalog();
                    if (!archiveRef.current) {
                        serviceWarnings.push(...warnings);

                        // Fetch timestamps for the visible products, and for the homepage map's product, which nothing else lists
                        const visibleProds = [...new Set([...Object.keys(initialLayers).filter(k => initialLayers[k].visible), ...prods.filter(p => p === DEFAULT_PRODUCT)])];

                        const tsPromises = visibleProds.map(async p => {
                            try {
                                const cursor = ts.at(-1) ? parseTimestampUTC(ts.at(-1)!) : null;
                                const productTs = !cursor ? [] : isMrmsProduct(p)
                                    ? await fetchMrmsTimelineNear(p, cursor)
                                    : isGoesS3Product(p) ? await fetchGoesBandTimelineNear(p, DEFAULT_GOES_SATELLITE, DEFAULT_GOES_SECTOR, cursor) : [];
                                return { p: isGoesS3Product(p) ? goesViewKey(p, DEFAULT_GOES_SATELLITE, DEFAULT_GOES_SECTOR) : p, ts: productTs };
                            } catch (e) {
                                console.warn(`Failed to update timestamps for ${p}`, e);
                                return null;
                            }
                        });

                        const results = await Promise.all(tsPromises);
                        if (!archiveRef.current) {
                            const failed = visibleProds.filter((p, index) => results[index] === null);
                            if (failed.some(isMrmsProduct)) serviceWarnings.push(MRMS_UNAVAILABLE_REASON);
                            if (failed.some((p) => !isMrmsProduct(p))) serviceWarnings.push('One or more radar products have no available timeline.');

                            setProductTimestamps(prev => {
                                const next = { ...prev };
                                results.forEach(r => {
                                    if (r) next[r.p] = Array.isArray(r.ts) ? r.ts.sort() : [];
                                });
                                return next;
                            });
                        }
                    }
                } catch (e) {
                    console.warn("EWMRS connection failed", e);
                    if (!archiveRef.current) {
                        serviceWarnings.push('Rendering catalog is unavailable. Radar and model layers are disabled.');
                        setProducts([]);
                        setActiveLayers({});
                    }
                }
            }

            setIsConnected(true);
            // In archive mode the archive owns the layers and warnings; establishing the client must not reset them.
            if (archiveRef.current) {
                setConnectionStatus('online');
            } else {
                setDegradedReasons(serviceWarnings);
                setConnectionStatus(serviceWarnings.length > 0 ? 'degraded' : 'online');
            }

            // Cache the successful endpoint
            touchEndpoint(finalApiUrl);
            saveEndpoint({
                name: generateEndpointName(finalApiUrl),
                apiUrl: finalApiUrl,
            });

        } catch (err) {
            let message = (err as Error).message;
            if (message === 'Failed to fetch' || message.includes('Network request failed')) {
                if (window.location.protocol === 'https:' && finalApiUrl.toLowerCase().startsWith('https:')) {
                    message = 'Network error. If using self-signed certificates, you may need to open the API URL in a new tab and accept the warning.';
                } else {
                    message = 'Network error. Please check if the API server is running and accessible.';
                }
            }
            setIsConnected(false);
            // With the network down, NOAA is out of reach too; the offline listener below takes it from here.
            if (routeRunsWithoutCore(pathname) && navigator.onLine !== false) {
                await runWithoutCore(probeCoreAvailability(finalApiUrl));
            } else {
                liveSourceRef.current = null;
                setError(message);
                setConnectionStatus('offline');
            }
        } finally {
            setLoading(false);
            setLiveLoading(null);
        }
    }, [apiUrl, loadCatalog, pathname, runWithoutCore]);

    // Only routes that consume Core/EWMRS data initialize the unified client.
    useEffect(() => {
        if (!routeUsesUnifiedApi(pathname) || connectionStatus !== 'idle') return;
        setIsAutoConnecting(true);
        handleConnect().finally(() => {
            setIsAutoConnecting(false);
        });
    }, [connectionStatus, handleConnect, pathname]);

    // The browser knows the moment the network drops; waiting for the next failed request left the map saying
    // "online" for about 10 s with every control live. Frames already loaded stay; the bar pauses (TimelineBar's
    // `offline`). When the network returns, the map reconnects by itself.
    const offlineByBrowserRef = useRef(false);
    useEffect(() => {
        const goOffline = () => {
            offlineByBrowserRef.current = true;
            setIsConnected(false);
            setConnectionStatus('offline');
            setError('You are offline. The map reconnects when the network is back.');
        };
        const goOnline = () => {
            if (!offlineByBrowserRef.current) return;
            offlineByBrowserRef.current = false;
            setError(null);
            void handleConnect();
        };
        // Opened offline: said once the first render is up, not in the middle of this effect.
        const opened = navigator.onLine === false ? window.setTimeout(goOffline, 0) : null;
        window.addEventListener('offline', goOffline);
        window.addEventListener('online', goOnline);
        return () => {
            if (opened !== null) window.clearTimeout(opened);
            window.removeEventListener('offline', goOffline);
            window.removeEventListener('online', goOnline);
        };
    }, [handleConnect]);

    // Keep-alive ping to prevent Nginx 5min timeout
    useEffect(() => {
        if (!isConnected || !apiRef.current) return;

        const PING_INTERVAL = 4 * 60 * 1000; // 4 minutes
        const interval = setInterval(() => {
            apiRef.current?.checkHealth()
                .then(() => {
                    setDegradedReasons(prev => {
                        const next = prev.filter(reason => reason !== HEALTH_WARNING);
                        if (next.length === 0) setConnectionStatus('online');
                        return next;
                    });
                })
                .catch(() => {
                    setConnectionStatus('degraded');
                    setDegradedReasons(prev => prev.includes(HEALTH_WARNING) ? prev : [...prev, HEALTH_WARNING]);
                });
        }, PING_INTERVAL);

        return () => clearInterval(interval);
    }, [isConnected]);

    const setServiceWarning = useCallback((reason: string, active: boolean) => {
        setDegradedReasons(prev => {
            if (active === prev.includes(reason)) return prev;
            const next = active ? [...prev, reason] : prev.filter(r => r !== reason);
            setConnectionStatus(status => (status === 'offline' || status === 'idle' || status === 'connecting' || status === 'standalone')
                ? status : (next.length > 0 ? 'degraded' : 'online'));
            return next;
        });
    }, []);

    return {
        apiUrl,
        isConnected,
        connectionStatus,
        degradedReasons,
        isAutoConnecting,
        loading,
        error,
        coreAvailability,
        liveLoading,
        fetchLiveFrames,
        setLiveClock,
        apiRef,
        timestamps,
        setTimestamps,
        products,
        activeLayers,
        setActiveLayers,
        productTimestamps,
        setProductTimestamps,
        colormaps,
        currentIndex,
        setCurrentIndex,
        isFlashing,
        setIsFlashing,
        handleConnect,
        setServiceWarning,
        archive,
        enterArchive,
        exitArchive,
    };
}
