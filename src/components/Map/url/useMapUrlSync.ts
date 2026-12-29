'use client';

import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { useSearchParams } from 'next/navigation';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { LayerState } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import { DEFAULT_GOES_SATELLITE, isGoesSatellite } from '@/config/goes';
import { isTdwrSite } from '@/utils/nexrad/tdwr';
import { isStationProduct } from '../layers/nexrad/nexradProducts';
import { isGoesBandId, isGoesSectorId, DEFAULT_GOES_SECTOR, isGoesCompositeId } from '@edgewarn/web-utils/goes';
import { getDataset, MAP_MODEL_IDS, type EnsembleProduct, type ModelId } from '@edgewarn/web-utils/models';
import { parseModelParams } from '@/utils/models/params';
import { DEFAULT_MAP_PRODUCT } from '../constants';
import { isMrmsProduct } from '../layers/mrms/mrmsSource';
import { DEFAULT_MRMS, mrmsLinkProductId } from './mrmsLinkId';
import { applyOverlayTokens, readOverlayTokens } from './layerTokens';
import { getSettings } from '@/hooks/useSettings';
import { mergeMapUrl, NO_MRMS, parseMapUrl, serializeMapUrl, urlViewKey, type MapUrlArchive, type MapUrlSnapshot, type MapUrlState, type MapUrlView } from './mapUrlState';

/** A burst of pans, scrubs and toggles becomes one write. */
const WRITE_DELAY_MS = 400;
/** The last query the map wrote, for Settings › Layers › Open the map with › Last session. */
const LAST_VIEW_KEY = 'edgewarn-last-map-view';

/**
 * What the map opens with when its address names nothing (Settings › Layers and colours › Open the map with):
 * the last session's query, the saved "My view", or nothing. Null when the default stands.
 */
function startupQuery(): URLSearchParams | null {
    const settings = getSettings();
    let query: string | null = null;
    if (settings.startupView === 'saved') query = settings.savedView;
    else if (settings.startupView === 'last') {
        try { query = window.localStorage.getItem(LAST_VIEW_KEY); } catch { query = null; }
    }
    return query ? new URLSearchParams(query) : null;
}

interface Props {
    layers: LayerStateManager;
    mapInstance: MapLibreMap | null;
    activeLayers: Record<string, LayerState>;
    setActiveLayers: Dispatch<SetStateAction<Record<string, LayerState>>>;
    /** The cursor's frame time when it is off the newest observed frame; null at NOW or while the timeline loads. */
    cursorTime: string | null;
    selectedAlertId: string | null;
    focusedCellId: string | number | null;
    /** The archive window the map shows, as the URL writes it; null when live. */
    archive: MapUrlArchive | null;
    /** A link asks for an archive window (null: live). Called before `onTime`, so the time lands in that window. */
    onArchive: (archive: MapUrlArchive | null) => void;
    /** A link asks for this cursor time (null: none). The map moves there once the timeline has it. */
    onTime: (time: string | null) => void;
    onFocusCell: (id: string | number) => void;
    /** A link names a model that does not exist; the Models window shows the message. */
    onModelError: () => void;
}

/** The URL query the map would write for what it shows now. */
function snapshotOf(p: Props, view: MapUrlView | null): MapUrlSnapshot {
    const { layers } = p;
    const mrmsKeys = Object.keys(p.activeLayers).filter(isMrmsProduct);
    const visible = mrmsKeys.find((key) => p.activeLayers[key].visible) ?? null;
    const run = layers.modelRuns[layers.modelId];
    const modelOn = layers.activeModelField !== null || layers.modelId !== MAP_MODEL_IDS[0];
    return {
        view,
        on: readOverlayTokens(layers),
        // MRMS products load after the page does; until they have, the default stands.
        mrms: mrmsKeys.length ? visible : DEFAULT_MAP_PRODUCT,
        defaultMrms: DEFAULT_MAP_PRODUCT,
        goes: layers.activeGoesProductId,
        goesSatellite: layers.goesSatellite,
        defaultGoesSatellite: DEFAULT_GOES_SATELLITE,
        goesSector: layers.goesSector,
        defaultGoesSector: DEFAULT_GOES_SECTOR,
        model: modelOn ? { dataset: layers.modelId, field: layers.activeModelField } : null,
        run: modelOn && typeof run === 'number' ? run : null,
        product: modelOn ? layers.modelProduct : null,
        nexrad: layers.radarSource === 'nexrad' && layers.nexradSiteId
            ? {
                site: layers.nexradSiteId, product: layers.nexradProduct, angle: layers.nexradAngle,
                raw: !layers.nexradDealias, motion: layers.nexradStormMotion ?? undefined,
            }
            : null,
        time: p.cursorTime,
        archive: p.archive,
        alertId: p.selectedAlertId,
        focusCell: p.focusedCellId === null ? null : String(p.focusedCellId),
    };
}

