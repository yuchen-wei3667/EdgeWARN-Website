'use client';

import { useEffect, useMemo, useState } from 'react';
import { LightningClient } from '@/utils/mrms/lightningClient';
import { lightningIsFresh, lightningWindow, selectLightningCandidate } from '@edgewarn/web-utils/mrms';
import type { LightningCandidate, LightningReading } from '@edgewarn/web-utils/mrms';
import type { DashboardLocation, SourceState } from '../types';
import { useMinuteClock } from './useMinuteClock';

interface Samples { key: string; readings: LightningReading[]; error: string | null; loading: boolean }

export function useLightningAssessment(location: DashboardLocation | null): SourceState<LightningCandidate | null> {
    const lat = location?.lat;
    const lon = location?.lon;
    const key = lat == null || lon == null ? '' : `${lat},${lon}`;
    const [samples, setSamples] = useState<Samples>({ key: '', readings: [], error: null, loading: false });
    const nowMs = useMinuteClock();

    useEffect(() => {
        if (lat == null || lon == null || !lightningWindow({ lat, lon })) return;
        let disposed = false;
        let client: LightningClient | null = null;
        let active: AbortController | null = null;
        let timer: ReturnType<typeof setTimeout>;
        async function refresh() {
            if (disposed) return;
            const controller = new AbortController();
            active = controller;
            const timeout = setTimeout(() => controller.abort(), 20_000);
            setSamples(previous => ({ key, readings: previous.key === key ? previous.readings : [], error: null, loading: true }));
            try {
                // The existing window decoder streams without retaining whole compressed CONUS files.
                client ??= new LightningClient(new Worker(new URL('../../../workers/mrmsVolume.worker.ts', import.meta.url), { type: 'module' }), { lat: lat!, lon: lon! });
                const result = await client.refresh(Date.now(), controller.signal);
                if (!disposed) setSamples({ key, readings: result.readings, error: result.errors.length ? result.errors.join('; ') : null, loading: false });
            } catch (error) {
                client?.dispose();
                client = null;
                if (!disposed) setSamples(previous => ({ ...previous, key, error: String(error), loading: false }));
            } finally {
                clearTimeout(timeout);
                active = null;
                if (!disposed) timer = setTimeout(refresh, 30_000);
            }
        }
        void refresh();
        return () => {
            disposed = true;
            clearTimeout(timer);
            active?.abort();
            client?.dispose();
        };
    }, [key, lat, lon]);

    return useMemo(() => {
        const supported = location != null && lightningWindow(location) != null;
        const readings = samples.key === key ? samples.readings : [];
        const evaluationTimeMs = Math.max(nowMs, Date.now());
        const data = supported ? selectLightningCandidate(readings, evaluationTimeMs) : null;
        return {
            data,
            updatedAt: readings.length ? new Date(Math.max(...readings.map(reading => reading.issuedAtMs))).toISOString() : null,
            loading: supported && (samples.key !== key || samples.loading),
            error: !supported ? 'Outside MRMS lightning coverage' : samples.key === key ? samples.error : null,
            stale: readings.length > 0 && readings.every(reading => !lightningIsFresh(reading, evaluationTimeMs)),
        };
    }, [key, location, nowMs, samples]);
}
