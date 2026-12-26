'use client';

import { useEffect, useRef, useState, type Dispatch, type RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { EXPORT_BURN_IN, EXPORT_IMAGE_FORMATS, type ExportFormat } from '@/config/models/export';
import { burnInText, composeFrame } from '@/utils/models/export/compose';
import { createVideoEncoder } from '@/utils/models/export/encodeVideo';
import { modelFrameId } from '@/utils/models/protocol';
import type { ExportJobEvent, ExportJobState } from '@/utils/models/export/job';
import type { PanelEntry } from '../viewerComparison';
import type { useViewerPanel } from '../useViewerPanel';

type Panel = ReturnType<typeof useViewerPanel>;
type Encoder = Awaited<ReturnType<typeof createVideoEncoder>>;

export interface ExportJobResult {
    blob: Blob;
    /** `png`, or the encoder's container. */
    ext: string;
}

interface Options {
    /** `useReducer(exportJobReducer, times, startExportJob)`, owned by the caller so the panel can follow `state.index`. */
    state: ExportJobState;
    dispatch: Dispatch<ExportJobEvent>;
    mode: 'image' | 'video';
    fps: number;
    /** The file type; a video container is tried first. */
    format: ExportFormat;
    /** Fail when the browser cannot encode `format`, instead of using the other container. */
    strictFormat: boolean;
    size: { width: number; height: number };
    entry: PanelEntry;
    initMs: number | null;
    /** The export map, once its style, projection and camera are set; null until then. */
    map: MapLibreMap | null;
    /** Whether the map's canvas already shows the map as it stands (`paceRepaints`). */
    canvasCurrent: RefObject<() => boolean>;
    /** Set to `state.times[state.index]`, so the frame drawn is always the job's current one, never a preloaded one. */
    panel: Panel;
    onDone: (result: ExportJobResult) => void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs one export: waits for each frame's data and basemap, composites it, then encodes it. Effects drive it, with no polling. */
export function useExportJob({ state, dispatch, mode, fps, format, strictFormat, size, entry, initMs, map, canvasCurrent, panel, onDone }: Options): void {
    const imageFormat = EXPORT_IMAGE_FORMATS.find(f => f.id === format) ?? EXPORT_IMAGE_FORMATS[0];
    const [idleTick, setIdleTick] = useState(0);
    const output = useRef<HTMLCanvasElement | null>(null);
    const encoder = useRef<Promise<Encoder> | null>(null);
    const blob = useRef<Blob | null>(null);
    const fonts = useRef<Promise<unknown> | null>(null);
    const logo = useRef<Promise<HTMLImageElement | null> | null>(null);
    const latest = useRef({ panel, entry, initMs, onDone });
    useEffect(() => { latest.current = { panel, entry, initMs, onDone }; });

    // One output canvas and, for a video, one encoder bound to it, for the whole job.
    useEffect(() => {
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        output.current = canvas;
        fonts.current = document.fonts.load('600 16px Sora').catch(() => undefined);
        // A logo that cannot load only leaves the corner empty.
        logo.current = new Promise(resolve => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = EXPORT_BURN_IN.logoSrc;
        });
        if (mode === 'video') {
            const pending = createVideoEncoder({ canvas, fps, preferred: format === 'webm' ? 'webm' : 'mp4', strict: strictFormat });
            pending.catch((error: unknown) => dispatch({ type: 'fail', message: message(error) }));
            encoder.current = pending;
        }
        return () => {
            const pending = encoder.current;
            encoder.current = null;
            output.current = null;
            if (pending) void pending.then(e => e.cancel()).catch(() => undefined);
        };
        // The job's inputs are fixed when it starts.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // The basemap finishing its tiles is the other signal a waiting frame listens for.
    useEffect(() => {
        if (!map) return;
        const onIdle = () => setIdleTick(n => n + 1);
        map.on('idle', onIdle);
        return () => { map.off('idle', onIdle); };
    }, [map]);

    const t = state.times[state.index];
    const { drawable, failed, shownFrame, barbsDrawn } = panel.layer;
    const { contoursDrawn } = panel;
    useEffect(() => {
        if (state.phase !== 'loading' || !map || t === undefined) return;
        // Until the panel addresses a frame for this time (its catalog is still loading) there is nothing to wait for yet.
        const addressed = panel.frame !== null;
        // A preloaded frame is drawable before the layer swaps to it; capturing then repeats the previous frame or shows none.
        const shown = panel.frame !== null && shownFrame === modelFrameId(panel.frame);
        dispatch({
            type: 'observe',
            // Wind barbs draw after the frame is shown, from its readout data, and contours load apart from it; the capture waits for both.
            drawable: shown && panel.drawableAt(t) && barbsDrawn && contoursDrawn,
            failed: addressed && !panel.drawableAt(t) && panel.readyAt(t),
            basemapIdle: map.areTilesLoaded(),
        });
        // The layer's sets, the frame on screen and the idle tick are what change while a frame loads.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.phase, state.index, map, drawable, failed, shownFrame, barbsDrawn, contoursDrawn, idleTick, panel.frame]);

    useEffect(() => {
        if (!map || t === undefined) return;
        let live = true;
        const run = async () => {
            const canvas = output.current;
            if (!canvas) return;
            if (state.phase === 'drawing') {
                await fonts.current;
                const logoImage = await logo.current;
                if (!live) return;
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('This browser cannot draw the export image.');
                const { panel: p, entry: e, initMs: init } = latest.current;
                if (!canvasCurrent.current()) map.redraw();
                composeFrame(ctx, map.getCanvas(), { ...burnInText(e, t, init, undefined, Object.fromEntries(Object.entries(p.operandRuns.runs).map(([id, run]) => [id, run.initMs]))), colormap: p.layer.displayColormap, logo: logoImage, size });
                dispatch({ type: 'drawn' });
            } else if (state.phase === 'capturing') {
                if (mode === 'image') {
                    blob.current = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('The image could not be saved.'))), imageFormat.mime, 'quality' in imageFormat ? imageFormat.quality : undefined));
                } else {
                    const enc = await encoder.current;
                    if (!enc) return;
                    await enc.addFrame(state.index);
                }
                if (live) dispatch({ type: 'captured' });
            } else if (state.phase === 'finishing') {
                if (mode === 'video') {
                    const enc = await encoder.current;
                    if (!enc) return;
                    blob.current = await enc.finish();
                }
                if (live) dispatch({ type: 'finished' });
            }
        };
        run().catch((error: unknown) => { if (live) dispatch({ type: 'fail', message: message(error) }); });
        return () => { live = false; };
        // Each phase and frame runs once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.phase, state.index, map]);

    useEffect(() => {
        if (state.phase !== 'done' || !blob.current) return;
        const ext = mode === 'image' ? imageFormat.ext : null;
        if (ext) { latest.current.onDone({ blob: blob.current, ext }); return; }
        void encoder.current?.then(e => latest.current.onDone({ blob: blob.current as Blob, ext: e.choice.container }));
    }, [state.phase, mode, imageFormat]);
}
