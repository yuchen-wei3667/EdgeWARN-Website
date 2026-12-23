'use client';

import { subscribeStyleRecovery } from './styleRecovery';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { formatDateUTC } from '@edgewarn/web-utils/time';
import { fetchGaugeHistory, fetchNwisGauges, type FlowReading, type NwisGauge } from '@/utils/api/usgs-nwis';
import { getSettings } from '@/hooks/useSettings';
import { formatClock, formatWeekday } from '@/utils/units/displayUnits';
import { ensureOverlayLayers, openOverlayPopup, setOverlayData, topFeatureAt } from './geojsonOverlay';
import { LAYER_SLOT } from './layerOrder';
import { ensureDropImage } from './spriteImages';
import { popCard, popExternalLink, popFoot, popHeader, popReadings, popRow, popSource } from '../popups/popupHtml';
import { attachSeriesScrub, popSeries, popSeriesLoading } from '../popups/popupSeries';
import type { SeriesPoint } from '@/utils/helpers/series';
import type { MapPopupHandle } from '../popups/mapPopup';

interface UseUsgsGaugeMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
}

const SOURCE_ID = 'usgs-gauges';
const LAYER_ID = 'usgs-gauges';
const MOVE_DEBOUNCE_MS = 600;
const REFRESH_MS = 5 * 60 * 1000;

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/** Log-ish discharge ramp: small creeks blue, big rivers red. */
const DISCHARGE_COLORS = ['#3b82f6', '#22c55e', '#eab308', '#f97316', '#dc2626'] as const;

function dischargeColor(cfs: number): string {
    if (cfs < 10) return DISCHARGE_COLORS[0];
    if (cfs < 100) return DISCHARGE_COLORS[1];
    if (cfs < 1000) return DISCHARGE_COLORS[2];
    if (cfs < 10000) return DISCHARGE_COLORS[3];
    return DISCHARGE_COLORS[4];
}

/** Gauges report every 15 minutes; a reading older than this means the gauge has gone quiet. */
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

/** "12 min old", "3 h old", "2 d old". */
function ageText(ms: number): string {
    const minutes = Math.max(0, Math.round(ms / 60_000));
    if (minutes < 60) return `${minutes} min old`;
    return minutes < 48 * 60 ? `${Math.round(minutes / 60)} h old` : `${Math.round(minutes / 1440)} d old`;
}

const formatFlow = (cfs: number): string => cfs.toLocaleString('en-US', { maximumFractionDigits: 1 });

const HISTORY_LABEL = 'Past 7 days';

/** Still loading, the readings (oldest first), or null when USGS could not be reached. */
type GaugeHistory = 'loading' | readonly SeriesPoint[] | null;

/** `Tue 19:41 EST` in the chosen clock. */
const when = (ms: number): string => {
    const units = getSettings();
    return `${formatWeekday(ms, units)} ${formatClock(ms, units)}`;
};

/** The week's discharge as a chart; a short note when there is too little of it to draw. */
function historyHtml(history: GaugeHistory): string {
    if (history === 'loading') return popSeriesLoading(HISTORY_LABEL);
    if (history === null) return popSource('Discharge history is unavailable right now.');
    if (history.length < 2) return popSource('USGS has no discharge history for this gauge this week.');
    const first = history[0];
    const last = history[history.length - 1];
    let peak = first;
    let low = first;
    for (const point of history) {
        if (point.v > peak.v) peak = point;
        if (point.v < low.v) low = point;
    }
    return popSeries({
        points: history,
        label: HISTORY_LABEL,
        summary: `Peak ${formatFlow(peak.v)} ft³/s`,
        start: formatWeekday(first.t, getSettings()),
        end: formatClock(last.t, getSettings()),
        description: `Discharge from ${when(first.t)} to ${when(last.t)}: low ${formatFlow(low.v)}, peak ${formatFlow(peak.v)}, latest ${formatFlow(last.v)} cubic feet per second.`,
    });
}

