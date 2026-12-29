'use client';

import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { fetchRiverDetail, fetchRiverGauges, fetchRiverHorizon, type RiverHorizon } from '@/utils/api/nwps';
import { clampToRange } from '@/utils/helpers/math';
import { placeInSeries } from '@/utils/helpers/series';
import { buildHydrograph, type Hydrograph } from '@/utils/rivers/hydrograph';
import { forecastPeak, formatStage, type RiverDetail, type RiverGauge } from '@/utils/rivers/riverStage';
import { closeOpenPopups, type MapPopupHandle } from '../popups/mapPopup';
import { setHydrographMapTime } from '../popups/popupHydrograph';
import { attachSeriesScrub } from '../popups/popupSeries';
import { riverMarks } from '../rivers/riverMarkPaths';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData } from './geojsonOverlay';
import { LAYER_SLOT } from './layerOrder';
import { interceptMarkerClick } from './markerClick';
import { CREST_ACTION, riverClock, riverHour, riverPopupHtml, setRiverMapTime, type RiverDetailState } from './riverPopup';
import { horizonDays, isElevated, riverFeature, type RiverCursor } from './riverStageMaplibre';
import { ensureRiverMarkImage } from './spriteImages';
import { subscribeStyleRecovery } from './styleRecovery';

interface UseRiverStageMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    /** The timeline's frame, which may be a forecast hour past the observed ones. */
    mapTimestamp: string | null;
    /** Newest observed frame time (ms): later frames are forecast. */
    observedEndMs: number | null;
    /** The last frame the timeline can show (ms). */
    timelineEndMs: number | null;
    /** Move the map's time. */
    onSeek: (ms: number) => void;
}

const ELEVATED_ID = 'river-stage-elevated';
const QUIET_ID = 'river-stage-quiet';
const LAYER_IDS = [ELEVATED_ID, QUIET_ID];
/** From this zoom the gauges with no flooding fill in; from the next the elevated ones carry their level. */
const QUIET_FROM_ZOOM = 7;
const LABELS_FROM_ZOOM = 8;
/** NOAA rebuilds the gauge table about every 10 minutes. */
const REFRESH_MS = 10 * 60 * 1000;
/** A press this near a mark (CSS px) opens it: a fingertip covers more than the mark is wide. */
const PRESS_PX = 8;
/** Closer to now than this the map time adds nothing to "Now". */
const SAME_TIME_MS = 30 * 60 * 1000;

const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });

function ensureLayers(map: MapLibreMap): boolean {
    for (const { id, mark } of riverMarks()) ensureRiverMarkImage(map, id, mark);
    return ensureOverlayLayers(map, QUIET_ID, [{
        id: QUIET_ID,
        kind: 'symbol',
        slot: LAYER_SLOT.observations,
        minzoom: QUIET_FROM_ZOOM,
        layout: {
            'icon-image': ['get', '_icon'],
            'icon-size': ['interpolate', ['linear'], ['zoom'], QUIET_FROM_ZOOM, 0.7, 11, 1],
            // The dot's image already has clear space around it to press.
            'icon-padding': 0,
        },
    }]) && ensureOverlayLayers(map, ELEVATED_ID, [{
        id: ELEVATED_ID,
        kind: 'symbol',
        slot: LAYER_SLOT.observations,
        layout: {
            'icon-image': ['get', '_icon'],
            'icon-size': ['interpolate', ['linear'], ['zoom'], 3, 0.5, 7, 0.85, 11, 1.1],
            // Every flooding gauge shows at every zoom, the worst on top.
            'icon-allow-overlap': true,
            'symbol-sort-key': ['get', '_rank'],
            'text-field': ['step', ['zoom'], '', LABELS_FROM_ZOOM, ['get', '_label']],
            'text-size': 11,
            'text-anchor': 'top',
            'text-offset': [0, 1.5],
            'text-optional': true,
        },
        paint: { 'text-color': '#e2e8f0', 'text-halo-color': '#060c1a', 'text-halo-width': 1.5 },
    }]);
}

