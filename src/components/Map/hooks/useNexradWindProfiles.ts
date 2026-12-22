'use client';

import { useEffect, useMemo, useState } from 'react';
import { NEXRAD_WIND_PROFILE_RETRY_MS, NEXRAD_WIND_PROFILE_VOLUMES } from '@/config/nexrad';
import { readWindProfile, type WindProfile } from '@/utils/nexrad/windProfile';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';

interface NexradWindProfilesState {
    status: 'loading' | 'ready' | 'error';
    /** Oldest first, up to the volume on screen; volumes without a profile are left out. */
    profiles: readonly WindProfile[];
}

const NONE: readonly WindProfile[] = [];

/**
 * The wind profiles of the volume on screen and the ones before it. What has been read stays while the timeline moves,
 * and the volume on screen is asked for again while its profile is not published yet.
 */
export function useNexradWindProfiles(siteId: string | null, volumes: readonly NexradVolume[], shownVolumeId: string | null, enabled: boolean): NexradWindProfilesState {
    const [state, setState] = useState<NexradWindProfilesState & { siteId: string | null }>({ siteId: null, status: 'loading', profiles: NONE });
    const [attempt, setAttempt] = useState(0);
    const wanted = useMemo(
        () => volumes.filter((v) => v.source !== 'missing' && (shownVolumeId === null || v.id <= shownVolumeId)).slice(-NEXRAD_WIND_PROFILE_VOLUMES).map((v) => v.id).join(','),
        [shownVolumeId, volumes],
    );
    useEffect(() => {
        if (!enabled || !siteId || !wanted) return;
        const controller = new AbortController();
        let retry: ReturnType<typeof setTimeout> | undefined;
        const ids = wanted.split(',');
        Promise.all(ids.map((id) => readWindProfile(siteId, id, { signal: controller.signal }))).then((found) => {
            if (controller.signal.aborted) return;
            setState({ siteId, status: 'ready', profiles: found.filter((p): p is WindProfile => p !== null) });
            if (found[found.length - 1] === null) retry = setTimeout(() => setAttempt((n) => n + 1), NEXRAD_WIND_PROFILE_RETRY_MS);
        }).catch(() => {
            if (!controller.signal.aborted) setState((held) => (held.siteId === siteId && held.profiles.length ? held : { siteId, status: 'error', profiles: NONE }));
        });
        return () => { controller.abort(); clearTimeout(retry); };
    }, [attempt, enabled, siteId, wanted]);
    return state.siteId === siteId ? state : { status: 'loading', profiles: NONE };
}
