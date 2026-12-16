'use client';

import { useEffect, useRef, useState } from 'react';
import { Popup, type Map as MapLibreMap } from 'maplibre-gl';
import { bareStormName, cycloneCategory, fetchCycloneForecasts, formatAdvisoryTime, type CycloneCollection, type CycloneStatus } from '@/utils/api/tropical-cyclones';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { getSettings } from '@/hooks/useSettings';
import { formatPressureMb, windParts } from '@/utils/units/displayUnits';
import { popCard, popExternalLink, popFoot, popHeader, popReadings, popScale } from '../popups/popupHtml';
import { openMapPopup, type MapPopupHandle } from '../popups/mapPopup';
import { ensureOverlayLayers, removeOverlay, setOverlayData, type OverlayLayerDef } from './geojsonOverlay';
import { LAYER_SLOT } from './layerOrder';
import { subscribeStyleRecovery } from './styleRecovery';

const SOURCE = 'nhc-tropical-cyclones';
const cone = ['==', ['get', 'kind'], 'cone'];
const track = ['==', ['get', 'kind'], 'track'];
const point = ['==', ['get', 'kind'], 'point'];
const defs: OverlayLayerDef[] = [
    { id: `${SOURCE}-cone`, kind: 'fill', slot: LAYER_SLOT.discussions, filter: cone, paint: { 'fill-color': '#e2e8f0', 'fill-opacity': 0.18 } },
    { id: `${SOURCE}-outline`, kind: 'line', slot: LAYER_SLOT.discussions, filter: cone, paint: { 'line-color': '#94a3b8', 'line-width': 1.5, 'line-dasharray': [3, 2] } },
    { id: `${SOURCE}-track-halo`, kind: 'line', slot: LAYER_SLOT.discussions, filter: track, paint: { 'line-color': '#060c1a', 'line-width': 5 } },
    { id: `${SOURCE}-track`, kind: 'line', slot: LAYER_SLOT.discussions, filter: track, paint: { 'line-color': '#e2e8f0', 'line-width': 2 } },
    { id: `${SOURCE}-points`, kind: 'circle', slot: LAYER_SLOT.observations, filter: point, paint: {
        'circle-radius': ['case', ['==', ['get', 'tau'], 0], 7, 4.5],
        'circle-color': ['get', '_color'], 'circle-stroke-color': '#060c1a', 'circle-stroke-width': 2,
    } },
    { id: `${SOURCE}-labels`, kind: 'symbol', slot: LAYER_SLOT.labels, filter: point, layout: {
        'text-field': ['get', '_label'], 'text-size': 11, 'text-offset': [0, 1.3], 'text-anchor': 'top',
    }, paint: { 'text-color': '#e2e8f0', 'text-halo-color': '#060c1a', 'text-halo-width': 2 } },
];

const STRIP_STEPS = ['TD', 'TS', '1', '2', '3', '4', '5'];

/** One colour per tier, as the cyclone legend draws them; steps past the storm's own stay muted. */
const STRIP_COLORS = ['#a3e635', '#38bdf8', '#fbbf24', '#fbbf24', '#fb7185', '#fb7185', '#fb7185'];
const STRIP_MUTED = '#94a3b8';

