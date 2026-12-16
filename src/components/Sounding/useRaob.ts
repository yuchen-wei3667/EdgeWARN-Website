'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchRaobColumn, fetchRaobStations, nearestRaobStations, RaobError, raobLaunchChoices, windOnlyColumn, type RaobStation } from '@edgewarn/web-utils/met';
import type { Column } from '@/utils/sounding/types';

/** How many stations the picker offers, nearest first. */
const NEAREST_COUNT = 6;

export type RaobStatus = 'off' | 'loading' | 'ready' | 'empty' | 'error';

export interface RaobOverlay {
    enabled: boolean;
    setEnabled(on: boolean): void;
    status: RaobStatus;
    message: string | null;
    /** The nearest stations to the sounding point, with distances. */
    stations: { station: RaobStation; km: number }[];
    station: { station: RaobStation; km: number } | null;
    chooseStation(id: string | null): void;
    launches: { ms: number; main: boolean }[];
    launchMs: number | null;
    chooseLaunch(ms: number | null): void;
    /** The profile read, and its winds alone for the hodograph. */
    column: Column | null;
    winds: Column | null;
    retry(): void;
}

type Result = { key: string; column: Column } | { key: string; error: RaobError | Error };

// One station list for the page, read the first time the overlay is switched on.
let stationList: Promise<RaobStation[]> | null = null;
export const loadStations = (): Promise<RaobStation[]> => {
    stationList ??= fetchRaobStations().catch((error: unknown) => { stationList = null; throw error; });
    return stationList;
};

/**
 * The observed-sounding overlay: the stations near a point, the launch to show (the 00 or 12 UTC one nearest the valid
 * time unless one is picked) and the profile read for them. Nothing is read until it is switched on.
 */
export function useRaobOverlay(point: { lat: number; lon: number } | null, validMs: number | null): RaobOverlay {
    const [enabled, setEnabled] = useState(false);
    const [stationId, setStationId] = useState<string | null>(null);
    const [launchPick, setLaunchPick] = useState<number | null>(null);
    const [all, setAll] = useState<{ list: RaobStation[] } | { error: Error } | null>(null);
    const [result, setResult] = useState<Result | null>(null);
    const [attempt, setAttempt] = useState(0);
    const cache = useRef(new Map<string, Column>());

    useEffect(() => {
        if (!enabled || all !== null) return;
        let live = true;
        loadStations().then((list) => { if (live) setAll({ list }); }, (error: Error) => { if (live) setAll({ error }); });
        return () => { live = false; };
    }, [enabled, all]);

    const lat = point?.lat;
    const lon = point?.lon;
    const stations = useMemo(() => (all && 'list' in all && lat !== undefined && lon !== undefined ? nearestRaobStations(all.list, lat, lon, NEAREST_COUNT) : []), [all, lat, lon]);
    const station = stations.find((s) => s.station.id === stationId) ?? stations[0] ?? null;
    const launches = useMemo(() => (validMs === null ? [] : raobLaunchChoices(validMs)), [validMs]);
    const launchMs = launches.find((l) => l.ms === launchPick)?.ms ?? launches[0]?.ms ?? null;

    const key = station && launchMs !== null ? `${station.station.id}@${launchMs}` : null;
    const stationId0 = station?.station.id;
    useEffect(() => {
        if (!enabled || !key || !stationId0 || launchMs === null) return;
        const held = cache.current.get(key);
        if (held) { setResult({ key, column: held }); return; }
        const controller = new AbortController();
        fetchRaobColumn(stationId0, launchMs, controller.signal).then(
            (column) => { cache.current.set(key, column); setResult({ key, column }); },
            (error: Error) => { if (!controller.signal.aborted) setResult({ key, error }); },
        );
        return () => controller.abort();
    }, [enabled, key, stationId0, launchMs, attempt]);

    const current = result && result.key === key ? result : null;
    const column = current && 'column' in current ? current.column : null;
    const winds = useMemo(() => (column ? windOnlyColumn(column) : null), [column]);

    let status: RaobStatus = 'off';
    let message: string | null = null;
    if (enabled) {
        if (all && 'error' in all) { status = 'error'; message = all.error.message; }
        else if (current && 'error' in current) {
            status = current.error instanceof RaobError && current.error.kind === 'empty' ? 'empty' : 'error';
            message = current.error.message;
        } else if (column) status = 'ready';
        else status = 'loading';
    }

    return {
        enabled, setEnabled, status, message, stations, station,
        chooseStation: setStationId, launches, launchMs, chooseLaunch: setLaunchPick,
        column, winds,
        retry: () => { setResult(null); setAll((state) => (state && 'error' in state ? null : state)); setAttempt((n) => n + 1); },
    };
}
