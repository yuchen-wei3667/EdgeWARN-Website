'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { NWSAlertFeature, SPCWatchDetails, SPCWatchSourceUrls, SPCWatchType } from '@/types';
import { extractSpcWatchNumber, getSPCWatchTypeFromEvent } from '@edgewarn/web-utils/alerts';
import { fetchSPCWatchDetails, getCachedSPCWatchDetails } from '@/utils/api/spc-watch-api';
import { getSPCWatchSourceUrls } from '@edgewarn/web-utils/net';

export type SPCWatchFetchStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

interface SPCWatchState {
    watchNumber: number | null;
    status: SPCWatchFetchStatus;
    details: SPCWatchDetails | null;
}

interface UseSPCWatchDetailsResult {
    watchNumber: number | null;
    watchType: SPCWatchType;
    details: SPCWatchDetails | null;
    status: SPCWatchFetchStatus;
    sourceUrls: SPCWatchSourceUrls | null;
}

const IDLE_STATE: SPCWatchState = {
    watchNumber: null,
    status: 'idle',
    details: null,
};

const LOADING_STATE: SPCWatchState = {
    watchNumber: null,
    status: 'loading',
    details: null,
};

export function useSPCWatchDetails(feature: NWSAlertFeature | null | undefined): UseSPCWatchDetailsResult {
    const watchNumber = useMemo(() => {
        if (!feature) {
            return null;
        }
        return extractSpcWatchNumber(feature);
    }, [feature]);

    const watchType = useMemo(
        () => getSPCWatchTypeFromEvent(feature?.properties.event),
        [feature],
    );

    const sourceUrls = useMemo(() => {
        if (!watchNumber) {
            return null;
        }
        return getSPCWatchSourceUrls(watchNumber);
    }, [watchNumber]);

    const cachedDetails = useMemo(() => {
        if (!watchNumber) {
            return undefined;
        }

        return getCachedSPCWatchDetails(watchNumber);
    }, [watchNumber]);

    const [state, setState] = useState<SPCWatchState>(IDLE_STATE);
    const requestKeyRef = useRef<string | null>(null);

    useEffect(() => {
        if (!watchNumber) {
            requestKeyRef.current = null;
            return;
        }

        const requestKey = `${feature?.properties.id ?? feature?.id ?? 'unknown'}:${watchNumber}`;
        requestKeyRef.current = requestKey;

        if (cachedDetails !== undefined) {
            return;
        }

        let cancelled = false;

        void fetchSPCWatchDetails(watchNumber)
            .then(details => {
                if (cancelled || requestKeyRef.current !== requestKey) {
                    return;
                }

                setState({
                    watchNumber,
                    status: details ? 'ready' : 'unavailable',
                    details,
                });
            })
            .catch(error => {
                if (cancelled || requestKeyRef.current !== requestKey) {
                    return;
                }

                console.warn(`[useSPCWatchDetails] Failed to fetch SPC watch ${watchNumber}:`, error);
                setState({ watchNumber, status: 'error', details: null });
            });

        return () => {
            cancelled = true;
        };

    }, [cachedDetails, feature, watchNumber]);

    const resolvedState = useMemo<SPCWatchState>(() => {
        if (!watchNumber) {
            return IDLE_STATE;
        }

        if (cachedDetails !== undefined) {
            return {
                watchNumber,
                status: cachedDetails ? 'ready' : 'unavailable',
                details: cachedDetails,
            };
        }

        if (state.watchNumber === watchNumber) {
            return state;
        }

        return { ...LOADING_STATE, watchNumber };
    }, [cachedDetails, state, watchNumber]);

    return {
        watchNumber,
        watchType,
        details: resolvedState.details,
        status: resolvedState.status,
        sourceUrls,
    };
}
