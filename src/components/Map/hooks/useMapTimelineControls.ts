'use client';

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { LayerState } from '@/types';
import type { AppSettings } from '@/hooks/useSettings';
import { debugLog } from '@/utils/helpers/debug';
import { dropLiveListings } from '@/utils/helpers/listingFetch';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import { fetchMrmsTimelineFor, isMrmsProduct, MRMS_UNAVAILABLE_REASON } from '../layers/mrms/mrmsSource';
import { nextPlaybackIndex } from '../ui/mobile/timeline';
import { fetchGoesBandTimelineFor, GOES_UNAVAILABLE_REASON, isGoesS3Product } from '../layers/goes/goesSource';
import { goesViewKey } from '../layers/goes/goesView';
import { DEFAULT_GOES_SATELLITE, type GoesSatellite } from '@/config/goes';
import { DEFAULT_GOES_SECTOR, type GoesSectorId } from '@edgewarn/web-utils/goes';
import { MODEL_FORECAST_DWELL_MULTIPLIER } from '@/config/models';
import { useShortcuts } from '../keyboard/useShortcuts';

/** How often a queued forward step checks whether the current frame has finished updating. */
const STEP_CHECK_MS = 50;

/** Every speed setting plays this many times faster than its stored interval. */
const PLAYBACK_SPEEDUP = 5;

interface UseMapTimelineControlsProps {
    /**
     * The newest live frames, ready for the timeline: EdgeWARN Core's list with its gaps filled, or the latest scans
     * of the product on the map when it runs without Core. Asked every 30 s while live.
     */
    fetchLiveFrames?: () => Promise<string[]>;
    isConnected: boolean;
    /** Observed (EdgeWARN) frames. Forecast hours, when shown, follow them on the timeline. */
    timestamps: string[];
    /**
     * Frames playback and stepping can reach: the observed ones plus published forecast hours.
     * Defaults to the observed frames.
     */
    playableCount?: number;
    currentIndex: number;
    setTimestamps: Dispatch<SetStateAction<string[]>>;
    productTimestamps: Record<string, string[]>;
    setProductTimestamps: Dispatch<SetStateAction<Record<string, string[]>>>;
    activeLayers: Record<string, LayerState>;
    setCurrentIndex: Dispatch<SetStateAction<number>>;
    setIsFlashing: (flashing: boolean) => void;
    settings: Pick<AppSettings, 'autoSnapToLatest' | 'playbackSpeed'>;
    isPlaying: boolean;
    setIsPlaying: Dispatch<SetStateAction<boolean>>;
    /** Satellite and sector GOES bands are listed for; their timelines live under `goesViewKey`. */
    goesSatellite?: GoesSatellite;
    goesSector?: GoesSectorId;
    setServiceWarning?: (reason: string, active: boolean) => void;
    /** Every layer has finished updating the frame on screen. Playback and stepping forward wait for it. */
    currentFrameReady?: boolean;
    /** Play was pressed and frames are loading; treated like playback when new frames arrive. */
    isBuffering?: boolean;
    /** How much longer to hold a forecast step than an observed frame. */
    forecastDwell?: number;
    /**
     * The same for one timeline index, when steps are not evenly spaced (a step after a longer gap is held
     * longer). Used for forecast steps instead of `forecastDwell`; read at each step, so it can change mid-playback.
     */
    forecastDwellAt?: (index: number) => number;
    /** EdgeWARN's own frames. They differ from `timestamps` in radar mode, where the timeline is NEXRAD volumes. */
    edgewarnTimestamps?: string[];
    /** The timeline is NEXRAD volumes: a new EdgeWARN frame does not move the cursor. */
    volumeMode?: boolean;
    /** Timeline frames playback passes over without a dwell (missing volumes). */
    skipIndices?: ReadonlySet<number>;
    /** Ask for new live frames every 30 s. Off in archive mode, where the timeline is not the live one. */
    pollEdgewarn?: boolean;
    /** Archive mode: what N does instead of going to the newest frame (leave the archive). */
    backToLive?: () => void;
}