function popupHtml(p: Record<string, unknown>, windUnit: WindSpeedUnit): string {
    const category = cycloneCategory(p.maxwind);
    const wind = typeof p.maxwind === 'number' ? p.maxwind : null;
    const valid = String(p.fldatelbl ?? p.datelbl ?? p.validtime ?? '');
    const advisory = p.advisnum ? `advisory ${p.advisnum}` : formatAdvisoryTime(p.advdate);
    const name = bareStormName(p.stormname) || 'Tropical cyclone';
    const speed = wind === null ? null : windParts(wind, { windSpeedUnit: windUnit });
    // NHC forecast points carry the central pressure as `mslp` (mb) where it is forecast.
    const mslp = Number(p.mslp ?? p.MSLP);
    const pressure = Number.isFinite(mslp) && mslp > 800 ? formatPressureMb(mslp, getSettings()).split(' ') : null;
    return popCard(
        popHeader({
            icon: 'spiral',
            tone: category ? STRIP_COLORS[category.step] : undefined,
            title: category ? `${category.label} ${name}` : name,
            subtitle: [valid && `Forecast for ${valid}`, advisory].filter(Boolean).join(', '),
        })
        + (speed || pressure ? popReadings([
            ...(speed ? [{ label: 'Wind', ...speed }] : []),
            ...(pressure ? [{ label: 'Pressure', value: pressure[0], unit: pressure[1] }] : []),
        ]) : '')
        + (category ? popScale(STRIP_STEPS.map((label, i) => ({ label, color: i <= category.step ? STRIP_COLORS[i] : STRIP_MUTED })), category.step, category.label) : '')
        + popFoot(popExternalLink('NHC advisory', 'https://www.nhc.noaa.gov/')),
        { size: 'mdw' },
    );
}

export function useTropicalCycloneLayer({ map, show, windSpeedUnit }: { map: MapLibreMap | null; show: boolean; windSpeedUnit: WindSpeedUnit }): CycloneStatus {
    const [status, setStatus] = useState<CycloneStatus>({ level: 'idle', message: '' });
    const unitRef = useRef(windSpeedUnit);
    useEffect(() => { unitRef.current = windSpeedUnit; }, [windSpeedUnit]);
    useEffect(() => {
        if (!map || !show) return;
        let disposed = false;
        let inFlight = false;
        let data: CycloneCollection | null = null;
        let updatedAt: number | undefined;
        let popup: MapPopupHandle | null = null;
        const controller = new AbortController();
        const render = () => {
            if (!disposed && data && ensureOverlayLayers(map, SOURCE, defs)) setOverlayData(map, SOURCE, data);
        };
        const load = async () => {
            if (inFlight || disposed) return;
            inFlight = true;
            if (!data) setStatus({ level: 'loading', message: 'Loading NOAA/NHC forecasts…' });
            try {
                const next = await fetchCycloneForecasts(controller.signal);
                if (disposed) return;
                data = next;
                updatedAt = Date.now();
                popup?.remove();
                render();
                const storms = new Set(next.features.map(f => `${f.properties.basin}:${f.properties.stormnum ?? f.properties.stormname}`));
                setStatus({ level: next.features.length ? 'ready' : 'empty', updatedAt,
                    message: next.features.length ? `${storms.size} active ${storms.size === 1 ? 'cyclone' : 'cyclones'} · latest advisory` : 'No active NHC cyclone forecasts',
                });
            } catch {
                if (!disposed) setStatus({ level: 'error', updatedAt, message: data ? 'Refresh failed · showing last loaded advisory' : 'NOAA/NHC forecasts unavailable · retrying in 5 min' });
            } finally { inFlight = false; }
        };
        const click = (event: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }) => {
            const ids = ['points', 'track', 'cone'].map(suffix => `${SOURCE}-${suffix}`).filter(id => map.getLayer(id));
            if (!ids.length) return;
            const features = map.queryRenderedFeatures([[event.point.x - 5, event.point.y - 5], [event.point.x + 5, event.point.y + 5]], { layers: ids });
            const feature = features.find(f => f.properties.kind === 'point') ?? features[0];
            if (!feature) return;
            const p = feature.properties;
            popup?.remove();
            popup = openMapPopup(map, Popup, event.lngLat, { html: popupHtml(p, unitRef.current) });
        };
        const stopRecovery = subscribeStyleRecovery(map, render);
        map.on('click', click);
        void load();
        const interval = window.setInterval(() => { void load(); }, 300000);
        return () => {
            disposed = true;
            controller.abort();
            window.clearInterval(interval);
            stopRecovery();
            map.off('click', click);
            popup?.remove();
            removeOverlay(map, SOURCE, defs.map(def => def.id));
        };
    }, [map, show]);
    return show ? status : { level: 'idle', message: '' };
}
