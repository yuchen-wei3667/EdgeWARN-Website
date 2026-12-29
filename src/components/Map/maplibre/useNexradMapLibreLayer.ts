'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap, Marker as MapLibreMarker } from 'maplibre-gl';
import type { CutField } from '@edgewarn/web-utils/nexrad';
import type {
    Colormap, NexradCardState, NexradElevationOption, NexradLayerStatus, NexradProduct, NexradSample, NexradSelection,
} from '@/types';
import { NEXRAD_PARTIAL_SWEEP } from '@/config/nexrad';
import { formatAngle, NEXRAD_SITES } from '@edgewarn/web-utils/nexrad';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';
import { isTdwrSite, radarStationOf, TDWR_STATIONS } from '@/utils/nexrad/tdwr';
import { readsLevel3 } from '@/utils/nexrad/tdwrVolumes';
import { pickSummaryElevation, playableScans, scanKeyOf } from '@/utils/nexrad/scans';
import type { NexradScan, NexradVolumeVcp } from '@/utils/nexrad/scans';
import type { ElevationSummary, NexradWorkerMessage } from '@/utils/nexrad/protocol';
import {
    NEXRAD_PRODUCT_UNITS, createFallbackNexradColormap, getNexradProductLabel, getNexradValueRange, isSignedNexradProduct,
    nexradDerivationOf, nexradFoldColor, nexradMomentOf, nexradProductGroup, resolveNexradColormap, stationProducts,
} from '../layers/nexrad/nexradProducts';
import { frameMoment, motionVector } from '@/utils/nexrad/velocity';
import type { StormMotion } from '@/utils/nexrad/velocity';
import { useNexradStormTrack } from '../hooks/useNexradStormTrack';
import { NEXRAD_PRIORITY, frameKeyOf, isFrameOf, isLevel3Frame, scanKeyOfFrame } from '../layers/nexrad/NexradFramePipeline';
import type { NexradFramePipeline, NexradSubscription } from '../layers/nexrad/NexradFramePipeline';
import { acquireNexradPipeline, isNexradSupported, nexradBudgetsForDevice, releaseNexradPipeline } from '../layers/nexrad/nexradPipelineSingleton';
import { mapValueToRgba } from '@edgewarn/web-utils/colormap';
import type { NexradVolumesStatus } from '../hooks/useNexradVolumes';
import type { NexradLogRecorder, NexradReceiving } from '../hooks/useNexradFrameLog';
import { getBeforeId, LAYER_SLOT, trackLayer, unregisterLayerSlot } from './layerOrder';
import { NexradMapLibreLayer } from './NexradMapLibreLayer';
import { buildNexradStationHtml, filterNexradSitesByZoom, tdwrSitesWithRoom, type NexradStationVisualState } from './nexradMaplibreRender';
import { getSettings } from '@/hooks/useSettings';
import { formatClock as formatSettingsClock, formatClockTime } from '@/utils/units/displayUnits';
import { timestampToMs } from '@edgewarn/web-utils/time';

/** Radar mode state owned by the page: the open station, its volumes, and where to report what the layer loads. */
export interface NexradRadarBridge {
    siteId: string | null;
    setSiteId: (siteId: string | null) => void;
    product: NexradProduct;
    setProduct: (product: NexradProduct) => void;
    angle: number;
    setAngle: (angle: number) => void;
    /** Take the folds out of radial velocity. Storm-relative velocity and shear always do. */
    dealias: boolean;
    setDealias: (on: boolean) => void;
    /** The storm motion set by the user, or null to follow the NWS storm track. */
    stormMotion: StormMotion | null;
    setStormMotion: (motion: StormMotion | null) => void;
    volumes: NexradVolume[];
    volumesStatus: NexradVolumesStatus;
    /** The scans of the chosen tilt (the timeline's frames, with missing volumes and cuts still to come). */
    scans: readonly NexradScan[];
    /** The scan under the timeline cursor; null puts the newest one on screen. */
    scan: NexradScan | null;
    /** Load every scan's frame (Play pressed). */
    preload: boolean;
    log: NexradLogRecorder;
    /** The cut being received on the newest volume, for the elevation list's percentages. */
    receiving: NexradReceiving | null;
    /** Each volume's unified elevations once read, for the card's elevation list. */
    vcps: Readonly<Record<string, NexradVolumeVcp>>;
}

