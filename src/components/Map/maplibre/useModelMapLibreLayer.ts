'use client';

import { useCallback, useMemo } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap } from '@/types';
import { getModelField, modelHasIsobars, needsForecastStep } from '@edgewarn/web-utils/models';
import { getDataset, type EnsembleProduct, type ModelId } from '@edgewarn/web-utils/models';
import { chooseModelStep, type ModelRunInfo } from '@edgewarn/web-utils/models';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { modelFrameId } from '@/utils/models/protocol';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import type { ModelFrameRef } from '../layers/models/ModelTilePipeline';
import { isobarFrameRef, useModelFieldLayer } from './useModelFieldLayer';

export type { ModelSample } from './useModelFieldLayer';

/** Which run and valid time a frame shows, for the Models window footer and the map badge. */
export interface ModelFrameInfo {
    initMs: number;
    /** Minutes since the cycle: the `.idx` forecast column and the forecast-hour slot both read it. */
    minutes: number;
    validMs: number;
    /** Observed frames use the analysis, or for windowed fields the previous run's first step. */
    observed: boolean;
}

interface Props {
    map: MapLibreMap | null;
    model: ModelId;
    product: EnsembleProduct;
    fieldId: string | null;
    newest: ModelRunInfo | null;
    selected: ModelRunInfo | null;
    /** Timeline frame on screen (observed or forecast). */
    timestamp: string | null;
    /** Newest observed frame: later frames are forecast. */
    observedEndMs: number | null;
    opacity: number;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    showBarbs: boolean;
    showIsobars: boolean;
    isPlaying: boolean;
    /** Timeline frames to load ahead (every frame while preloading for playback). */
    preloadTimestamps?: readonly string[];
    /** Draw the field as a 3D surface with this height scale; null or absent draws it flat. */
    relief?: number | null;
}

/**
 * The interactive map's model layer: maps a wall-clock timeline timestamp to the run and step that
 * shows it, then hands the frames to `useModelFieldLayer`, which draws them.
 */
export function useModelMapLibreLayer({
    map, model, product, fieldId, newest, selected, timestamp, observedEndMs, opacity, colormaps, tempUnit, windSpeedUnit, showBarbs, showIsobars, isPlaying, preloadTimestamps, relief = null,
}: Props) {
    const dataset = getDataset(model);
    const field = useMemo(() => getModelField(fieldId), [fieldId]);

    /** The run and hour a timeline timestamp shows, or null when it is not published. */
    const frameFor = useCallback((ts: string | null | undefined): ModelFrameRef | null => {
        if (!field || !newest || !selected || !ts) return null;
        const ms = timestampToMs(ts);
        if (ms === null) return null;
        const src = chooseModelStep(ms, {
            nowMs: observedEndMs ?? Date.now(), newest, selected, forecastOnly: needsForecastStep(field, model), fieldId: field.id,
        }, dataset);
        return src ? { model, product, fieldId: field.id, initMs: src.initMs, minutes: src.minutes } : null;
    }, [dataset, field, model, newest, product, selected, observedEndMs]);

    const currentFrame = useMemo(() => frameFor(timestamp), [frameFor, timestamp]);

    // Isobars are their own overlay: they read MSLP whatever field (if any) is on.
    const isobarsOn = showIsobars && modelHasIsobars(model);
    const isobarFrameFor = useCallback((ts: string | null | undefined): ModelFrameRef | null => {
        const mslp = getModelField(dataset.isobars?.fieldId);
        if (!mslp || !newest || !selected || !ts) return null;
        const ms = timestampToMs(ts);
        if (ms === null) return null;
        const src = chooseModelStep(ms, {
            nowMs: observedEndMs ?? Date.now(), newest, selected, forecastOnly: needsForecastStep(mslp, model), fieldId: mslp.id,
        }, dataset);
        return src ? isobarFrameRef(model, product, src.initMs, src.minutes) : null;
    }, [dataset, model, newest, selected, observedEndMs, product]);

    const distinct = useCallback((make: (ts: string) => ModelFrameRef | null): ModelFrameRef[] => {
        if (!preloadTimestamps?.length) return [];
        const seen = new Map<string, ModelFrameRef>();
        for (const ts of preloadTimestamps) {
            const f = make(ts);
            if (f) seen.set(modelFrameId(f), f);
        }
        return [...seen.values()];
    }, [preloadTimestamps]);

    // Hours for playback: every distinct hour of the timeline.
    const preloadFrames = useMemo(() => distinct(frameFor), [distinct, frameFor]);
    const isobars = useMemo(
        () => (isobarsOn ? { frame: isobarFrameFor(timestamp), preload: distinct(isobarFrameFor) } : null),
        [isobarsOn, isobarFrameFor, distinct, timestamp],
    );

    const layer = useModelFieldLayer({
        map, model, fieldId, frame: currentFrame, preloadFrames, isobars, opacity, colormaps, tempUnit, windSpeedUnit, showBarbs, isPlaying, relief,
    });
    const { drawable, shownFrame } = layer;

    /** Whether the frame for this timestamp is drawable (or has nothing published to wait for). */
    const hasFrame = useCallback((ts: string) => {
        const f = frameFor(ts);
        return !f || drawable.has(modelFrameId(f));
    }, [drawable, frameFor]);

    /** Whether the layer is drawing this timestamp's hour. */
    const showsFrame = useCallback((ts: string) => {
        const f = frameFor(ts);
        return !f || shownFrame === modelFrameId(f);
    }, [frameFor, shownFrame]);

    const frameInfo = useCallback((ts: string | null): ModelFrameInfo | null => {
        const f = frameFor(ts);
        const ms = ts ? timestampToMs(ts) : null;
        if (!f || ms === null) return null;
        return { initMs: f.initMs, minutes: f.minutes, validMs: f.initMs + f.minutes * 60_000, observed: ms <= (observedEndMs ?? Infinity) };
    }, [frameFor, observedEndMs]);

    return {
        field: layer.field,
        reliefSupported: layer.reliefSupported,
        status: layer.status,
        displayColormap: layer.displayColormap,
        shownFrame,
        currentFrame,
        hasFrame,
        showsFrame,
        frameInfo,
        getValueAt: layer.getValueAt,
    };
}
