'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RawTileSample } from './useRadarMapLibreLayer';
import type { ImageSource, Map as MapLibreMap } from 'maplibre-gl';
import { EDGEWARN_API_ROUTES } from '@/config/api';
import { STORMPROB_COLORMAP, STORMPROB_MATCH_TOLERANCE_MS } from '@/config/stormProb';
import {
    fetchStormProbField,
    fetchStormProbTimestamps,
    pickStormProbTimestamp,
    stormProbImage,
    type StormProbImage,
} from '@/utils/stormprob/field';
import { subscribeStyleRecovery } from './styleRecovery';
import { LAYER_SLOT } from './layerOrder';
import { ensureRasterLayer, removeSlottedLayer } from './geojsonUtils';

interface UseStormProbMapLibreLayerProps {
    map: MapLibreMap | null;
    /** EdgeWARN Core base URL. */
    apiUrl: string;
    isConnected: boolean;
    show: boolean;
    opacity: number;
    /** The EdgeWARN frame on the timeline; null shows nothing (radar mode away from any frame). */
    frameTimestamp: string | null;
    /** Newest EdgeWARN frame: the field list is read again when it changes. */
    newestFrame: string | null;
    /**
     * Whether the connected Core publishes StormProb fields (false: no route, no fields written yet, or
     * the list could not be read); null while no server is connected or the new one has not answered.
     */
    onAvailability: (available: boolean | null) => void;
}

type Frame = { url: string; image: StormProbImage } | null;

const SOURCE_ID = 'stormprob-field';
const LAYER_ID = 'stormprob-field';
/** Decoded frames kept for scrubbing back and forth. */
const CACHE_SIZE = 12;
const ROUTE = EDGEWARN_API_ROUTES.stormProbFields;

function toDataUrl(image: StormProbImage): string {
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')!.putImageData(new ImageData(image.rgba, image.width, image.height), 0, 0);
    return canvas.toDataURL('image/png');
}

function removeField(map: MapLibreMap): void {
    if (!map.isStyleLoaded()) return;
    removeSlottedLayer(map, LAYER_ID, SOURCE_ID);
}

function syncField(map: MapLibreMap, frame: Frame, opacity: number): void {
    if (!frame) {
        removeField(map);
        return;
    }
    const source = map.getSource(SOURCE_ID) as ImageSource | undefined;
    if (source) source.updateImage({ url: frame.url, coordinates: frame.image.coordinates });
    else map.addSource(SOURCE_ID, { type: 'image', url: frame.url, coordinates: frame.image.coordinates });
    ensureRasterLayer(map, { id: LAYER_ID, source: SOURCE_ID, slot: LAYER_SLOT.rasterModel }, { 'raster-opacity': opacity, 'raster-fade-duration': 0 });
}

/**
 * EdgeWARN StormProb: the chance each point is crossed by a storm 15 to 60 minutes after the scan,
 * one field per EdgeWARN frame. The field list is also read while the layer is off, on each new frame
 * until the Core publishes fields, so the layer picker can say when it does not serve them yet.
 * Everything is keyed by the endpoint, so switching servers never shows the last server's answer.
 */
export function useStormProbMapLibreLayer({
    map, apiUrl, isConnected, show, opacity, frameTimestamp, newestFrame, onAvailability,
}: UseStormProbMapLibreLayerProps) {
    const [listing, setListing] = useState<{ apiUrl: string; list: string[] } | null>(null);
    const [fields, setFields] = useState<{ entries: Map<string, Frame>; last: string | null }>({ entries: new Map(), last: null });
    const availableRef = useRef<string | null>(null);
    const opacityRef = useRef(opacity);
    const onAvailabilityRef = useRef(onAvailability);
    useEffect(() => { opacityRef.current = opacity; }, [opacity]);
    useEffect(() => { onAvailabilityRef.current = onAvailability; }, [onAvailability]);

    // A new endpoint, or none, is unknown until it answers.
    useEffect(() => {
        availableRef.current = null;
        onAvailabilityRef.current(null);
    }, [apiUrl, isConnected]);

    useEffect(() => {
        if (!isConnected) return;
        // Off: once this endpoint is known to publish fields, the list waits until the layer is on.
        if (!show && availableRef.current === apiUrl) return;
        const controller = new AbortController();
        const report = (list: string[] | null) => {
            // Core writes a field every scan, quiet ones included, so an empty list means the producer is not running.
            const available = list !== null && list.length > 0;
            availableRef.current = available ? apiUrl : null;
            onAvailabilityRef.current(available);
            setListing({ apiUrl, list: list ?? [] });
        };
        fetchStormProbTimestamps(apiUrl, ROUTE, controller.signal).then(report).catch((err) => {
            if (controller.signal.aborted) return;
            console.warn('StormProb field list failed', err);
            report(null);
        });
        return () => controller.abort();
    }, [apiUrl, isConnected, show, newestFrame]);

    const published = listing?.apiUrl === apiUrl ? listing.list : [];
    const picked = show && isConnected ? pickStormProbTimestamp(frameTimestamp, published, STORMPROB_MATCH_TOLERANCE_MS) : null;
    const target = picked ? `${apiUrl}|${picked}` : null;
    const loaded = target !== null && fields.entries.has(target);
    // The previous field stays up until this one arrives.
    const frame: Frame = !target ? null
        : loaded ? fields.entries.get(target)!
        : fields.last?.startsWith(`${apiUrl}|`) ? fields.entries.get(fields.last) ?? null : null;

    useEffect(() => {
        if (!target || !picked || loaded) return;
        const controller = new AbortController();
        fetchStormProbField(apiUrl, ROUTE, picked, controller.signal).then((field) => {
            const image = stormProbImage(field, STORMPROB_COLORMAP);
            const entry: Frame = image ? { url: toDataUrl(image), image } : null;
            setFields((prev) => {
                const entries = new Map(prev.entries).set(target, entry);
                while (entries.size > CACHE_SIZE) entries.delete(entries.keys().next().value!);
                return { entries, last: target };
            });
        }).catch((err) => {
            if (!controller.signal.aborted) console.warn(`StormProb field ${picked} failed`, err);
        });
        return () => controller.abort();
    }, [apiUrl, target, picked, loaded]);

    useEffect(() => {
        if (!map) return;
        const sync = () => {
            if (!map.isStyleLoaded()) return;
            syncField(map, frame, opacityRef.current);
        };
        sync();
        return subscribeStyleRecovery(map, sync);
    }, [map, frame]);

    useEffect(() => {
        if (!map) return;
        return () => removeField(map);
    }, [map]);

    useEffect(() => {
        if (!map || !map.isStyleLoaded()) return;
        if (map.getLayer(LAYER_ID)) map.setPaintProperty(LAYER_ID, 'raster-opacity', opacity);
    }, [map, opacity]);

    /** The cursor readout: the drawn probability in percent, or null where the map shows none. */
    const getValueAt = useCallback((latlng: { lat: number; lng: number }): RawTileSample | null => {
        const p = frame?.image.probabilityAt(latlng.lat, latlng.lng) ?? null;
        return p === null ? null : { value: Math.round(p * 100) };
    }, [frame]);

    return { getValueAt };
}
