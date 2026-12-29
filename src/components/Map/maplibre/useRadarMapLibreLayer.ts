'use client';

import { subscribeStyleRecovery } from './styleRecovery';

import { useCallback, useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap, LayerState } from '@/types';
import { GOES_PRODUCTS, getGoesComposite, GOES_RGB_PRODUCTS, DEFAULT_GOES_SECTOR, getGoesBand, type GoesSectorId } from '@edgewarn/web-utils/goes';
import { MrmsMapLibreLayer } from './MrmsMapLibreLayer';
import { getMrmsPipeline, isMrmsPipelineSupported } from '../layers/mrms/mrmsPipelineSingleton';
import { isMrmsProduct, pickMrmsFrame } from '../layers/mrms/mrmsSource';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { getMrmsBudgets } from '@/config/mrms';
import { GoesMapLibreLayer } from './GoesMapLibreLayer';
import { GoesCompositeMapLibreLayer } from './GoesCompositeMapLibreLayer';
import { getGoesPipeline, getGoesTileCache, isGoesPipelineSupported } from '../layers/goes/goesPipelineSingleton';
import { isGoesS3Product, pickGoesFrame } from '../layers/goes/goesSource';
import { goesSectorStore, type GoesFootprint } from '../layers/goes/goesSectorStore';
import { goesViewKey } from '../layers/goes/goesView';
import { DEFAULT_GOES_SATELLITE, getGoesBudgets, type GoesSatellite } from '@/config/goes';
import { resolveProductColormap } from '../utils/colormapResolution';
import { isStyleReady } from './geojsonUtils';
import { getBeforeId, LAYER_SLOT } from './layerOrder';
import type { LatLng } from './engine';
import { isPhoneClass, readDeviceEnv } from '@/utils/helpers/device';

const GOES = new Set<string>([...GOES_PRODUCTS, ...GOES_RGB_PRODUCTS]);
const MAX_SATELLITE_TILE_ZOOM = 10;
/** Frames offered to a layer to load ahead, nearest first; it takes as many as its device budget allows. */
const PREFETCH_SPAN = 3;

interface Props {
    map: MapLibreMap | null;
    activeLayers: Record<string, LayerState>;
    productTimestamps: Record<string, string[]>;
    currentTimestamp: string | null;
    crisp: boolean;
    colormaps?: Colormap[];
    isPlaying?: boolean;
    /** Load every listed frame of each layer, at the playback level, before playback starts. */
    preload?: boolean;
    /** GOES satellite and sector for bands decoded from S3. */
    goesSatellite?: GoesSatellite;
    goesSector?: GoesSectorId;
    onOverlayUpdate?: (readyProducts: string[]) => void;
    /** A frame's first tile reached the GPU. `frameKey` is the product's key in `productTimestamps`. */
    onFrameContent?: (frameKey: string, timestamp: string) => void;
    /**
     * The frame each drawn layer shows, per `productTimestamps` key (null until its first frame is
     * drawn). Layers that draw nothing, such as GOES zoomed in too far, are left out.
     */
    onShownFrames?: (shown: Record<string, string | null>) => void;
    /** The timeline can be stepped back from the newest scan, so the radar scans before it load ahead too. */
    stepsBack?: boolean;
    /** Report the GOES footprint to the sector outline. Off for the split view's second map. */
    reportFootprint?: boolean;
}

export interface RawTileSample { value: number; pooled?: boolean }

type RadarLayer = MrmsMapLibreLayer | GoesMapLibreLayer | GoesCompositeMapLibreLayer;

