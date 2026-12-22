'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { getModelPipeline } from '../Map/layers/models/modelPipelineSingleton';
import type { ModelFrameRef } from '../Map/layers/models/ModelTilePipeline';
import { readsNearest } from '../Map/layers/models/modelSampling';
import { getModelField } from '@edgewarn/web-utils/models';
import { getDataset } from '@edgewarn/web-utils/models';
import { memberIds } from '@edgewarn/web-utils/models';
import type { ViewerStep } from '@/utils/models/viewerFrames';
import { meteogramSteps, PointAnalysisService, type AnalysisPoint, type PointResult } from './pointAnalysis';
import { getPointSeriesClient } from './pointSeries';
import { canReduce } from '@/utils/models/ensembleOptions';
import styles from './ModelViewer.module.css';
import { rootFontSizePx } from '@/utils/helpers/dom';

interface Options {
    map: MapLibreMap | null;
    point: AnalysisPoint | null;
    frame: ModelFrameRef | null;
    steps: readonly ViewerStep[];
    enabled: boolean;
    /** What a chart covers and draws until the person picks (Settings › Meteogram and places). */
    opensFull: boolean;
    opensPlume: 'off' | 'band';
}

function unavailable(point: AnalysisPoint, frame: ModelFrameRef): PointResult {
    const def = getModelField(frame.fieldId);
    return { point, frame, raw: null, status: 'unavailable', method: def && readsNearest(def) ? 'nearest' : 'bilinear' };
}

export function usePointAnalysis({ map, point, frame, steps, enabled, opensFull, opensPlume }: Options) {
    const [service, setService] = useState<PointAnalysisService | null>(null);
    const [chartRequest, setChartRequest] = useState<{ context: string; start: number; full: boolean | null } | null>(null);
    const [chartResults, setChartResults] = useState<{ key: string; results: PointResult[]; done: boolean } | null>(null);
    const [retry, setRetry] = useState(0);
    const [pickedPlume, setPlume] = useState<'off' | 'band' | 'members' | null>(null);
    // Winds and categories cannot be reduced over members, so they have no spread to open with.
    const plume = pickedPlume ?? (frame && getDataset(frame.model).ensemble && canReduce(frame.fieldId, frame.model) ? opensPlume : 'off');
    const [plumeResult, setPlumeResult] = useState<{ key: string; results: PointResult[]; total: number } | null>(null);
    const context = point && frame ? `${point.lat},${point.lng}|${frame.model}|${frame.product}|${frame.initMs}|${frame.fieldId}|${frame.member ?? ''}|${frame.threshold?.op ?? ''}|${frame.threshold?.value ?? ''}` : '';
    const range = chartRequest?.context === context ? chartRequest : null;
    const full = range?.full ?? opensFull;
    const chartSteps = useMemo(() => range ? meteogramSteps(steps, range.start, full) : [], [steps, range, full]);
    const chartKey = range ? `${context}|${range.start}|${full}|${chartSteps.map(s => `${s.minutes}:${s.published}`).join(',')}` : '';
    const plumeKey = `${chartKey}|${plume}`;

    useEffect(() => { setService(new PointAnalysisService(getModelPipeline(), getPointSeriesClient())); }, []);

    // Marker uses a tiny GeoJSON source, which also survives basemap style recovery.
    useEffect(() => {
        if (!map || !point) return;
        const source = 'viewer-analysis-point';
        const layer = `${source}-marker`;
        const add = () => {
            if (!map.isStyleLoaded()) return;
            if (!map.getSource(source)) map.addSource(source, { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [point.lng, point.lat] } } });
            const root = map.getContainer().closest(`.${styles.root}`);
            if (!root) return;
            const tokens = getComputedStyle(root);
            const rem = rootFontSizePx();
            if (!map.getLayer(layer)) map.addLayer({ id: layer, type: 'circle', source, paint: {
                'circle-radius': parseFloat(tokens.getPropertyValue('--mv-point-radius')) * rem,
                'circle-color': tokens.getPropertyValue('--mv-accent').trim(),
                'circle-stroke-width': parseFloat(tokens.getPropertyValue('--mv-point-stroke')) * rem,
                'circle-stroke-color': tokens.getPropertyValue('--mv-surface').trim(),
            } });
        };
        add();
        map.on('styledata', add);
        return () => {
            map.off('styledata', add);
            if (map.getLayer(layer)) map.removeLayer(layer);
            if (map.getSource(source)) map.removeSource(source);
        };
    }, [map, point]);

    useEffect(() => {
        if (enabled && point && frame && chartRequest?.context !== context) {
            setChartRequest({ context, start: frame.minutes, full: null });
        }
    }, [enabled, point, frame, context, chartRequest]);

    useEffect(() => {
        if (!enabled || !point || !frame || !service || !range) return;
        const controller = new AbortController();
        const results: PointResult[] = [];
        setChartResults({ key: chartKey, results: [], done: chartSteps.length === 0 });
        void (async () => {
            // The whole run from the point-series copy first; GRIB2 reads only the steps it lacks.
            const published = chartSteps.filter(s => s.published).map(s => s.minutes);
            const fromSeries = await service.sampleSeries(point, frame, published, controller.signal);
            await Promise.all(chartSteps.map(async step => {
                const ref = { ...frame, minutes: step.minutes };
                const result = fromSeries.get(step.minutes) ?? (step.published ? await service.sample(point, ref, controller.signal) : unavailable(point, ref));
                if (controller.signal.aborted) return;
                results.push(result);
                setChartResults({ key: chartKey, results: [...results].sort((a, b) => a.frame.minutes - b.frame.minutes), done: results.length === chartSteps.length });
            }));
        })().catch(() => { /* Location, field, run, range or visibility changed. */ });
        return () => controller.abort();
        // Deliberately independent of the timeline cursor; chartKey includes its fixed anchor.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, service, chartKey, retry]);

    useEffect(() => {
        if (!enabled || !point || !frame || !service || !range || plume === 'off') return;
        const ensemble = getDataset(frame.model).ensemble;
        if (!ensemble) return;
        const controller = new AbortController();
        const products = plume === 'members' ? [
            { product: 'mean' as const },
            ...memberIds(ensemble).map(member => ({ product: 'member' as const, member })),
        ] : [{ product: 'mean' as const }, { product: 'sprd' as const }];
        const jobs = chartSteps.filter(step => step.published).flatMap(step => products.map(product => ({ ...frame, ...product, threshold: undefined, member: 'member' in product ? product.member : undefined, minutes: step.minutes })));
        const results: PointResult[] = [];
        void Promise.all(jobs.map(async ref => {
            const result = await service.sample(point, ref, controller.signal);
            if (controller.signal.aborted) return;
            results.push(result);
            setPlumeResult({ key: plumeKey, results: [...results], total: jobs.length });
        })).catch(() => {});
        return () => controller.abort();
        // chartKey fixes the point, frame and step range.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, service, plumeKey, retry]);

    return {
        hasChart: range !== null,
        chartResults: chartResults?.key === chartKey ? chartResults.results : [],
        chartDone: chartResults?.key === chartKey && chartResults.done,
        chartSteps,
        plume, setPlume,
        plumeResults: plumeResult?.key === plumeKey ? plumeResult.results : [],
        plumeTotal: plumeResult?.key === plumeKey ? plumeResult.total : 0,
        full,
        generate: (full = false) => { if (frame) setChartRequest({ context, start: range?.start ?? frame.minutes, full }); },
        retry: () => setRetry(n => n + 1),
    };
}
