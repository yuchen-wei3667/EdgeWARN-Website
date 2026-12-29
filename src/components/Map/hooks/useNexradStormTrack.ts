'use client';

import { useEffect, useMemo, useState } from 'react';
import { NEXRAD_STORM_MOTION_LOOKBACK } from '@/config/nexrad';
import { readStormTrack, type StormTrack } from '@/utils/nexrad/stormMotion';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';

interface NexradStormTrackState {
    status: 'loading' | 'ready' | 'unavailable';
    track: StormTrack | null;
}

const LOADING: NexradStormTrackState = { status: 'loading', track: null };

/**
 * The NWS storm track of the newest finished volume. One motion serves the whole loop, so storms are seen from the same
 * frame of reference throughout. The last track stays while a newer one is read.
 */
export function useNexradStormTrack(siteId: string | null, volumes: readonly NexradVolume[], enabled: boolean): NexradStormTrackState {
    const [state, setState] = useState<NexradStormTrackState & { siteId: string | null }>({ ...LOADING, siteId: null });
    const newest = useMemo(
        () => volumes.filter((v) => v.source !== 'missing' && v.complete).slice(-NEXRAD_STORM_MOTION_LOOKBACK).reverse().map((v) => v.id).join(','),
        [volumes],
    );
    useEffect(() => {
        if (!enabled || !siteId || !newest) return;
        const controller = new AbortController();
        readStormTrack(siteId, newest.split(','), { signal: controller.signal })
            .then((track) => { if (!controller.signal.aborted) setState({ siteId, status: track ? 'ready' : 'unavailable', track }); })
            .catch(() => {
                if (!controller.signal.aborted) setState((held) => (held.siteId === siteId && held.track ? held : { siteId, status: 'unavailable', track: null }));
            });
        return () => controller.abort();
    }, [enabled, newest, siteId]);
    return state.siteId === siteId ? state : LOADING;
}