/** Station, discharge, the week's history, how old the reading is (amber once the gauge has gone quiet), then USGS. */
function popupHtml(gauge: NwisGauge, now: number, history: GaugeHistory): string {
    const observedMs = gauge.observedAt ? Date.parse(gauge.observedAt) : Number.NaN;
    const age = Number.isFinite(observedMs) ? now - observedMs : null;
    const siteUrl = `https://waterdata.usgs.gov/monitoring-location/USGS-${encodeURIComponent(gauge.site)}/`;
    return popCard(
        popHeader({ icon: 'waves', tone: dischargeColor(gauge.dischargeCfs), title: `USGS ${gauge.site}`, subtitle: formatDateUTC(gauge.observedAt) })
        + popReadings([{ label: 'Discharge', value: formatFlow(gauge.dischargeCfs), unit: 'ft³/s' }])
        + historyHtml(history)
        + (age === null ? '' : popRow('Reading', ageText(age), { tone: age > STALE_AFTER_MS ? 'warn' : undefined }))
        + popFoot(popExternalLink('View on USGS Water Data', siteUrl)),
        { size: 'lg' },
    );
}

const toSeries = (readings: readonly FlowReading[]): SeriesPoint[] => readings.map(({ t, cfs }) => ({ t, v: cfs }));

/** The gauge a drawn drop stands for, read back from its feature. */
function gaugeFrom(feature: GeoJSON.Feature | null): NwisGauge | null {
    const props = feature?.properties;
    const coordinates = feature?.geometry.type === 'Point' ? feature.geometry.coordinates : null;
    if (!props || !coordinates || typeof props.site !== 'string' || typeof props.cfs !== 'number') return null;
    return {
        site: props.site,
        lat: coordinates[1],
        lon: coordinates[0],
        dischargeCfs: props.cfs,
        observedAt: typeof props.at === 'string' ? props.at : null,
    };
}

/** World-pixel size of one 512px tile at zoom 0, the scale `project` uses. */
const WORLD_TILE = 512;
/** From this zoom every gauge is drawn. */
const THIN_UNTIL_ZOOM = 10;
/** Screen cell, in CSS pixels, that keeps one gauge when zoomed out. */
const THIN_CELL_PX = 32;

/**
 * Zoomed out, a dense state draws hundreds of overlapping dots. Keep the largest river in each
 * screen cell so the main stems stay visible, and draw everything once zoomed in.
 */
function thinGauges(gauges: NwisGauge[], zoom: number): NwisGauge[] {
    if (zoom >= THIN_UNTIL_ZOOM) return gauges;
    const scale = (WORLD_TILE * 2 ** zoom) / THIN_CELL_PX;
    const best = new Map<string, NwisGauge>();
    for (const gauge of gauges) {
        const x = Math.floor(((gauge.lon + 180) / 360) * scale);
        const sin = Math.sin((gauge.lat * Math.PI) / 180);
        const y = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale);
        const key = `${x}:${y}`;
        const held = best.get(key);
        if (!held || gauge.dischargeCfs > held.dischargeCfs) best.set(key, gauge);
    }
    return [...best.values()];
}

function featureFor(gauge: NwisGauge): GeoJSON.Feature {
    return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [gauge.lon, gauge.lat] },
        properties: {
            site: gauge.site,
            cfs: gauge.dischargeCfs,
            at: gauge.observedAt,
            _color: dischargeColor(gauge.dischargeCfs),
        },
    };
}

const DROP_IMAGE_PREFIX = 'usgs-drop-';