interface UseNexradMapLibreLayerProps {
    map: MapLibreMap | null;
    /** The WSR-88D stations are on the map. */
    showNexrad: boolean;
    /** The TDWR stations are on the map. */
    showTdwr: boolean;
    opacity: number;
    colormaps: Colormap[];
    currentZoom: number;
    currentTimestamp: string | null;
    radar: NexradRadarBridge;
}

const IDLE_STATUS: NexradLayerStatus = { level: 'idle', message: null };
/** The velocity entry stands for all the velocity products, which the switch below it tells apart. */
const productOptionsOf = (siteId: string) => stationProducts(siteId).map((value) => ({ value, label: value === 'VRADH' ? 'Velocity' : getNexradProductLabel(value) }));
/** No storm motion: storm-relative velocity equals velocity. */
const CALM: StormMotion = { fromDeg: 0, knots: 0 };

/** A scan's time in the zone and clock chosen in Settings › Units and time. */
const formatClock = (ms: number) => formatSettingsClock(ms, getSettings(), true);

const scanRequest = ({ occurrence, level3Scan, level3Product, elevationId }: NexradScan) => ({ occurrence, level3Scan, level3Product, elevationId });

/** The scan to draw: the one under the cursor, the last real one before a missing volume, or the newest one. */
function scanToShow(scans: readonly NexradScan[], cursor: NexradScan | null): NexradScan | null {
    const playable = playableScans(scans).filter((s) => s.kind === 'scan');
    if (!cursor) return playable[playable.length - 1] ?? null;
    if (cursor.kind === 'scan') return cursor;
    return [...playable].reverse().find((s) => s.time <= cursor.time) ?? playable[0] ?? null;
}

