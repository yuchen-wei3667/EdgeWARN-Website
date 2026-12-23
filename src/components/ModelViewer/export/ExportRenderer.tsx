'use client';

import { useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap } from '@/types';
import type { ExportBounds, ExportFormat } from '@/config/models/export';
import { EXPORT_LIMITS } from '@/config/models/export';
import { exportCamera } from '@/utils/models/export/projection';
import { burnInInsets, headerRows } from '@/utils/models/export/compose';
import { exportJobReducer, startExportJob, type ExportJobState } from '@/utils/models/export/job';
import type { MapRenderQuality } from '../../Map/maplibre/mapPixelRatio';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { useMapLibreMapInstance } from '../../Map/maplibre/useMapLibreMapInstance';
import { useSettings } from '@/hooks/useSettings';
import { panelLook } from '../settings/panelLook';
import { useViewerPanel, type usePanelCatalog } from '../useViewerPanel';
import type { PanelEntry } from '../viewerComparison';
import type { StormTrack } from '@edgewarn/web-utils/models';
import { useStormTrackLayer } from '../tracks/useStormTrackLayer';
import { paceRepaints } from './paceRepaints';
import { useExportJob,type ExportJobResult } from './useExportJob';
import styles from './ExportStudio.module.css';

/** What one Generate press renders; fixed while the job runs. */
export interface ExportJobSpec {
    mode: 'image' | 'video';
    entry: PanelEntry;
    times: readonly number[];
    fps: number;
    format: ExportFormat;
    /** Fail instead of using the other video container when the browser cannot encode `format`. */
    strictFormat: boolean;
    size: { width: number; height: number };
    bounds: ExportBounds;
    projection: 'mercator' | 'globe';
}

interface Props {
    job: ExportJobSpec;
    catalog: ReturnType<typeof usePanelCatalog>;
    quality: MapRenderQuality;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    storm: string | null;
    /** The storm tracks drawn on the viewer's maps, drawn here too. */
    tracks: readonly StormTrack[];
    onState: (state: ExportJobState) => void;
    onDone: (result: ExportJobResult) => void;
    onFail: (message: string) => void;
}

/** Map creation retries for about ten seconds; past that the browser has refused a second WebGL context. */
const MAP_CREATE_TIMEOUT_MS = 12_000;
const NO_CONTEXT = 'Not enough graphics memory; close other panels and try again';

/**
 * The hidden render map at the exact output size. It mounts only while a job runs; unmounting removes the map
 * and frees its WebGL context.
 */
export function ExportRenderer({ job, catalog, quality, colormaps, tempUnit, windSpeedUnit, storm, tracks, onState, onDone, onFail }: Props) {
    // The studio and /automation/models both draw the way this device's /models does.
    const { settings } = useSettings();
    // Without a symbol fade the map stops drawing once a frame is complete, instead of redrawing it at full size through every fade.
    const { mapContainerRef, mapInstance } = useMapLibreMapInstance(quality, { pixelRatio: 1, preserveDrawingBuffer: true, fadeDuration: 0 });
    const [ready, setReady] = useState<MapLibreMap | null>(null);
    const canvasCurrent = useRef<() => boolean>(() => false);
    useEffect(() => { if (mapInstance) canvasCurrent.current = paceRepaints(mapInstance); }, [mapInstance]);

    useEffect(() => {
        if (mapInstance) return;
        const timer = window.setTimeout(() => onFail(NO_CONTEXT), MAP_CREATE_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [mapInstance, onFail]);

    useEffect(() => {
        const map = mapInstance;
        if (!map) return;
        const frame = () => {
            // The shared minimum zoom is too close for a polar globe.
            map.setMinZoom(0);
            map.setProjection({ type: job.projection });
            // The region fills the map area between the header and footer bands.
            const { top, bottom } = burnInInsets(job.size, headerRows(job.entry, job.size));
            const padding = { top, bottom, left: 0, right: 0 };
            const cam = exportCamera(job.bounds, job.projection, { width: job.size.width, height: job.size.height - top - bottom });
            if (cam.kind === 'bounds') map.fitBounds(cam.bounds, { padding, animate: false });
            else map.jumpTo({ center: cam.center, zoom: cam.zoom, padding });
            setReady(map);
        };
        if (map.isStyleLoaded()) frame();
        else map.once('style.load', frame);
        return () => { map.off('style.load', frame); };
    }, [mapInstance, job]);

    const [state, dispatch] = useReducer(exportJobReducer, job.times, startExportJob);
    const { index } = state;
    const panel = useViewerPanel({
        catalog, map: ready, validMs: job.times[index] ?? null,
        preloadTimes: job.times.slice(index + 1, index + 1 + EXPORT_LIMITS.preloadAhead),
        colormaps, tempUnit, windSpeedUnit, playing: false, storm, look: panelLook(settings), fixedView: true,
    });
    useStormTrackLayer(ready, tracks, job.times[index] ?? null);
    useExportJob({
        state, dispatch, mode: job.mode, fps: job.fps, format: job.format, strictFormat: job.strictFormat, size: job.size, entry: job.entry,
        initMs: catalog.selected?.initMs ?? null, map: ready, canvasCurrent, panel, onDone,
    });

    useEffect(() => { onState(state); }, [state, onState]);

    const box = { '--xs-out-w': `${job.size.width}px`, '--xs-out-h': `${job.size.height}px` } as CSSProperties;
    return <div ref={mapContainerRef} className={styles.renderHost} style={box} aria-hidden="true" />;
}
