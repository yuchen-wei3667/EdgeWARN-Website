'use client';

import { useCallback, useMemo, useState } from 'react';
import type { LayerState } from '@/types';
import { timeOf } from '../ui/timeline/timelineModel';
import { getGoesBand, getGoesSector, channelOf, type GoesSectorId, getGoesComposite } from '@edgewarn/web-utils/goes';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { isMrmsProduct, mrmsLabel, MRMS_MAX_FRAME_GAP_MS, pickMrmsFrame } from '../layers/mrms/mrmsSource';
import { isGoesS3Product, pickGoesFrame } from '../layers/goes/goesSource';
import { goesViewKey } from '../layers/goes/goesView';
import type { GoesSatellite } from '@/config/goes';



export type FrameStatus = 'ready' | 'partial' | 'pending';

export interface TimelineLamp {
    id: string;
    label: string;
    ready: boolean;
}

interface Source {
    id: string;
    label: string;
    /** Whether this source has data for the frame at `time` (ms). Live sources ignore the time. */
    has: (time: number, ts: string) => boolean;
    timeIndexed: boolean;
    /** Playback waits for this source. Off for products too large to load ahead. */
    gates: boolean;
    /** Radar and model: whether the layer is drawing the data picked for this frame. */
    shows?: (ts: string) => boolean;
    /** Has data for forecast frames (after the newest observed one). Only model layers do. */
    forecast?: boolean;
    /** Something is drawable but not final (S reflectivity waiting for the Doppler cut). */
    partial?: (ts: string) => boolean;
}

/** The NEXRAD station layer's per-volume state in radar mode; timeline frames are volume ids. */
export interface NexradFrameSource {
    label: string;
    /** Final data is on the GPU (or the volume is missing, so there is nothing to wait for). */
    has: (ts: string) => boolean;
    /** Drawable but still provisional. */
    partial: (ts: string) => boolean;
    shows: (ts: string) => boolean;
}

/** The model layer's per-frame state, for frames observed and forecast. */
export interface ModelFrameSource {
    label: string;
    has: (ts: string) => boolean;
    shows: (ts: string) => boolean;
}

/** Scan times (ms) that reached the screen, per `productTimestamps` key; storm cells under 'cells'. */
export type FrameLoadLog = ReadonlyMap<string, readonly number[]>;

/** Collects which frames each time-based layer has delivered. Feed its callbacks to the layer hooks. */
export function useFrameLoadLog() {
    const [loaded, setLoaded] = useState<ReadonlyMap<string, readonly number[]>>(() => new Map());

    const record = useCallback((key: string, timestamp: string) => {
        const time = timeOf(timestamp);
        if (time === null) return;
        setLoaded((previous) => {
            const times = previous.get(key) ?? [];
            if (times.includes(time)) return previous;
            return new Map(previous).set(key, [...times, time]);
        });
    }, []);

    const recordRadarFrame = useCallback((frameKey: string, timestamp: string) => record(frameKey, timestamp), [record]);
    const recordCellFrame = useCallback((timestamp: string) => record('cells', timestamp), [record]);
    return { log: loaded, recordRadarFrame, recordCellFrame };
}

interface Props {
    log: FrameLoadLog;
    timestamps: string[];
    currentIndex: number;
    activeLayers: Record<string, LayerState>;
    /** Listed scans per `productTimestamps` key: one per timeline frame. */
    productTimestamps: Record<string, string[]>;
    /** The frame each drawn radar layer shows, per `productTimestamps` key (null before its first). */
    shownFrames: Record<string, string | null>;
    goesSatellite: GoesSatellite;
    goesSector: GoesSectorId;
    showStormCells: boolean;
    showNWSAlerts: boolean;
    alertsLoading: boolean;
    /** The active model field, if one is on. */
    model: ModelFrameSource | null;
    /** The model field on the split view's second map, if it shows one. */
    splitModel?: ModelFrameSource | null;
    /** The NEXRAD station layer, in radar mode. */
    nexrad?: NexradFrameSource | null;
    /** The EdgeWARN frame whose cells go with a timeline frame, or null when none is near (radar mode). */
    cellFrameFor?: (ts: string) => string | null;
    /** Newest observed frame (ms). Frames after it are forecast hours, where only model layers apply. */
    observedEndMs: number | null;
}

function radarLabel(product: string): string {
    if (isMrmsProduct(product)) return mrmsLabel(product) ?? product;
    const composite = getGoesComposite(product);
    if (composite) return composite.label;
    const band = getGoesBand(product);
    return band ? `GOES ${channelOf(band)}` : product;
}

/**
 * Which visible layers have data for each timeline frame. Radar scans, storm cells and the model are
 * tracked per frame as they arrive; alerts are live and only report whether they have finished loading.
 * In forecast frames only the model counts: observation layers have nothing to show there.
 */