/**
 * The map's state in its URL. Reads a link once (and again when the address changes to something this hook did
 * not write) and applies it through the setters the UI uses; writes what the map shows with `replaceState`,
 * debounced, so panning never fills the back stack. The address this hook wrote itself is recognised and
 * ignored, so a write never moves the camera or resets a layer.
 */
export function useMapUrlSync(props: Props): void {
    const searchParams = useSearchParams();
    const search = searchParams.toString();
    const { mapInstance, activeLayers, setActiveLayers } = props;
    const { modelId } = props.layers;

    const latest = useRef(props);
    useEffect(() => { latest.current = props; });
    const viewRef = useRef<MapUrlView | null>(null);
    const lastWritten = useRef<string | null>(null);
    const seen = useRef<string | null>(null);

    // What a request asks for that has to wait: the map, the MRMS product list, or the dataset switch.
    const pendingView = useRef<MapUrlView | null>(null);
    const pendingMrms = useRef<string | null>(null);
    const pendingModel = useRef<{ dataset: ModelId | null; run: 'latest' | number | null; product: string | null } | null>(null);

    const settle = useCallback(() => {
        const { layers, mapInstance: map, activeLayers: mrmsLayers, setActiveLayers: setLayers } = latest.current;
        // The run pin and ensemble product belong to a dataset and their setters act on the current one,
        // so they wait until the switch has landed.
        const model = pendingModel.current;
        if (model && (model.dataset === null || model.dataset === layers.modelId)) {
            pendingModel.current = null;
            const ensembles = getDataset(layers.modelId).ensembles as readonly string[];
            if (model.product && ensembles.includes(model.product)) layers.setModelProduct(model.product as EnsembleProduct);
            if (model.run !== null) layers.setModelRun(model.run);
        }
        const mrms = pendingMrms.current;
        if (mrms !== null && Object.keys(mrmsLayers).some(isMrmsProduct)) {
            pendingMrms.current = null;
            const id = mrmsLinkProductId(mrms);
            setLayers((previous) => {
                if (mrms !== NO_MRMS && !previous[id]) return previous;
                return Object.fromEntries(Object.entries(previous).map(([key, state]) => [key, isMrmsProduct(key) ? { ...state, visible: key === id } : state]));
            });
        }
        const view = pendingView.current;
        if (view && map) {
            pendingView.current = null;
            map.jumpTo({ center: [view.lon, view.lat], zoom: view.zoom });
        }
    }, []);

    const apply = useCallback((request: MapUrlState) => {
        const { layers, onArchive, onTime, onFocusCell, onModelError } = latest.current;
        if (request.overlays) {
            const wanted = request.overlays.absolute
                ? request.overlays.on
                : new Set([...readOverlayTokens(layers), ...request.overlays.on]);
            applyOverlayTokens(layers, wanted);
        }
        pendingMrms.current = request.mrms ?? (request.radarOnly ? DEFAULT_MRMS : null);
        pendingView.current = request.view;
        // A position in the link stays in the address until the camera has moved there and reports it.
        if (request.view) viewRef.current = request.view;

        if (request.model || request.modelDataset || request.field) {
            const asked = parseModelParams({ model: request.model, modelDataset: request.modelDataset, field: request.field });
            // An unknown model is said so, naming what there is; no other model is shown in its place.
            layers.setModelRequestError(asked.ok ? null : asked.message);
            if (!asked.ok) onModelError();
            else {
                if (asked.dataset) layers.setModelId(asked.dataset, asked.field ?? undefined);
                else if (asked.field) layers.setActiveModelField(asked.field);
                pendingModel.current = { dataset: asked.dataset, run: request.run, product: request.product };
            }
        }

        if (request.goes && (isGoesBandId(request.goes) || isGoesCompositeId(request.goes))) {
            layers.setActiveGoesProductId(request.goes);
            // Left out for GOES-East, so a link without it means East even where Settings opens on West.
            layers.setGoesSatellite(isGoesSatellite(request.goesSatellite) ? request.goesSatellite : DEFAULT_GOES_SATELLITE);
            if (isGoesSectorId(request.goesSector)) layers.setGoesSector(request.goesSector);
        }
        if (request.nexrad) {
            const { site, product } = request.nexrad;
            if (isTdwrSite(site)) layers.setShowTdwrRadar(true);
            else layers.setShowNexradRadar(true);
            layers.setNexradSiteId(site);
            // A product this station does not have leaves it on reflectivity.
            if (product && isStationProduct(site, product)) layers.setNexradProduct(product);
            if (request.nexrad.angle !== null) layers.setNexradAngle(request.nexrad.angle);
            layers.setNexradDealias(!request.nexrad.raw);
            layers.setNexradStormMotion(request.nexrad.motion ?? null);
        }
        onArchive(request.archive);
        if (!request.archive || request.time) onTime(request.time);
        if (request.focusCell) onFocusCell(/^\d+$/.test(request.focusCell) ? Number(request.focusCell) : request.focusCell);
        settle();
    }, [settle]);

    // The read side: an address this hook did not write is a request.
    const taken = useRef(false);
    useEffect(() => {
        if (search === lastWritten.current || search === seen.current) return;
        const firstRead = seen.current === null;
        seen.current = search;
        taken.current = true;
        // A bare address opens on the startup view: its layers, zoom and place, not its time, alert or cell.
        const startup = firstRead && search === '' ? startupQuery() : null;
        if (startup) {
            apply({ ...parseMapUrl(startup).state, time: null, archive: null, alertId: null, focusCell: null });
            return;
        }
        apply(parseMapUrl(searchParams).state);
    }, [search, searchParams, apply]);

    // Whatever is still waiting is retried as the map, the MRMS list and the dataset arrive.
    useEffect(() => { settle(); }, [settle, mapInstance, activeLayers, modelId, setActiveLayers]);

    // The write side.
    const timer = useRef<number | null>(null);
    const flush = useCallback(() => {
        timer.current = null;
        const written = serializeMapUrl(snapshotOf(latest.current, viewRef.current));
        try { window.localStorage.setItem(LAST_VIEW_KEY, written.toString()); } catch { /* storage blocked */ }
        const next = mergeMapUrl(window.location.search, written).toString();
        if (next === window.location.search.replace(/^\?/, '')) return;
        lastWritten.current = next;
        try { window.history.replaceState(null, '', next ? `?${next}` : window.location.pathname); } catch { /* history unavailable */ }
    }, []);
    const schedule = useCallback(() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, WRITE_DELAY_MS);
    }, [flush]);
    useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

    // The position follows the camera's `moveend`, so a link made before anyone has panned stays clean.
    // `resize()` (on load, and when panels open) also ends in `moveend` without moving; that is not a move.
    useEffect(() => {
        if (!mapInstance) return;
        const cameraOf = (): MapUrlView => {
            const center = mapInstance.getCenter();
            return { lat: center.lat, lon: center.lng, zoom: mapInstance.getZoom() };
        };
        const opened = urlViewKey(cameraOf());
        const onMoveEnd = () => {
            const camera = cameraOf();
            if (viewRef.current === null && urlViewKey(camera) === opened) return;
            viewRef.current = camera;
            schedule();
        };
        mapInstance.on('moveend', onMoveEnd);
        return () => { mapInstance.off('moveend', onMoveEnd); };
    }, [mapInstance, schedule]);

    // Everything else is written when what it says changes, once the first link has been taken.
    const stateKey = serializeMapUrl(snapshotOf(props, null)).toString();
    useEffect(() => {
        if (taken.current && mapInstance) schedule();
    }, [stateKey, mapInstance, schedule]);
}