/** Render GOES and MRMS exclusively from NOAA S3 data decoded in the browser. */
export function useRadarMapLibreLayer({ map, activeLayers, productTimestamps, currentTimestamp, crisp, colormaps = [], isPlaying = false, preload = false, goesSatellite = DEFAULT_GOES_SATELLITE, goesSector = DEFAULT_GOES_SECTOR, onOverlayUpdate, onFrameContent, onShownFrames, stepsBack = false, reportFootprint = true }: Props) {
    const onFrameContentRef = useRef(onFrameContent);
    useEffect(() => { onFrameContentRef.current = onFrameContent; }, [onFrameContent]);
    const onShownFramesRef = useRef(onShownFrames);
    useEffect(() => { onShownFramesRef.current = onShownFrames; }, [onShownFrames]);
    const shownRef = useRef(new Map<string, string | null>());
    const publishShown = useCallback(() => {
        onShownFramesRef.current?.(Object.fromEntries(shownRef.current));
    }, []);
    const markShown = useCallback((frameKey: string, timestamp: string) => {
        // A report from a layer that has since changed satellite or sector has no entry and is ignored.
        if (!shownRef.current.has(frameKey) || shownRef.current.get(frameKey) === timestamp) return;
        shownRef.current.set(frameKey, timestamp);
        publishShown();
    }, [publishShown]);
    const layersRef = useRef(new Map<string, RadarLayer>());
    const mapRef = useRef<MapLibreMap | null>(null);
    const readyRef = useRef(new Set<string>());
    const sourceRef = useRef(new Map<string, string>());
    const orderSignatureRef = useRef('');
    const publishedReadySignatureRef = useRef<string | null>(null);
    const publishReady = useCallback(() => {
        const readyProducts = [...readyRef.current];
        const signature = readyProducts.join('|');
        if (signature === publishedReadySignatureRef.current) return;
        publishedReadySignatureRef.current = signature;
        onOverlayUpdate?.(readyProducts);
    }, [onOverlayUpdate]);

    useEffect(() => {
        if (!map) return;
        mapRef.current = map;

        const sync = () => {
            const removeLayer = (product: string, layer: RadarLayer) => {
                try {
                    if (map.getLayer(layer.id)) map.removeLayer(layer.id);
                } catch {
                    // Layer may already be gone after a style reload.
                }
                layer.dispose();
                if (reportFootprint && (layer instanceof GoesMapLibreLayer || layer instanceof GoesCompositeMapLibreLayer)) goesSectorStore.setFootprint(null);
                layersRef.current.delete(product);
                sourceRef.current.delete(product);
                orderSignatureRef.current = '';
                if (readyRef.current.delete(product)) publishReady();
            };
            if (!currentTimestamp) {
                for (const [product, layer] of layersRef.current) removeLayer(product, layer);
                return;
            }
            const desired = new Set<string>();
            const ordered: string[] = [];
            for (const [product, state] of Object.entries(activeLayers)) {
                if (!state.visible || (GOES.has(product) && map.getZoom() > MAX_SATELLITE_TILE_ZOOM)) continue;
                if (!isMrmsProduct(product) && !isGoesS3Product(product)) continue;
                const goesComposite = isGoesS3Product(product) ? getGoesComposite(product) : undefined;
                const goesBand = isGoesS3Product(product) ? (getGoesBand(product) ?? goesComposite) : undefined;
                const frames = (goesBand ? productTimestamps[goesViewKey(product, goesSatellite, goesSector)] : productTimestamps[product]) ?? [];
                const timestamp = isMrmsProduct(product)
                    ? pickMrmsFrame(currentTimestamp, frames)
                    : pickGoesFrame(currentTimestamp, frames);
                if (!timestamp) continue;
                const s3Product = isMrmsProduct(product) ? getMrmsProduct(product) : undefined;
                if (isMrmsProduct(product) && (!s3Product || !isMrmsPipelineSupported())) continue;
                if (goesBand && !isGoesPipelineSupported()) continue;
                // A satellite or sector switch counts as a new source, so the ready signal fires again.
                const sourceId = goesBand ? `${goesViewKey(product, goesSatellite, goesSector)}|${timestamp}` : timestamp;
                desired.add(product);
                ordered.push(product);
                let layer = layersRef.current.get(product);
                if (!layer) {
                    // A layer can be added once the style is parsed (`style.load`). `isStyleLoaded()` also waits for every
                    // basemap tile, glyph and sprite, which held the first radar request behind the whole basemap.
                    if (!isStyleReady(map)) continue;
                    const onFirstContent = () => {
                        if (!readyRef.current.has(product)) {
                            readyRef.current.add(product);
                            publishReady();
                        }
                    };
                    const reportFrame = (timestamp: string, frameKey: string = product) => onFrameContentRef.current?.(frameKey, timestamp);
                    const reportShown = (timestamp: string, frameKey: string = product) => markShown(frameKey, timestamp);
                    const onFootprint = reportFootprint
                        ? (footprint: GoesFootprint) => goesSectorStore.setFootprint(footprint)
                        : undefined;
                    if (goesComposite) {
                        const budgets = getGoesBudgets(readDeviceEnv());
                        layer = new GoesCompositeMapLibreLayer({
                            composite: goesComposite,
                            satellite: goesSatellite,
                            sector: goesSector,
                            timestamp,
                            pipeline: getGoesPipeline(),
                            tileCache: getGoesTileCache(),
                            fusedBytes: budgets.gpuTileBytes,
                            opacity: state.opacity,
                            crisp,
                            prefetchFrames: budgets.prefetchFrames,
                            onFirstContent,
                            onFrameContent: reportFrame,
                            onFrameShown: reportShown,
                            onFootprint,
                        });
                    } else if (goesBand && 'band' in goesBand) {
                        layer = new GoesMapLibreLayer({
                            band: goesBand,
                            satellite: goesSatellite,
                            sector: goesSector,
                            timestamp,
                            colormap: resolveProductColormap(product, colormaps),
                            pipeline: getGoesPipeline(),
                            opacity: state.opacity,
                            crisp,
                            prefetchFrames: getGoesBudgets(readDeviceEnv()).prefetchFrames,
                            onFirstContent,
                            onFrameContent: reportFrame,
                            onFrameShown: reportShown,
                            onFootprint,
                        });
                    } else if (s3Product) {
                        const env = readDeviceEnv();
                        const budgets = getMrmsBudgets(env);
                        layer = new MrmsMapLibreLayer({
                            product: s3Product,
                            timestamp,
                            colormap: resolveProductColormap(product, colormaps),
                            pipeline: getMrmsPipeline(),
                            opacity: state.opacity,
                            crisp,
                            coarseHeavy: isPhoneClass(env),
                            prefetchFrames: budgets.prefetchFrames,
                            onFirstContent,
                            onFrameContent: reportFrame,
                            onFrameShown: reportShown,
                        });
                    } else continue;
                    try {
                        // An orphan with the same id can linger after a style
                        // replacement; drop it before adding ours.
                        if (map.getLayer(layer.id)) map.removeLayer(layer.id);
                    } catch {
                        // Layer may be mid-teardown.
                    }
                    try {
                        map.addLayer(layer as unknown as Parameters<MapLibreMap['addLayer']>[0], getBeforeId(map, LAYER_SLOT.raster));
                    } catch {
                        layer.dispose();
                        continue;
                    }
                    layersRef.current.set(product, layer);
                    sourceRef.current.set(product, sourceId);
                } else {
                    if (sourceRef.current.get(product) !== sourceId) {
                        sourceRef.current.set(product, sourceId);
                        if (readyRef.current.delete(product)) publishReady();
                    }
                }
                if (layer instanceof GoesMapLibreLayer || layer instanceof GoesCompositeMapLibreLayer) {
                    const at = frames.indexOf(timestamp);
                    layer.setView(goesSatellite, goesSector, timestamp).setOpacity(state.opacity).setCrisp(crisp).setPlaying(isPlaying || preload)
                        .setColormap(resolveProductColormap(product, colormaps))
                        .setPrefetch(preload ? [...frames] : at >= 0 ? frames.slice(at + 1, at + 1 + PREFETCH_SPAN) : [])
                        .setPreload(preload);
                } else if (layer instanceof MrmsMapLibreLayer) {
                    const at = frames.indexOf(timestamp);
                    // At the newest scan nothing comes next, and the usual next step is back. Those files are about 2 MB
                    // each, so a phone leaves them until asked.
                    const back = !stepsBack || isPhoneClass(readDeviceEnv()) ? [] : frames.slice(Math.max(0, at - PREFETCH_SPAN), at).reverse();
                    layer.setSource(timestamp).setOpacity(state.opacity).setCrisp(crisp).setPlaying(isPlaying || preload)
                        .setColormap(resolveProductColormap(product, colormaps))
                        .setPrefetch(preload ? [...frames] : at >= 0 ? [...frames.slice(at + 1, at + 1 + PREFETCH_SPAN), ...back] : [])
                        .setPreload(preload);
                }
            }
            // Deterministic product ordering inside the raster slot. Skipped
            // when the order already matches so moveLayer (which itself can
            // emit styledata) doesn't ping-pong with the style handler below.
            const orderSignature = ordered.join('|');
            if (orderSignature !== orderSignatureRef.current) {
                orderSignatureRef.current = orderSignature;
                for (let index = 0; index < ordered.length; index++) {
                    const layer = layersRef.current.get(ordered[index]);
                    if (!layer) continue;
                    const next = ordered.slice(index + 1).map((product) => layersRef.current.get(product)?.id).find(Boolean);
                    try {
                        map.moveLayer(layer.id, next ?? getBeforeId(map, LAYER_SLOT.raster));
                    } catch {
                        // Layer may be mid-teardown; removal pass below handles it.
                    }
                }
            }
            for (const [product, layer] of layersRef.current) {
                if (desired.has(product)) continue;
                removeLayer(product, layer);
            }
            // One entry per drawn layer, keyed like productTimestamps; a layer keeps its shown frame.
            const shown = new Map<string, string | null>();
            for (const product of layersRef.current.keys()) {
                const key = isGoesS3Product(product) ? goesViewKey(product, goesSatellite, goesSector) : product;
                shown.set(key, shownRef.current.get(key) ?? null);
            }
            const changed = shown.size !== shownRef.current.size || [...shown].some(([key, value]) => shownRef.current.get(key) !== value);
            shownRef.current = shown;
            if (changed) publishShown();
        };

        const handleZoom = () => sync();
        const handleStyle = () => {
            // A style replacement drops custom layers from the map. Forget
            // only the entries that are actually gone; entries still present
            // are kept so the sync below doesn't re-add (and collide).
            for (const [product, layer] of [...layersRef.current.entries()]) {
                let present = false;
                try {
                    present = Boolean(map.getLayer(layer.id));
                } catch {
                    present = false;
                }
                if (present) continue;
                layer.dispose();
                layersRef.current.delete(product);
                sourceRef.current.delete(product);
                orderSignatureRef.current = '';
                readyRef.current.delete(product);
            }
            publishReady();
            sync();
        };
        const handleLoad = () => sync();

        sync();
        map.on('zoom', handleZoom);
        map.on('style.load', handleStyle);
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        map.on('load', handleLoad);
        return () => {
            map.off('zoom', handleZoom);
            map.off('style.load', handleStyle);
            stopStyleRecovery();
            map.off('load', handleLoad);
        };
    }, [activeLayers, colormaps, crisp, currentTimestamp, isPlaying, preload, goesSatellite, goesSector, map, productTimestamps, publishReady, publishShown, markShown, stepsBack, reportFootprint]);

    useEffect(() => () => {
        const map = mapRef.current;
        for (const layer of layersRef.current.values()) {
            try {
                if (map?.getLayer(layer.id)) map.removeLayer(layer.id);
            } catch {
                // Map may already be torn down.
            }
            layer.dispose();
        }
        layersRef.current.clear();
        sourceRef.current.clear();
        readyRef.current.clear();
        publishedReadySignatureRef.current = null;
        mapRef.current = null;
    }, []);

    const getRawValueAt = useCallback((product: string, latlng: LatLng): RawTileSample | null => layersRef.current.get(product)?.getRawValueAt(latlng) ?? null, []);
    return { getRawValueAt };
}