export function useMapTimelineControls({
    fetchLiveFrames,
    isConnected,
    timestamps,
    playableCount: playableCountProp,
    currentIndex,
    setTimestamps,
    setProductTimestamps,
    activeLayers,
    setCurrentIndex,
    setIsFlashing,
    settings,
    isPlaying,
    setIsPlaying,
    goesSatellite = DEFAULT_GOES_SATELLITE,
    goesSector = DEFAULT_GOES_SECTOR,
    setServiceWarning,
    currentFrameReady = true,
    isBuffering = false,
    forecastDwell = MODEL_FORECAST_DWELL_MULTIPLIER,
    forecastDwellAt,
    edgewarnTimestamps,
    volumeMode = false,
    skipIndices,
    pollEdgewarn = true,
    backToLive,
}: UseMapTimelineControlsProps) {
    const [noaaRefresh, setNoaaRefresh] = useState(0);
    // The scans each layer lists follow the timeline's frames, not the cursor, so playback never waits on a listing.
    const timelineKey = timestamps.join(',');
    const hasFrames = timestamps.length > 0;
    // The listing key whose scan lists have all come back (or failed). The key now being listed differs until then.
    const [listedKey, setListedKey] = useState<string | null>(null);
    const visibleNoaaKey = JSON.stringify(Object.keys(activeLayers).filter((id) => activeLayers[id].visible && (isMrmsProduct(id) || isGoesS3Product(id))).sort());
    const listingKey = `${timelineKey}|${visibleNoaaKey}|${goesSatellite}|${goesSector}|${noaaRefresh}`;
    /** The visible NOAA layers are still listing the scans for this timeline. */
    const listing = isConnected && hasFrames && visibleNoaaKey !== '[]' && listedKey !== listingKey;
    const timestampsRef = useRef(timestamps);
    const edgewarnRef = useRef(edgewarnTimestamps ?? timestamps);
    const volumeModeRef = useRef(volumeMode);
    const skipRef = useRef(skipIndices);
    const dwellAtRef = useRef(forecastDwellAt);
    const playableCount = playableCountProp ?? timestamps.length;
    const playableCountRef = useRef(playableCount);
    const isRefreshingRef = useRef(false);
    const currentIndexRef = useRef(currentIndex);
    const dwellRef = useRef(0);
    const setServiceWarningRef = useRef(setServiceWarning);
    // The frame index that has finished updating (-1 while the current one is still updating).
    // Tied to an index so readiness left over from the previous frame never counts for the next.
    const readyIndexRef = useRef(currentFrameReady ? currentIndex : -1);
    // New frames arriving mid-playback must not move the cursor or restart the loop.
    const busyPlayingRef = useRef(isPlaying || isBuffering);
    useEffect(() => { busyPlayingRef.current = isPlaying || isBuffering; }, [isPlaying, isBuffering]);
    // The frame a forward step was asked from; the step runs once that frame has finished updating.
    const [stepFrom, setStepFrom] = useState<number | null>(null);
    const stepQueued = stepFrom !== null;
    useEffect(() => { readyIndexRef.current = currentFrameReady ? currentIndex : -1; }, [currentFrameReady, currentIndex]);

    useEffect(() => { timestampsRef.current = timestamps; }, [timestamps]);
    useEffect(() => { edgewarnRef.current = edgewarnTimestamps ?? timestamps; }, [edgewarnTimestamps, timestamps]);
    useEffect(() => { volumeModeRef.current = volumeMode; }, [volumeMode]);
    useEffect(() => { skipRef.current = skipIndices; }, [skipIndices]);
    useEffect(() => { dwellAtRef.current = forecastDwellAt; }, [forecastDwellAt]);
    useEffect(() => { playableCountRef.current = playableCount; }, [playableCount]);
    useEffect(() => { currentIndexRef.current = currentIndex; }, [currentIndex]);
    useEffect(() => { setServiceWarningRef.current = setServiceWarning; }, [setServiceWarning]);

    useEffect(() => {
        if (!pollEdgewarn || !isConnected || !fetchLiveFrames) return;

        const interval = setInterval(async () => {
            // Skip this tick if the previous refresh hasn't finished — otherwise
            // a slow product (>30s) overlaps the next tick and they pile up.
            if (isRefreshingRef.current) {
                debugLog('Timeline', 'Skipping refresh tick — previous still in flight');
                return;
            }
            isRefreshingRef.current = true;
            // Scan lists only re-list on this timer when stopped. During playback a re-list could
            // re-pick an older frame's scan and stall on it; new frames still re-list with the timeline.
            if (!busyPlayingRef.current) setNoaaRefresh((value) => value + 1);

            let hasGlobalUpdate = false;

            try {
                const latestTimestamps = await fetchLiveFrames();
                if (latestTimestamps.length > 0) {
                    // Already the timeline's frames: Core's with their gaps filled, or the shown product's own scans.
                    const sortedLatest = [...latestTimestamps].sort();
                    const sortedPrev = [...edgewarnRef.current].sort();

                    const isNew = sortedLatest.length !== sortedPrev.length ||
                        sortedLatest[sortedLatest.length - 1] !== sortedPrev[sortedPrev.length - 1];

                    if (isNew) {
                        debugLog('Timeline', 'New live frames detected:', sortedLatest[sortedLatest.length - 1]);
                        // The layers list again for these frames; a listing from just before would lack the new scan.
                        dropLiveListings();
                        // Keep the cursor on the same time when old frames drop off the front of the list.
                        const shownTs = timestampsRef.current[currentIndexRef.current];
                        const kept = shownTs && !volumeModeRef.current ? sortedLatest.indexOf(shownTs) : -1;
                        setTimestamps(sortedLatest);
                        if (kept >= 0 && kept !== currentIndexRef.current) {
                            currentIndexRef.current = kept;
                            setCurrentIndex(kept);
                        }
                        hasGlobalUpdate = true;
                    }
                }
            } catch (err) {
                const errorMessage = (err as Error).message;
                if (!errorMessage.includes('Failed to fetch') && !errorMessage.includes('Failed to connect')) {
                    console.warn('Auto-refresh of live frames failed:', errorMessage);
                }
            }

            if (hasGlobalUpdate && !volumeModeRef.current) {
                debugLog('Timeline', 'Global update detected, flashing and scrolling to latest');
                setIsFlashing(true);
                setTimeout(() => setIsFlashing(false), 1000);
                // Moving the cursor to the new frame is done where the timeline is re-anchored
                // (InteractiveMap), which would otherwise pull it back to the old time.
            }

            isRefreshingRef.current = false;
        }, 30000);

        return () => clearInterval(interval);
    }, [
        fetchLiveFrames,
        isConnected,
        setCurrentIndex,
        setIsFlashing,
        setProductTimestamps,
        setTimestamps,
        settings.autoSnapToLatest,
        pollEdgewarn,
    ]);

    useEffect(() => {
        if (!isConnected) return;
        const times = timelineKey
            .split(',')
            .map((ts) => parseTimestampUTC(ts))
            .filter((date): date is Date => date !== null && Number.isFinite(date.getTime()));
        if (times.length === 0) return;
        const controller = new AbortController();
        const visible = JSON.parse(visibleNoaaKey) as string[];
        // Parallel listings share one lifetime. A new timeline, a satellite or sector change or hiding a product
        // cancels the old listing before it can replace the current one or the GOES registry.
        const settled = () => { if (!controller.signal.aborted) setListedKey(listingKey); };
        void Promise.all(visible.map(async (product) => {
            const goes = isGoesS3Product(product);
            const key = goes ? goesViewKey(product, goesSatellite, goesSector) : product;
            const reason = goes ? GOES_UNAVAILABLE_REASON : MRMS_UNAVAILABLE_REASON;
            try {
                const opts = { signal: controller.signal };
                const frames = goes
                    ? await fetchGoesBandTimelineFor(product, goesSatellite, goesSector, times, opts)
                    : await fetchMrmsTimelineFor(product, times, opts);
                if (controller.signal.aborted) return;
                setProductTimestamps((previous) => ({ ...previous, [key]: frames }));
                setServiceWarningRef.current?.(reason, false);
            } catch (error) {
                if (controller.signal.aborted) return;
                setServiceWarningRef.current?.(reason, true);
                console.warn('Failed to list NOAA frames for the timeline:', product, error);
            }
        })).then(settled);
        return () => controller.abort();
    }, [isConnected, timelineKey, visibleNoaaKey, goesSatellite, goesSector, listingKey, setProductTimestamps]);

    useEffect(() => {
        if (!isPlaying || !hasFrames || !isConnected) return;
        const frameMs = settings.playbackSpeed / PLAYBACK_SPEEDUP;
        dwellRef.current = 0;
        // Each step lasts frameMs from when it was taken, overlapping the time the layers need to
        // update it, so a step costs max(frameMs, update time) rather than their sum. A frame is
        // always on screen for at least one drawn frame, so nothing is skipped at high speed.
        let stepAt = performance.now();
        let readyAt: number | null = null;
        let readyIndex = -1;
        let raf = 0;
        // Loop on animation frames: advance, hold on the latest frame for a few steps, then wrap to the first.
        const tick = (now: number) => {
            raf = window.requestAnimationFrame(tick);
            const index = currentIndexRef.current;
            if (readyIndexRef.current !== index) return;
            if (readyIndex !== index || readyAt === null) { readyIndex = index; readyAt = now; return; }
            // Forecast steps are far longer apart than the 2-minute observed frames, so each is held
            // longer; `forecastDwell` scales that with the model's own step spacing.
            const hold = skipRef.current?.has(index) ? 0
                : index >= timestampsRef.current.length ? frameMs * (dwellAtRef.current?.(index) ?? forecastDwell) : frameMs;
            if (now - stepAt < hold) return;
            // Read the length at each step so new frames join the loop without restarting it.
            const next = nextPlaybackIndex(index, playableCountRef.current, dwellRef.current);
            dwellRef.current = next.dwell;
            stepAt = now;
            if (next.index === index) return;
            readyAt = null;
            currentIndexRef.current = next.index;
            setCurrentIndex(next.index);
        };
        raf = window.requestAnimationFrame(tick);
        return () => window.cancelAnimationFrame(raf);
    }, [isPlaying, hasFrames, isConnected, setCurrentIndex, settings.playbackSpeed, forecastDwell]);

    // Checked on a short timer like the playback loop. Moving the cursor any other way drops the request.
    useEffect(() => {
        if (stepFrom === null) return;
        const interval = setInterval(() => {
            if (currentIndexRef.current !== stepFrom) return setStepFrom(null);
            if (readyIndexRef.current !== stepFrom) return;
            setStepFrom(null);
            setCurrentIndex(Math.min(playableCountRef.current - 1, stepFrom + 1));
        }, STEP_CHECK_MS);
        return () => clearInterval(interval);
    }, [stepFrom, setCurrentIndex]);

    /** Step one frame forward once every layer has finished updating the current one. */
    const stepForward = useCallback(() => {
        setIsPlaying(false);
        setStepFrom(currentIndexRef.current);
    }, [setIsPlaying]);

    // Arrows and N live here, so the timeline slider and the page never both act on them.
    // Space is registered by MapLayout (it owns togglePlay); Esc is handled by the floating window layer and the drag capture.
    useShortcuts({
        'timeline.back': () => {
            if (!isConnected || timestamps.length === 0) return false;
            setIsPlaying(false);
            setCurrentIndex(prev => Math.max(0, prev - 1));
        },
        'timeline.forward': () => {
            if (!isConnected || timestamps.length === 0 || currentIndexRef.current >= playableCountRef.current - 1) return false;
            stepForward();
        },
        'timeline.now': () => {
            // Archive mode has no NOW of its own: N goes back to the live feed.
            if (backToLive) { backToLive(); return; }
            // Back to now: the newest observed frame.
            if (!isConnected || timestamps.length === 0) return false;
            setIsPlaying(false);
            setCurrentIndex(timestamps.length - 1);
        },
    });

    return { stepForward, stepQueued, listing };
}
