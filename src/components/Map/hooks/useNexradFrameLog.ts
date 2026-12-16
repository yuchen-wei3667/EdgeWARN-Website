'use client';

import { useCallback, useMemo, useState } from 'react';
import type { ElevationSummary } from '@/utils/nexrad/protocol';
import { scanTimeKey } from '@/utils/nexrad/scans';
import type { KnownScanTime, NexradVolumeVcp } from '@/utils/nexrad/scans';

interface NexradLoadedFrame {
    elevationId: number;
    /** S reflectivity waiting for its Doppler cut. */
    provisional: boolean;
    /** The volume ended without the Doppler cut: S stays as the final data. */
    incomplete: boolean;
}

export interface NexradReceiving {
    volumeId: string;
    elevationId: number;
    angle: number;
    /** 0..1 swept in the current cut. */
    fraction: number;
}

interface NexradFrameLog {
    /** Frames on the GPU for the requested product and angle, by scan key (`scanKeyOf`). */
    frames: ReadonlyMap<string, NexradLoadedFrame>;
    /** The scan the layer is drawing. */
    shown: { scanKey: string; provisional: boolean } | null;
    /** Each volume's unified elevations once its VCP has been read. */
    vcps: Readonly<Record<string, NexradVolumeVcp>>;
    /** Scan start times learned from decoded cuts and Level III products, by `scanTimeKey`. */
    times: Readonly<Record<string, KnownScanTime>>;
    receiving: NexradReceiving | null;
}

const EMPTY_NEXRAD_LOG: NexradFrameLog = { frames: new Map(), shown: null, vcps: {}, times: {}, receiving: null };

export interface NexradLogRecorder {
    frame(scanKey: string, info: { elevationId: number; provisional: boolean }): void;
    incomplete(scanKey: string): void;
    shown(scanKey: string, provisional: boolean): void;
    vcp(volumeId: string, vcp: number, elevations: ElevationSummary[]): void;
    time(volumeId: string, elevationId: number, time: KnownScanTime): void;
    receiving(info: NexradReceiving | null): void;
}

const sameVcp = (held: NexradVolumeVcp | undefined, vcp: number, elevations: ElevationSummary[]) => !!held && held.vcp === vcp
    && held.elevations.length === elevations.length
    && held.elevations.every((e, i) => e.id === elevations[i].id && e.startMs === elevations[i].startMs && e.moments.length === elevations[i].moments.length);

/** Whether the frame counts as loaded for playback: final, or an S fallback that will never get its D. */
export const isFrameFinal = (frame: NexradLoadedFrame | undefined): boolean => !!frame && (!frame.provisional || frame.incomplete);

/**
 * Whether playback can count the frame as loaded. Final data always counts; so does an S fallback that will never
 * get its D. Provisional S counts only while the volume is still arriving, so a live volume never holds playback.
 */
export const isFrameReadyForPlayback = (frame: NexradLoadedFrame | undefined, volumeComplete: boolean): boolean =>
    !!frame && (isFrameFinal(frame) || !volumeComplete);

/**
 * What the NEXRAD layer reports, for the timeline. Frames, the shown scan and the receiving state belong to one
 * `scope` (station, product and angle) and are dropped when it changes; VCPs and scan times belong to their volume and stay.
 */
export function useNexradFrameLog(scope: string | null) {
    const [state, setState] = useState<{ scope: string | null; frames: Map<string, NexradLoadedFrame>; shown: NexradFrameLog['shown']; receiving: NexradReceiving | null }>(
        { scope: null, frames: new Map(), shown: null, receiving: null },
    );
    const [vcps, setVcps] = useState<Record<string, NexradVolumeVcp>>({});
    const [times, setTimes] = useState<Record<string, KnownScanTime>>({});

    const update = useCallback((forScope: string | null, change: (s: typeof state) => typeof state) => {
        setState((s) => change(s.scope === forScope ? s : { scope: forScope, frames: new Map(), shown: null, receiving: null }));
    }, []);

    const recorder = useMemo<NexradLogRecorder>(() => ({
        frame: (scanKey, info) => update(scope, (s) => {
            const held = s.frames.get(scanKey);
            if (held && held.elevationId === info.elevationId && held.provisional === info.provisional) return s;
            return { ...s, frames: new Map(s.frames).set(scanKey, { ...info, incomplete: false }) };
        }),
        incomplete: (scanKey) => update(scope, (s) => {
            const held = s.frames.get(scanKey);
            if (!held || held.incomplete) return s;
            return { ...s, frames: new Map(s.frames).set(scanKey, { ...held, incomplete: true }) };
        }),
        shown: (scanKey, provisional) => update(scope, (s) => (s.shown?.scanKey === scanKey && s.shown.provisional === provisional ? s : { ...s, shown: { scanKey, provisional } })),
        // The newest list wins: a volume read from its chunks while live is read from Level III once finished (4 tilts).
        vcp: (volumeId, vcp, elevations) => setVcps((v) => (sameVcp(v[volumeId], vcp, elevations) ? v : { ...v, [volumeId]: { vcp, elevations } })),
        time: (volumeId, elevationId, time) => setTimes((t) => {
            const key = scanTimeKey(volumeId, elevationId);
            const held = t[key];
            return held && held.ms === time.ms && held.source === time.source ? t : { ...t, [key]: time };
        }),
        receiving: (info) => update(scope, (s) => ({ ...s, receiving: info })),
    }), [scope, update]);

    const log = useMemo<NexradFrameLog>(() => (
        state.scope === scope ? { frames: state.frames, shown: state.shown, vcps, times, receiving: state.receiving } : { ...EMPTY_NEXRAD_LOG, vcps, times }
    ), [scope, state, vcps, times]);

    return { log, recorder };
}
