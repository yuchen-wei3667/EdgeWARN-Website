'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Colormap } from '@/types';
import { getModelField, isVectorField } from '@edgewarn/web-utils/models';
import { modelFrameId } from '@/utils/models/protocol';
import { getModelPipeline } from '../../Map/layers/models/modelPipelineSingleton';
import type { ModelFrameRef } from '../../Map/layers/models/ModelTilePipeline';
import { resolveModelColormap } from '../../Map/layers/models/modelColormap';
import { mapValueToRgba } from '@edgewarn/web-utils/colormap';
import { displayPoint, PointAnalysisService, type PointResult } from '../pointAnalysis';
import type { ViewerLocation } from './viewerLocations';

/** What a location row and its pin show. `shown` is null until a value arrives, or when the frame has none there. */
export interface LocationValue {
    status: PointResult['status'] | 'loading';
    shown: { text: string; value: number; unit: string; color: string | null } | null;
    /** The value belongs to the previous frame; the new one is still being read. */
    stale: boolean;
}

interface Options {
    locations: readonly ViewerLocation[];
    /** The active panel's frame; null for a comparison, which has no single point value. */
    frame: ModelFrameRef | null;
    colormaps: readonly Colormap[];
    units: Parameters<typeof displayPoint>[1];
    enabled: boolean;
}

const LOADING: LocationValue = { status: 'loading', shown: null, stale: false };

/** The selected field's value at each saved location, for the frame on screen. Reads native-resolution tiles, so a pin outside the view still has a value. */
export function useLocationValues({ locations, frame, colormaps, units, enabled }: Options): ReadonlyMap<string, LocationValue> {
    const [service, setService] = useState<PointAnalysisService | null>(null);
    const [results, setResults] = useState<ReadonlyMap<string, { frameId: string; result: PointResult }>>(new Map());
    useEffect(() => { setService(new PointAnalysisService(getModelPipeline())); }, []);

    const frameId = frame ? modelFrameId(frame) : '';
    const placesKey = locations.map(l => `${l.id}:${l.lat},${l.lng}`).join('|');

    useEffect(() => {
        if (!enabled || !service || !frame || !locations.length) return;
        const controller = new AbortController();
        for (const { id, lat, lng } of locations) {
            service.sample({ lat, lng }, frame, controller.signal, true)
                .then(result => {
                    if (!controller.signal.aborted) setResults(current => new Map(current).set(id, { frameId, result }));
                })
                .catch(() => { /* the frame, the places or the page changed */ });
        }
        return () => controller.abort();
        // frameId names every part of the frame, and placesKey every place; nothing else changes what is read.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, service, frameId, placesKey]);

    const stored = useMemo(() => {
        const def = frame ? getModelField(frame.fieldId) : null;
        return def && frame ? resolveModelColormap(def, colormaps, units, frame.product).stored : null;
        // The frame id names the field and product, which is all the colormap reads of the frame.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [frameId, colormaps, units]);

    return useMemo(() => {
        const out = new Map<string, LocationValue>();
        const def = frame ? getModelField(frame.fieldId) : null;
        for (const { id } of locations) {
            const entry = results.get(id);
            if (!entry || !def || !frame) { out.set(id, LOADING); continue; }
            const { result } = entry;
            const display = displayPoint(result, units);
            if (!display || !result.raw) { out.set(id, { status: result.status, shown: null, stale: false }); continue; }
            const stored0 = isVectorField(def, result.frame.model) ? Math.hypot(result.raw[0], result.raw[1]) : result.raw[0];
            const [r, g, b, a] = stored ? mapValueToRgba(stored0, stored, stored.range) : [0, 0, 0, 0];
            out.set(id, {
                status: 'ready',
                shown: { text: display.text, value: display.value, unit: display.unit, color: a > 0 ? `rgb(${r}, ${g}, ${b})` : null },
                stale: entry.frameId !== frameId,
            });
        }
        return out;
        // As above: the frame is read through its id.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [locations, results, frameId, units, stored]);
}