/** Drops rather than dots, so gauges never read as METAR stations or CoCoRaHS reports. */
function ensureLayers(map: MapLibreMap): boolean {
    for (const color of DISCHARGE_COLORS) ensureDropImage(map, `${DROP_IMAGE_PREFIX}${color}`, color);
    return ensureOverlayLayers(map, SOURCE_ID, [{
        id: LAYER_ID,
        kind: 'symbol',
        slot: LAYER_SLOT.observations,
        layout: {
            'icon-image': ['concat', DROP_IMAGE_PREFIX, ['get', '_color']],
            'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.55, 10, 1],
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
        },
        paint: { 'icon-opacity': 0.95 },
    }]);
}

/**
 * Real-time USGS discharge gauges in view. NWIS is a live feed rather than a time-indexed archive, so
 * the layer ignores the timeline frame and refreshes on its own clock.
 */
export function useUsgsGaugeMapLibreLayer({ map, show }: UseUsgsGaugeMapLibreLayerProps) {
    const popupRef = useRef<MapPopupHandle | null>(null);

    useEffect(() => {
        if (!map) return;
        if (!show) {
            if (map.isStyleLoaded()) setOverlayData(map, SOURCE_ID, EMPTY);
            return;
        }

        let generation = 0;
        let timer: number | null = null;
        let controller: AbortController | null = null;
        let started = false;

        const load = async (): Promise<void> => {
            const bounds = map.getBounds();
            const current = ++generation;
            controller?.abort();
            controller = new AbortController();
            try {
                const gauges = await fetchNwisGauges({
                    west: bounds.getWest(),
                    south: bounds.getSouth(),
                    east: bounds.getEast(),
                    north: bounds.getNorth(),
                }, controller.signal);
                if (current !== generation) return;
                const shown = thinGauges(gauges, map.getZoom());
                setOverlayData(map, SOURCE_ID, { type: 'FeatureCollection', features: shown.map(featureFor) });
            } catch {
                // A failed refresh keeps the dots already drawn.
            }
        };

        const schedule = (): void => {
            if (timer !== null) window.clearTimeout(timer);
            timer = window.setTimeout(() => void load(), MOVE_DEBOUNCE_MS);
        };

        /**
         * The popup opens at once with the chart shimmering, and the week's readings land in it when
         * they arrive. Closing it, or opening another gauge, drops the request.
         */
        const onClick = (event: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }): void => {
            const gauge = gaugeFrom(topFeatureAt(map, event, [LAYER_ID]));
            if (!gauge) return;
            const request = new AbortController();
            let history: GaugeHistory = 'loading';
            const html = () => popupHtml(gauge, Date.now(), history);
            const opened = openOverlayPopup(map, popupRef, event.lngLat, html, { onClose: () => request.abort() });
            const readings = fetchGaugeHistory(gauge.site, request.signal).then(toSeries, () => null);
            void Promise.all([opened, readings]).then(([popup, points]) => {
                if (request.signal.aborted || !popup?.isOpen()) return;
                history = points;
                popup.setHtml(html());
                if (points && points.length >= 2) {
                    attachSeriesScrub(popup.element, points, (point) => `${formatFlow(point.v)} ft³/s · ${when(point.t)}`);
                }
            });
        };

        /**
         * Sources and layers need a loaded style. The layer can be on before that (a URL-restored
         * layer mounts during hydration), so this runs again from style recovery.
         */
        const start = (): void => {
            if (!map.isStyleLoaded() || !ensureLayers(map)) return;
            if (started) return;
            started = true;
            void load();
            map.on('moveend', schedule);
            map.on('click', onClick as never);
        };

        start();
        const stopStyleRecovery = subscribeStyleRecovery(map, start);
        const interval = window.setInterval(() => void load(), REFRESH_MS);

        return () => {
            generation += 1;
            controller?.abort();
            if (timer !== null) window.clearTimeout(timer);
            window.clearInterval(interval);
            stopStyleRecovery();
            map.off('moveend', schedule);
            map.off('click', onClick as never);
            popupRef.current?.remove();
            popupRef.current = null;
            if (started) setOverlayData(map, SOURCE_ID, EMPTY);
        };
    }, [map, show]);
}
