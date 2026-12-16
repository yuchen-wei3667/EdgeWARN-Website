'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchStormTrack, listHafsStorms } from '@edgewarn/web-utils/models';
import type { HafsModel, StormRef, StormTrack } from '@edgewarn/web-utils/models';

const NO_TRACKS: StormTrack[] = [];

/**
 * The storm and its tracks for the hurricane models on screen. `models` comes from the picked datasets, so the
 * listing is only fetched once a hurricane model is picked, and the storm list offers the storms that model ran.
 */
export function useStormTracks(initialStorm: string | null, models: readonly HafsModel[]) {
    const active = models.length > 0;
    const modelsKey = models.join(',');
    const [storms, setStorms] = useState<StormRef[]>([]);
    const [chosen, setChosen] = useState<string | null>(initialStorm);
    const [listed, setListed] = useState(false);
    const [result, setResult] = useState<{ key: string; tracks: StormTrack[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const started = useRef(false);
    useEffect(() => {
        if (!active || started.current) return;
        started.current = true;
        void listHafsStorms(fetch, Date.now()).then(found => {
            setStorms(found.storms);
            setListed(true);
            setError(found.failed ? 'Some HAFS listings could not be loaded; the storm list may be incomplete.' : null);
        });
    }, [active]);
    const ids = useMemo(() => [...new Set(storms.filter(s => modelsKey.split(',').includes(s.model)).map(s => s.id))],
        [storms, modelsKey]);
    // A storm the picked model never ran gives way to one it did; before the listing lands the linked storm stands.
    const selected = !listed ? chosen : ids.includes(chosen ?? '') ? chosen : ids[0] ?? null;
    const key = `${selected}|${modelsKey}|${storms.map(s => `${s.id}:${s.model}:${s.initMs}`).join(',')}`;
    useEffect(() => {
        let live = true;
        const refs = storms.filter(s => s.id === selected && modelsKey.split(',').includes(s.model));
        if (!refs.length) return () => { live = false; };
        void Promise.allSettled(refs.map(s => fetchStormTrack(fetch, s))).then(results => {
            if (!live) return;
            setResult({ key, tracks: results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []) });
            if (results.some(r => r.status === 'rejected')) setError('Some HAFS tracks could not be loaded.');
        });
        return () => { live = false; };
    }, [storms, selected, modelsKey, key]);
    return { active, ids, selected, setSelected: setChosen, tracks: result?.key === key ? result.tracks : NO_TRACKS, listed, error };
}