/** The gauge drawn nearest `point`, within a fingertip of it. */
function gaugeAt(map: MapLibreMap, gauges: ReadonlyMap<string, RiverGauge>, point: { x: number; y: number }): RiverGauge | null {
    const layers = LAYER_IDS.filter((id) => map.getLayer(id));
    if (layers.length === 0) return null;
    const box: [[number, number], [number, number]] = [[point.x - PRESS_PX, point.y - PRESS_PX], [point.x + PRESS_PX, point.y + PRESS_PX]];
    let best: RiverGauge | null = null;
    let bestDistance = Infinity;
    for (const feature of map.queryRenderedFeatures(box, { layers })) {
        const gauge = gauges.get(String(feature.properties.lid));
        if (!gauge) continue;
        const at = map.project([gauge.lon, gauge.lat]);
        const distance = Math.hypot(at.x - point.x, at.y - point.y);
        if (distance < bestDistance) {
            best = gauge;
            bestDistance = distance;
        }
    }
    return best;
}

/**
 * Official river stages and forecasts (NOAA NWPS). A gauge at or headed for flood shows at every zoom. The layer
 * follows the timeline: past now, each mark shows the level forecast by the map's time as solid, and an open gauge
 * marks that time on its chart.
 */
export function useRiverStageMapLibreLayer({ map, show, mapTimestamp, observedEndMs, timelineEndMs, onSeek }: UseRiverStageMapLibreLayerProps) {
    const mapMs = mapTimestamp ? timestampToMs(mapTimestamp) : null;
    const aheadMs = mapMs !== null && observedEndMs !== null ? mapMs - observedEndMs : 0;
    const days = aheadMs > 0 ? horizonDays(aheadMs) : null;
    const before = days?.before ?? 0;
    const after = days?.after ?? 0;

    const popupRef = useRef<MapPopupHandle | null>(null);
    const openRef = useRef<{ detail: RiverDetail; chart: Hydrograph | null } | null>(null);
    const gaugesRef = useRef<Map<string, RiverGauge>>(new Map());
    const horizonsRef = useRef<Map<number, RiverHorizon>>(new Map());
    /** Redraws the marks for the map's time, fetching the day layers around it first; set while the layer is on. */
    const onTimeRef = useRef<(() => void) | null>(null);
    const latest = useRef({ mapMs, aheadMs, before, after, timelineEndMs, onSeek });
    useEffect(() => { latest.current = { mapMs, aheadMs, before, after, timelineEndMs, onSeek }; });

    useEffect(() => {
        if (!map || !show) return;
        let disposed = false;
        let ready = false;
        const controller = new AbortController();
        const horizons = horizonsRef.current;
        /** Day layers on their way, so playback does not ask again on every frame. */
        const asked = new Set<number>();

        const cursorOf = (): RiverCursor | null => {
            const time = latest.current;
            if (time.mapMs === null || time.aheadMs <= 0) return null;
            return { t: time.mapMs, before: horizons.get(time.before) ?? null, after: horizons.get(time.after) ?? null };
        };

        const draw = (what: 'all' | 'time'): void => {
            if (!ready) return;
            const all = [...gaugesRef.current.values()];
            const cursor = cursorOf();
            setOverlayData(map, ELEVATED_ID, collection(all.filter(isElevated).map((gauge) => riverFeature(gauge, cursor, riverHour))));
            // The quiet gauges are the many, and no map time changes them.
            if (what === 'all') setOverlayData(map, QUIET_ID, collection(all.filter((gauge) => !isElevated(gauge)).map((gauge) => riverFeature(gauge, null, riverHour))));
        };

        const load = async (): Promise<void> => {
            try {
                const gauges = await fetchRiverGauges(controller.signal);
                if (disposed) return;
                gaugesRef.current = new Map(gauges.map((gauge) => [gauge.lid, gauge]));
                horizons.clear();
                draw('all');
                loadHorizons();
            } catch {
                // A failed refresh keeps the gauges already drawn.
            }
        };

        const loadHorizons = (): void => {
            const time = latest.current;
            for (const day of [time.before, time.after]) {
                if (day < 1 || horizons.has(day) || asked.has(day)) continue;
                asked.add(day);
                void fetchRiverHorizon(day, controller.signal).then((horizon) => {
                    if (disposed) return;
                    horizons.set(day, horizon);
                    draw('time');
                }, () => {
                    // Without the day layer the marks keep what is known: now, and the whole forecast's high.
                }).finally(() => asked.delete(day));
            }
        };

        const open = (gauge: RiverGauge): void => {
            closeOpenPopups();
            let left = false;
            let state: RiverDetailState = 'loading';
            const crestOf = (): number | null => {
                if (state === 'loading' || state === null) return null;
                const crest = forecastPeak(state.forecast, Date.now())?.point.t ?? null;
                const { timelineEndMs: end } = latest.current;
                return crest !== null && end !== null && crest > Date.now() && crest <= end ? crest : null;
            };
            const html = () => riverPopupHtml(gauge, state, Date.now(), crestOf() !== null);
            const opened = openOverlayPopup(map, popupRef, { lng: gauge.lon, lat: gauge.lat }, html, {
                onClose: () => { left = true; openRef.current = null; },
                onAction: (action) => {
                    const crest = crestOf();
                    if (action === CREST_ACTION && crest !== null) latest.current.onSeek(crest);
                },
            });
            void opened.then((popup) => popup?.keepInView());
            void Promise.all([opened, fetchRiverDetail(gauge.lid).catch(() => null)]).then(([popup, detail]) => {
                if (left || disposed || !popup?.isOpen()) return;
                state = detail;
                popup.setHtml(html());
                popup.keepInView();
                if (!detail) return;
                const chart = buildHydrograph(detail, Date.now());
                openRef.current = { detail, chart };
                syncMapTime(popup, openRef.current, latest.current);
                if (chart) {
                    attachSeriesScrub(popup.element, chart.points, (point) => `${formatStage(point.v, detail.units)}${point.t > chart.forecastFrom ? ' forecast' : ''}, ${riverClock(point.t)}`, chart.scale);
                }
            });
        };

        const stopClicks = interceptMarkerClick(map, (point) => gaugeAt(map, gaugesRef.current, point), open);
        const onEnter = (): void => { map.getCanvas().style.cursor = 'pointer'; };
        const onLeave = (): void => { map.getCanvas().style.cursor = ''; };
        for (const id of LAYER_IDS) {
            map.on('mouseenter', id, onEnter);
            map.on('mouseleave', id, onLeave);
        }
        const stopRecovery = subscribeStyleRecovery(map, () => {
            ready = ensureLayers(map);
            draw('all');
        }, { initial: true });
        void load();
        const interval = window.setInterval(() => void load(), REFRESH_MS);
        onTimeRef.current = () => {
            loadHorizons();
            draw('time');
        };

        return () => {
            disposed = true;
            onTimeRef.current = null;
            controller.abort();
            window.clearInterval(interval);
            stopRecovery();
            stopClicks();
            for (const id of LAYER_IDS) {
                map.off('mouseenter', id, onEnter);
                map.off('mouseleave', id, onLeave);
            }
            onLeave();
            popupRef.current?.remove();
            popupRef.current = null;
            for (const id of LAYER_IDS) removeOverlay(map, id, [id]);
        };
    }, [map, show]);

    // The map's time moved: redraw the marks when it is (or was) ahead of now, and mark it on an open gauge.
    const cursorMs = aheadMs > 0 ? mapMs : null;
    useEffect(() => { onTimeRef.current?.(); }, [cursorMs]);
    useEffect(() => {
        if (popupRef.current && openRef.current) syncMapTime(popupRef.current, openRef.current, { mapMs });
    }, [mapMs]);
}

function syncMapTime(popup: MapPopupHandle, open: { detail: RiverDetail; chart: Hydrograph | null }, { mapMs }: { mapMs: number | null }): void {
    const t = mapMs !== null && Math.abs(mapMs - Date.now()) > SAME_TIME_MS ? mapMs : null;
    setRiverMapTime(popup.element, open.detail, t);
    const x = t === null || !open.chart ? null : placeInSeries(open.chart.scale, { t, v: open.chart.scale.lo })[0];
    setHydrographMapTime(popup.element, x === null || x !== clampToRange(x, 0, 1) ? null : x);
}