export function useTimelineFrameStatus({
    log,
    timestamps,
    currentIndex,
    activeLayers,
    productTimestamps,
    shownFrames,
    goesSatellite,
    goesSector,
    showStormCells,
    showNWSAlerts,
    alertsLoading,
    model,
    splitModel = null,
    nexrad = null,
    cellFrameFor,
    observedEndMs,
}: Props) {
    const sources = useMemo<Source[]>(() => {
        const loaded = log;
        // A frame has a layer's data once the scan playback shows for it has loaded. With no scan
        // near that time there is nothing to wait for; with no listing yet, it is still pending.
        const scanLoaded = (key: string, maxGap: number) => {
            const listed = (productTimestamps[key] ?? []).map(timeOf).filter((t): t is number => t !== null);
            const done = new Set(loaded.get(key) ?? []);
            return (time: number) => {
                if (listed.length === 0) return false;
                let best: number | null = null;
                for (const t of listed) if (Math.abs(t - time) <= maxGap && (best === null || Math.abs(t - time) < Math.abs(best - time))) best = t;
                return best === null || done.has(best);
            };
        };

        const list: Source[] = Object.entries(activeLayers)
            .filter(([product, state]) => state.visible && (isMrmsProduct(product) || isGoesS3Product(product)))
            .map(([product]) => {
                const mrms = isMrmsProduct(product);
                const key = mrms ? product : goesViewKey(product, goesSatellite, goesSector);
                const maxGap = mrms ? MRMS_MAX_FRAME_GAP_MS : getGoesSector(goesSector).cadenceMin * 60_000;
                // Heavy MRMS products are never prefetched, so playback cannot wait on them.
                const gates = !(mrms && getMrmsProduct(product)?.heavy);
                const pick = mrms ? pickMrmsFrame : pickGoesFrame;
                // A layer that is not drawing (not in shownFrames) has nothing on screen to wait for.
                const shows = (ts: string) => !(key in shownFrames) || shownFrames[key] === pick(ts, productTimestamps[key] ?? []);
                return { id: key, label: radarLabel(product), has: scanLoaded(key, maxGap), timeIndexed: true, gates, shows };
            });
        if (nexrad) list.push({ id: 'nexrad', label: nexrad.label, has: (_time, ts) => nexrad.has(ts), timeIndexed: true, gates: true, shows: nexrad.shows, partial: nexrad.partial });
        if (showStormCells) {
            list.push({
                id: 'cells',
                label: 'Storm cells',
                has: (time, ts) => {
                    // With no EdgeWARN frame near this step there are no cells to wait for.
                    const frame = cellFrameFor ? cellFrameFor(ts) : ts;
                    if (frame === null) return true;
                    return (loaded.get('cells') ?? []).includes(cellFrameFor ? timeOf(frame) ?? time : time);
                },
                timeIndexed: true,
                gates: true,
            });
        }
        if (showNWSAlerts) list.push({ id: 'alerts', label: 'Alerts', has: () => !alertsLoading, timeIndexed: false, gates: true });
        for (const [id, source] of [['model', model], ['split-model', splitModel]] as const) {
            if (source) list.push({ id, label: source.label, has: (_time, ts) => source.has(ts), timeIndexed: true, gates: true, shows: source.shows, forecast: true });
        }
        return list;
    }, [log, activeLayers, productTimestamps, shownFrames, goesSatellite, goesSector, showStormCells, showNWSAlerts, alertsLoading, model, splitModel, nexrad, cellFrameFor]);

    /** Sources that apply to a frame: all of them for observed frames, model layers for forecast ones. */
    const applies = useMemo(() => (time: number | null) => {
        const forecast = time !== null && observedEndMs !== null && time > observedEndMs;
        return forecast ? sources.filter((s) => s.forecast) : sources;
    }, [sources, observedEndMs]);

    const frameStatus = useMemo<FrameStatus[]>(() => {
        return timestamps.map((ts) => {
            const time = timeOf(ts);
            const timed = applies(time).filter((s) => s.timeIndexed && s.gates);
            if (time === null || timed.length === 0) return 'ready';
            const count = timed.filter((s) => s.has(time, ts)).length;
            const drawable = timed.some((s) => !s.has(time, ts) && s.partial?.(ts));
            return count === timed.length ? 'ready' : count > 0 || drawable ? 'partial' : 'pending';
        });
    }, [applies, timestamps]);

    const lamps = useMemo<TimelineLamp[]>(() => {
        const ts = timestamps[currentIndex] ?? '';
        const time = timeOf(ts);
        return applies(time).map((s) => ({ id: s.id, label: s.label, ready: time !== null && s.has(time, ts) }));
    }, [applies, timestamps, currentIndex]);

    // Playback may start once every frame has every gating layer, and the live layers have loaded.
    const { framesReady, readyToPlay } = useMemo(() => {
        const framesReady = timestamps.filter((ts) => {
            const time = timeOf(ts);
            return time === null || applies(time).every((s) => !s.gates || !s.timeIndexed || s.has(time, ts));
        }).length;
        const liveReady = sources.every((s) => !s.gates || s.timeIndexed || s.has(0, ''));
        return { framesReady, readyToPlay: liveReady && framesReady === timestamps.length };
    }, [applies, sources, timestamps]);

    // Every gating layer has finished updating the frame on screen: its data is in, and each radar
    // and model layer is drawing this frame's data (preloaded data alone does not mean it is on screen).
    const currentFrameReady = useMemo(() => {
        const ts = timestamps[currentIndex] ?? '';
        const time = timeOf(ts);
        return time !== null && applies(time).every((s) => !s.gates || (s.has(time, ts) && (s.shows?.(ts) ?? true)));
    }, [applies, timestamps, currentIndex]);

    return { frameStatus, lamps, framesReady, readyToPlay, currentFrameReady };
}