function useNexradNativeLayer({ map, showNexrad, showTdwr, opacity, colormaps, currentZoom, radar }: UseNexradMapLibreLayerProps) {
    const {
        siteId: selectedSiteId, setSiteId, product, setProduct, angle, setAngle, dealias, setDealias, stormMotion, setStormMotion,
        volumes, volumesStatus, scans, preload, log, vcps, receiving,
    } = radar;
    const [status, setStatus] = useState<NexradLayerStatus>(IDLE_STATUS);
    const [layerTick, setLayerTick] = useState(0);
    const [shownTick, setShownTick] = useState(0);

    const layerRef = useRef<NexradMapLibreLayer | null>(null);
    const pipelineRef = useRef<NexradFramePipeline | null>(null);
    const markersRef = useRef<MapLibreMarker[]>([]);
    const subsRef = useRef(new Map<string, NexradSubscription>());
    const preloadSubsRef = useRef(new Map<string, NexradSubscription>());
    const badKeysRef = useRef(new Set<string>());
    const opacityRef = useRef(opacity);
    opacityRef.current = opacity;
    const logRef = useRef(log);
    logRef.current = log;

    const supported = typeof window !== 'undefined' && isNexradSupported();
    const active = (showNexrad || showTdwr) && supported;
    const site = selectedSiteId ? radarStationOf(selectedSiteId) : null;
    const tdwr = isTdwrSite(selectedSiteId);
    const budgets = useMemo(() => (typeof window === 'undefined' ? null : nexradBudgetsForDevice()), []);
    const scan = useMemo(() => scanToShow(scans, radar.scan), [scans, radar.scan]);
    const volume = useMemo(() => (scan ? volumes.find((v) => v.id === scan.volumeId) ?? null : null), [volumes, scan]);

    const moment = nexradMomentOf(product);
    const derive = nexradDerivationOf(product, dealias);
    const frameName = frameMoment(moment, derive);
    // Read as soon as any velocity product is on, so storm-relative velocity has its motion the moment it is picked.
    const velocityOn = nexradProductGroup(product) === 'VRADH';
    const stormTrack = useNexradStormTrack(site?.id ?? null, volumes, active && velocityOn);
    const motion = stormMotion ?? stormTrack.track?.motion ?? CALM;
    const foldColor = nexradFoldColor(product);
    const colormap = useMemo(() => resolveNexradColormap(product, colormaps) ?? createFallbackNexradColormap(product), [colormaps, product]);
    const valueRange = useMemo(() => getNexradValueRange(product, colormap), [colormap, product]);

    const visibleSites = useMemo(() => {
        const nexrad = showNexrad ? filterNexradSitesByZoom(NEXRAD_SITES, currentZoom, selectedSiteId) : [];
        return showTdwr ? [...nexrad, ...tdwrSitesWithRoom(TDWR_STATIONS, nexrad, currentZoom, selectedSiteId)] : nexrad;
    }, [currentZoom, selectedSiteId, showNexrad, showTdwr]);

    const cancelAll = useCallback(() => {
        for (const sub of subsRef.current.values()) sub.cancel();
        subsRef.current.clear();
        for (const sub of preloadSubsRef.current.values()) sub.cancel();
        preloadSubsRef.current.clear();
        badKeysRef.current.clear();
    }, []);

    // --- layer lifetime: one custom layer per selected station -----------------------------------
    useEffect(() => {
        if (!map || !active || !site || !budgets) return;
        const pipeline = acquireNexradPipeline();
        pipelineRef.current = pipeline;
        const layer = new NexradMapLibreLayer({
            site,
            budgetBytes: budgets.gpuFrameBytes,
            colormap,
            valueRange,
            foldColor,
            signed: isSignedNexradProduct(product),
            opacity: opacityRef.current,
            onFrameShown: (info) => { logRef.current.shown(scanKeyOfFrame(info.key), info.provisional); setShownTick((t) => t + 1); },
            onFrameContent: (info) => { logRef.current.frame(scanKeyOfFrame(info.key), info); setShownTick((t) => t + 1); },
            onEvict: (keys) => { for (const key of keys) { subsRef.current.delete(key); preloadSubsRef.current.delete(key); } },
            onExpire: () => setLayerTick(t => t + 1),
            onReset: () => { badKeysRef.current.clear(); setLayerTick((t) => t + 1); },
        });
        const add = () => {
            try {
                if (map.getLayer(layer.id)) map.removeLayer(layer.id);
                map.addLayer(layer as unknown as Parameters<MapLibreMap['addLayer']>[0], getBeforeId(map, LAYER_SLOT.rasterModel));
                trackLayer(map, layer.id, LAYER_SLOT.rasterModel);
                layerRef.current = layer;
                setLayerTick((t) => t + 1);
            } catch (error) {
                console.warn('[NEXRAD] Could not add the radar layer:', error);
            }
        };
        if (map.isStyleLoaded()) add();
        else map.once('load', add);
        return () => {
            map.off('load', add);
            cancelAll();
            layerRef.current = null;
            try {
                if (map.getLayer(layer.id)) map.removeLayer(layer.id);
            } catch {
                // Style may be mid-teardown.
            }
            unregisterLayerSlot(map, layer.id);
            pipelineRef.current = null;
            releaseNexradPipeline();
        };
        // The layer is rebuilt only for a different station; product and colours are pushed below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, active, site?.id, budgets, cancelAll]);

    useEffect(() => {
        layerRef.current?.setOpacity(opacity);
    }, [opacity, layerTick]);

    // A product change swaps the colormap. Products drawn from the same frames (dealiased and storm-relative velocity)
    // keep them on screen; otherwise the old frame leaves the map, and the frames of the new choice still in the cache
    // are reported again, because the frame log starts over with every product and tilt.
    const drawnRef = useRef({ frameName, angle });
    useEffect(() => {
        const layer = layerRef.current;
        if (!layer) return;
        layer.setColormap(colormap, valueRange, foldColor, isSignedNexradProduct(product));
        const drawn = drawnRef.current;
        if (drawn.frameName === frameName && drawn.angle === angle) return;
        drawnRef.current = { frameName, angle };
        if (drawn.frameName !== frameName) {
            cancelAll();
            layer.hideFrame();
        }
        layer.reuseFrames((key) => isFrameOf(key, frameName, angle));
    }, [angle, cancelAll, colormap, foldColor, frameName, product, valueRange, layerTick]);

    // The motion is one uniform of the shader, so a change is on the map with the next frame.
    useEffect(() => {
        layerRef.current?.setMotion(product === 'SRV' ? motionVector(motion) : null);
    }, [layerTick, motion, product]);
    const previewMotion = useCallback((next: StormMotion) => { layerRef.current?.setMotion(motionVector(next)); }, []);

    // --- ask for the frame under the cursor -------------------------------------------------------
    useEffect(() => {
        const layer = layerRef.current;
        const pipeline = pipelineRef.current;
        if (!layer || !pipeline || !site || !active) return;
        if (!volume || !scan) {
            if (volumesStatus === 'error') setStatus({ level: 'error', message: "Can't reach NOAA" });
            else if (volumesStatus === 'ready') setStatus({ level: 'error', message: `${site.id} has no recent volumes` });
            else setStatus({ level: 'loading-sweeps', message: `Loading ${site.id} volumes` });
            return;
        }
        const keyOfScan = (s: NexradScan, v: NexradVolume) => frameKeyOf(site.id, v.id, frameName, angle, readsLevel3(v, moment), s.occurrence);
        const key = keyOfScan(scan, volume);
        layer.setTarget(key);
        const playable = playableScans(scans);
        const index = playable.indexOf(scan);
        const neighbours = [playable[index - 1], playable[index + 1]]
            .filter((s): s is NexradScan => !!s && s.kind === 'scan')
            .flatMap((s) => { const v = volumes.find((w) => w.id === s.volumeId); return v ? [keyOfScan(s, v)] : []; });
        layer.pin([key, ...neighbours]);
        // Anything else that was requested for display is no longer wanted.
        for (const [other, sub] of subsRef.current) if (other !== key) { sub.cancel(); subsRef.current.delete(other); }
        const have = layer.has(key);
        if (have && !have.provisional) {
            setStatus((s) => (s.level === 'ready' ? s : { level: 'ready', message: null }));
            return;
        }
        if (subsRef.current.has(key) || badKeysRef.current.has(key)) return;
        if (!have) setStatus({ level: 'loading-sweeps', message: `Loading ${site.id} ${getNexradProductLabel(product)}` });
        subsRef.current.set(key, pipeline.request({
            site: site.id, volume, moment, derive, angle, scan: scanRequest(scan), priority: NEXRAD_PRIORITY.shown, partial: NEXRAD_PARTIAL_SWEEP && !volume.complete,
        }, frameHandlers(key, volume)));
        // frameHandlers reads refs and `moment`, which is listed; it is rebuilt each render, so listing it would re-run this.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, angle, derive, frameName, layerTick, moment, product, scan, scans, site, volume, volumes, volumesStatus]);

    /** Callbacks shared by the frame under the cursor and the preloaded ones. */
    function frameHandlers(key: string, volume: NexradVolume) {
        const layer = layerRef.current;
        const volumeId = volume.id;
        const level3 = readsLevel3(volume, moment);
        return {
            onVcp: ({ vcp, elevations }: { vcp: number; elevations: ElevationSummary[] }) => logRef.current.vcp(volumeId, vcp, elevations),
            onRevision: (r: NexradWorkerMessage & { type: 'revision' }) => {
                layer?.receive(key, r.elevationId, r.revision, r.provisional, r.field);
                logRef.current.time(volumeId, r.elevationId, { ms: r.field.scanTimeMs, source: level3 ? 'product' : 'radial' });
                setStatus({ level: 'ready', message: null });
            },
            onPartial: (p: { field: CutField }) => layer?.receivePartial(key, p.field),
            onIncomplete: () => { badKeysRef.current.add(key); logRef.current.incomplete(scanKeyOfFrame(key)); },
            onDone: () => { subsRef.current.delete(key); preloadSubsRef.current.delete(key); },
            onError: (message: string, unreadable: boolean) => {
                subsRef.current.delete(key);
                preloadSubsRef.current.delete(key);
                badKeysRef.current.add(key);
                setStatus({ level: 'error', message: unreadable ? "Can't read this scan" : `Can't reach NOAA (${message})` });
            },
        };
    }

    // --- velocity on screen: make its shear ready too, and the other way round ------------------------
    // Once the shown scan has loaded, so the first switch between the two is instant. Not for a volume read from chunks,
    // which would be downloaded twice.
    const sibling = derive === 'shear' ? 'dealias' as const : derive === 'dealias' ? 'shear' as const : null;
    useEffect(() => {
        const layer = layerRef.current;
        const pipeline = pipelineRef.current;
        if (!layer || !pipeline || !site || !active || !sibling || !scan || !volume || volume.source === 'chunks' || preload) return;
        const level3 = readsLevel3(volume, moment);
        if (layer.shown !== frameKeyOf(site.id, volume.id, frameName, angle, level3, scan.occurrence)) return;
        const key = frameKeyOf(site.id, volume.id, frameMoment(moment, sibling), angle, level3, scan.occurrence);
        if (layer.has(key)) return;
        const sub = pipeline.request({ site: site.id, volume, moment, derive: sibling, angle, scan: scanRequest(scan), priority: NEXRAD_PRIORITY.preload }, {
            onRevision: (r) => layer.receive(key, r.elevationId, r.revision, r.provisional, r.field),
        });
        return () => sub.cancel();
    }, [active, angle, frameName, moment, preload, scan, shownTick, sibling, site, volume]);

    // --- Play: load every volume's frame -------------------------------------------------------------
    useEffect(() => {
        const layer = layerRef.current;
        const pipeline = pipelineRef.current;
        if (!layer || !pipeline || !site || !active) return;
        if (!preload) {
            for (const sub of preloadSubsRef.current.values()) sub.cancel();
            preloadSubsRef.current.clear();
            return;
        }
        const wanted = new Set<string>();
        for (const s of scans) {
            const v = s.kind === 'scan' ? volumes.find((w) => w.id === s.volumeId) : undefined;
            if (!v) continue;
            const key = frameKeyOf(site.id, v.id, frameName, angle, readsLevel3(v, moment), s.occurrence);
            wanted.add(key);
            const have = layer.has(key);
            if ((have && !have.provisional) || subsRef.current.has(key) || preloadSubsRef.current.has(key) || badKeysRef.current.has(key)) continue;
            preloadSubsRef.current.set(key, pipeline.request({ site: site.id, volume: v, moment, derive, angle, scan: scanRequest(s), priority: NEXRAD_PRIORITY.preload }, frameHandlers(key, v)));
        }
        for (const [key, sub] of preloadSubsRef.current) if (!wanted.has(key)) { sub.cancel(); preloadSubsRef.current.delete(key); }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- frameHandlers is rebuilt each render and reads refs; listing it would re-run the preload every render.
    }, [active, angle, derive, frameName, layerTick, moment, preload, scans, site, volumes]);

    // --- read one Level III volume's tilts, so the timeline knows the finished volumes' scans ------------------
    // Without it, a station opened on its live volume would list one estimated scan per finished volume until a frame
    // of one of them was read; this needs only the product headers of the newest one. A TDWR's listing already has them all.
    const level3Probe = useMemo(() => {
        if (tdwr) return null;
        const finished = volumes.filter((v) => readsLevel3(v, moment));
        if (!finished.length || finished.some((v) => vcps[v.id]?.elevations.some((e) => e.startMs !== undefined))) return null;
        return finished[finished.length - 1];
    }, [moment, tdwr, vcps, volumes]);
    useEffect(() => {
        const pipeline = pipelineRef.current;
        if (!pipeline || !site || !active || !level3Probe) return;
        const volumeId = level3Probe.id;
        const sub = pipeline.probeVcp(site.id, level3Probe, NEXRAD_PRIORITY.neighbour, {
            onVcp: ({ vcp, elevations }) => logRef.current.vcp(volumeId, vcp, elevations),
        }, moment);
        return () => sub.cancel();
    }, [active, layerTick, level3Probe, moment, site]);

    // --- follow the volume that is still arriving, for the Receiving state ------------------------------
    const liveVolume = useMemo(() => {
        const real = volumes.filter((v) => v.source !== 'missing');
        const newest = real[real.length - 1];
        return newest && newest.source === 'chunks' && !newest.complete ? newest : null;
    }, [volumes]);
    const liveId = liveVolume?.id ?? null;
    useEffect(() => {
        const pipeline = pipelineRef.current;
        if (!pipeline || !site || !active || !liveVolume || preload) return;
        const volumeId = liveVolume.id;
        const sub = pipeline.follow(site.id, liveVolume, {
            onProgress: (p) => logRef.current.receiving({ volumeId, elevationId: p.elevationId, angle: p.angle, fraction: p.fraction }),
            onDone: () => logRef.current.receiving(null),
            onError: () => logRef.current.receiving(null),
        });
        return () => { sub.cancel(); logRef.current.receiving(null); };
        // One follower per live volume; chunk lists growing do not restart it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active, liveId, preload, site, layerTick]);

    useEffect(() => {
        if (!active) setStatus(IDLE_STATUS);
    }, [active]);

    // --- station markers --------------------------------------------------------------------------
    useEffect(() => {
        if (!map) return;
        for (const marker of markersRef.current) marker.remove();
        markersRef.current = [];
        if (!active) return;
        let cancelled = false;
        void import('maplibre-gl').then(({ Marker }) => {
            if (cancelled) return;
            for (const s of visibleSites) {
                const terminal = isTdwrSite(s.id);
                const state: NexradStationVisualState = selectedSiteId === s.id ? 'selected' : terminal ? 'terminal' : 'available';
                const { html, width, height } = buildNexradStationHtml(s.id, state, currentZoom);
                const element = document.createElement('div');
                element.className = 'ew-nexrad-station-marker';
                element.title = `${s.id} ${s.name}${terminal ? ' (TDWR)' : ''}`;
                element.style.width = `${width}px`;
                element.style.height = `${height}px`;
                element.style.cursor = 'pointer';
                if (selectedSiteId === s.id) element.style.zIndex = '1000';
                element.innerHTML = html;
                element.addEventListener('click', (event) => {
                    event.stopPropagation();
                    setSiteId(s.id);
                });
                const marker = new Marker({ element, anchor: 'center' });
                marker.setLngLat([s.lon, s.lat]);
                marker.addTo(map);
                markersRef.current.push(marker);
            }
        });
        return () => {
            cancelled = true;
            for (const marker of markersRef.current) marker.remove();
            markersRef.current = [];
        };
    }, [active, currentZoom, map, selectedSiteId, setSiteId, visibleSites]);

    // --- card -----------------------------------------------------------------------------------------
    const elevations = volume ? vcps[volume.id]?.elevations : undefined;
    const elevationOptions = useMemo<NexradElevationOption[]>(() => {
        const live = volume && !volume.complete && receiving?.volumeId === volume.id ? receiving : null;
        const liveIndex = live && elevations ? elevations.findIndex((e) => e.id === live.elevationId) : -1;
        // One option per tilt: a SAILS repeat is a scan of the same tilt, reached on the timeline.
        const seen = new Set<string>();
        return (elevations ?? []).flatMap((e, index) => {
            const value = e.nominalAngle.toFixed(2);
            if (seen.has(value)) return [];
            seen.add(value);
            const carries = e.moments.includes(moment);
            // A finished volume has every cut; a live one has the cuts before the one being received.
            const received = !carries ? null
                : !volume || volume.complete ? 1
                    : liveIndex < 0 ? 0
                        : index < liveIndex ? 1 : index === liveIndex ? live!.fraction : 0;
            return [{
                value,
                label: formatAngle(e.nominalAngle),
                disabled: !carries,
                received,
            }];
        });
    }, [elevations, moment, receiving, volume]);

    const shown = layerRef.current?.shownMeta() ?? null;
    // The scan on screen: its own time, which SAILS scan of the volume it is, and whether it is still arriving.
    const shownScanKey = shown ? scanKeyOfFrame(shown.key) : null;
    const shownScan = shownScanKey ? scans.find((s) => scanKeyOf(s) === shownScanKey) ?? null : null;
    const arriving = !!shownScan && !!shown && receiving?.volumeId === shownScan.volumeId && receiving.elevationId === shown.elevationId && receiving.fraction < 1;
    // With dealiasing off, a scan that has no Level II file yet still comes from the NWS already dealiased: say which it is.
    const folds = !shown || moment !== 'VEL' || derive ? null : isLevel3Frame(shown.key) ? 'nws' as const : 'raw' as const;
    const acquisition = useMemo(() => (shown ? {
        folds,
        time: formatClock(shown.scanTimeMs),
        provisional: shown.provisional,
        repeat: shownScan && shownScan.count > 1 ? `${tdwr ? 'Sweep' : 'SAILS'} ${shownScan.occurrence + 1}/${shownScan.count}` : null,
        arriving,
    } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `shown` is read from the layer each render; its key, revision and tick say when it changed.
    [shown?.key, shown?.revision, shownTick, shownScan?.count, arriving, folds]);

    const selection = useMemo<NexradSelection | null>(() => (site ? {
        siteId: site.id, timestamp: volume ? volume.id : null, elevation: angle.toFixed(2), product,
    } : null), [angle, product, site, volume]);

    const velocity = useMemo<NexradCardState['velocity']>(() => {
        if (!velocityOn) return null;
        const { status: trackStatus, track } = stormTrack;
        const source = stormMotion ? 'manual' : trackStatus !== 'ready' ? trackStatus : track?.motion ? 'tracked' : 'none';
        const trackMs = track ? timestampToMs(track.volumeId) : null;
        return {
            product,
            dealias,
            onDealiasChange: setDealias,
            motion: {
                value: motion, source, trackTime: trackMs === null ? null : formatClockTime(trackMs, getSettings()),
                onPreview: previewMotion, onChange: setStormMotion,
            },
        };
    }, [dealias, motion, previewMotion, product, setDealias, setStormMotion, stormMotion, stormTrack, velocityOn]);

    const cardState = useMemo<NexradCardState | null>(() => {
        if (!site || !selection || !active) return null;
        // The entry the chosen angle resolves to, so the select shows it.
        const resolved = elevations ? pickSummaryElevation(elevations, moment, angle) : null;
        return {
            site,
            selection: { ...selection, elevation: resolved ? resolved.nominalAngle.toFixed(2) : selection.elevation },
            elevationOptions,
            acquisition,
            productOptions: productOptionsOf(site.id),
            productGroup: nexradProductGroup(product),
            velocity,
            onProductChange: setProduct,
            onElevationChange: (value) => setAngle(Number(value)),
            onClose: () => setSiteId(null),
        };
    }, [acquisition, active, angle, elevationOptions, elevations, moment, product, selection, setAngle, setProduct, setSiteId, site, velocity]);

    const getValueAt = useCallback((latlng: { lat: number; lng: number }): NexradSample | null => {
        const layer = layerRef.current;
        if (!layer || !site) return null;
        const hit = layer.getValueAt(latlng.lat, latlng.lng);
        if (!hit) return null;
        const [r, g, b] = mapValueToRgba(hit.value, colormap, valueRange);
        return {
            productName: `${site.id} ${getNexradProductLabel(product)}`,
            value: hit.value,
            units: NEXRAD_PRODUCT_UNITS[product],
            color: `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
            siteId: site.id,
            elevation: hit.elevation.toFixed(1),
            timestamp: formatClock(hit.scanTimeMs),
            beamHeightMeters: hit.beamHeightMeters,
        };
    }, [colormap, product, site, valueRange]);

    return useMemo(() => ({
        cardState,
        status,
        activeColormap: active && site ? colormap : null,
        getValueAt,
    }), [active, cardState, colormap, getValueAt, site, status]);
}

export const useNexradMapLibreLayer = useNexradNativeLayer;
