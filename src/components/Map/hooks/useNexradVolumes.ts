'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    NEXRAD_ARCHIVE_RELIST_MS, NEXRAD_CHUNK_POLL_BACKOFF_MS, NEXRAD_CHUNK_POLL_MS, NEXRAD_EMPTY_POLLS_BEFORE_BACKOFF,
} from '@/config/nexrad';
import { listNexradVolumes, pollLiveVolumes } from '@edgewarn/web-utils/nexrad/feed';
import { listNexradWindow } from '@/utils/nexrad/archiveVolumes';
import { isTdwrSite } from '@/utils/nexrad/tdwr';
import { isTdwrVolume, listTdwrVolumes, listTdwrWindow } from '@/utils/nexrad/tdwrVolumes';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';

export type NexradVolumesStatus = 'idle' | 'loading' | 'ready' | 'error';

interface NexradVolumesState {
    volumes: NexradVolume[];
    status: NexradVolumesStatus;
    newestChunkId: number | null;
    refresh: () => void;
}

const sameList = (a: NexradVolume[], b: NexradVolume[]) =>
    a.length === b.length && a.every((v, i) => v.id === b[i].id && v.source === b[i].source && v.complete === b[i].complete
        && (v.chunks?.length ?? 0) === (b[i].chunks?.length ?? 0) && (v.repeats?.length ?? 0) === (b[i].repeats?.length ?? 0)
        && sweepCount(v) === sweepCount(b[i]));
/** Sweeps a TDWR volume has so far: the newest one gains them while the radar is still scanning it. */
const sweepCount = (v: NexradVolume) => (isTdwrVolume(v) ? v.tilts.reduce((sum, tilt) => sum + tilt.sweeps.length, 0) : 0);

/** The volumes of a station now, or in a past window, from whichever network it belongs to. */
async function listVolumes(siteId: string, count: number, window: { fromMs: number; toMs: number } | null, signal: AbortSignal): Promise<Pick<Result, 'volumes' | 'newestChunkId'>> {
    const tdwr = isTdwrSite(siteId);
    if (window) return { volumes: await (tdwr ? listTdwrWindow : listNexradWindow)(siteId, window.fromMs, window.toMs, { signal }), newestChunkId: null };
    if (tdwr) return { volumes: await listTdwrVolumes(siteId, new Date(), count, { signal }), newestChunkId: null };
    return listNexradVolumes(siteId, new Date(), count, { signal });
}

interface Result {
    /** The station and window the volumes were listed for (`useNexradVolumes` scope). */
    siteId: string;
    volumes: NexradVolume[];
    newestChunkId: number | null;
    status: 'ready' | 'error';
}

/**
 * Volumes of one station: Level III and archive days plus the chunk ring, or a TDWR's Level III sweeps. Re-lists every minute while the tab is visible.
 * With an `archiveWindow` (archive mode) the station's volumes in that past window are listed once: they do not change.
 */
export function useNexradVolumes(siteId: string | null, count: number, paused = false, archiveWindow: { fromMs: number; toMs: number } | null = null): NexradVolumesState {
    const fromMs = archiveWindow?.fromMs ?? null;
    const toMs = archiveWindow?.toMs ?? null;
    // A result belongs to one station and one window: a live list never shows for a past window, or the other way round.
    const scope = siteId ? `${siteId}|${fromMs ?? ''}|${toMs ?? ''}` : null;
    const [result, setResult] = useState<Result | null>(null);
    const [tick, setTick] = useState(0);
    const abortRef = useRef<AbortController | null>(null);
    // While playing, the timeline holds still: a re-list could change the frames being looped.
    const pausedRef = useRef(paused);
    useEffect(() => { pausedRef.current = paused; }, [paused]);

    useEffect(() => {
        if (!siteId) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let refreshedOnce = false;
        const run = async () => {
            if (document.visibilityState === 'hidden' || (pausedRef.current && refreshedOnce)) {
                timer = setTimeout(run, NEXRAD_ARCHIVE_RELIST_MS);
                return;
            }
            abortRef.current?.abort();
            const controller = new AbortController();
            abortRef.current = controller;
            refreshedOnce = true;
            try {
                const listed = await listVolumes(siteId, count, fromMs !== null && toMs !== null ? { fromMs, toMs } : null, controller.signal);
                if (cancelled) return;
                setResult((prev) => (prev && prev.siteId === scope && prev.status === 'ready' && sameList(prev.volumes, listed.volumes)
                    ? prev
                    : { siteId: scope as string, volumes: listed.volumes, newestChunkId: listed.newestChunkId, status: 'ready' }));
            } catch {
                if (!cancelled && !controller.signal.aborted) {
                    setResult((prev) => (prev && prev.siteId === scope && prev.status === 'ready' ? prev : { siteId: scope as string, volumes: [], newestChunkId: null, status: 'error' }));
                }
            }
            // A past window is listed once.
            if (!cancelled && fromMs === null) timer = setTimeout(run, NEXRAD_ARCHIVE_RELIST_MS);
        };
        void run();
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
            abortRef.current?.abort();
        };
    }, [siteId, count, tick, fromMs, toMs, scope]);

    const current = siteId && result?.siteId === scope ? result : null;

    // Live ingest: while the newest volume is arriving, list its new chunks every few seconds; between volumes, look
    // for the next one. Backs off when nothing arrives, and pauses with the tab and with playback.
    const latestRef = useRef(current);
    useEffect(() => { latestRef.current = current; }, [current]);
    const ready = current?.status === 'ready';
    // Only a WSR-88D sends its volume in chunks; a TDWR's sweeps come with the re-list above.
    const live = fromMs === null && !isTdwrSite(siteId);
    useEffect(() => {
        if (!siteId || !ready || !live) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let empties = 0;
        const controller = new AbortController();
        const tickLive = async () => {
            const snapshot = latestRef.current;
            if (cancelled || !snapshot) return;
            if (document.visibilityState === 'hidden' || pausedRef.current) {
                timer = setTimeout(tickLive, NEXRAD_CHUNK_POLL_BACKOFF_MS);
                return;
            }
            try {
                const poll = await pollLiveVolumes(siteId, snapshot.volumes, snapshot.newestChunkId, count, { signal: controller.signal });
                if (cancelled) return;
                if (poll.changed) {
                    empties = 0;
                    setResult((prev) => (prev && prev.siteId === scope ? { ...prev, volumes: poll.volumes, newestChunkId: poll.newestChunkId } : prev));
                } else empties++;
            } catch {
                empties++;
            }
            if (!cancelled) timer = setTimeout(tickLive, empties >= NEXRAD_EMPTY_POLLS_BEFORE_BACKOFF ? NEXRAD_CHUNK_POLL_BACKOFF_MS : NEXRAD_CHUNK_POLL_MS);
        };
        timer = setTimeout(tickLive, NEXRAD_CHUNK_POLL_MS);
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
            controller.abort();
        };
    }, [siteId, ready, count, live, scope]);

    const refresh = useCallback(() => setTick((t) => t + 1), []);
    return {
        volumes: current?.volumes ?? EMPTY,
        status: !siteId ? 'idle' : current ? current.status : 'loading',
        newestChunkId: current?.newestChunkId ?? null,
        refresh,
    };
}

const EMPTY: NexradVolume[] = [];
