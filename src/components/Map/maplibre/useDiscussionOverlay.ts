'use client';

import { ExpiringMap } from '@/utils/helpers/expiringMap';

import { subscribeStyleRecovery } from './styleRecovery';

import { useEffect, useRef, type MutableRefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { MapClickItem } from '../utils/mapClickContent';
import { openDiscussionModal, type DiscussionModalOptions } from '../utils/discussionModal';
import { activeDiscussionFeatures, createExpiryWatch, discussionFeatureExpiryMs } from '@edgewarn/web-utils/alerts';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData, type OverlayLayerDef } from './geojsonOverlay';
import { popActionLink, popFoot } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';

export type DiscussionFeature = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;

interface DiscussionOverlayOptions {
    map: MapLibreMap | null;
    show: boolean;
    setClickItems?: (source: string, items: MapClickItem[]) => void;
    clearClickItems?: (source: string) => void;
    /** The GeoJSON source id, which is also the key of the click items. */
    sourceId: string;
    layers: OverlayLayerDef[];
    fetchActive: () => Promise<GeoJSON.FeatureCollection>;
    /** Adds paint properties to the active polygons before they are drawn. */
    style?: (polygons: DiscussionFeature[]) => DiscussionFeature[];
    clickItem: (feature: DiscussionFeature, index: number) => MapClickItem;
    closePopup: () => void;
    /** Names the layer in the warning logged when a load fails. */
    label: string;
}

/**
 * An SPC or WPC discussion layer: fetches the active polygons every five minutes, drops each one when it
 * ends, redraws after a style change and offers each polygon to the click picker.
 */
export function useDiscussionOverlay({
    map, show, setClickItems, clearClickItems, sourceId, layers, fetchActive, style, clickItem, closePopup, label,
}: DiscussionOverlayOptions): void {
    const generationRef = useRef(0);

    useEffect(() => {
        if (!map) return;
        if (!show) {
            generationRef.current += 1;
            closePopup();
            removeOverlay(map, sourceId, layers.map((layer) => layer.id));
            clearClickItems?.(sourceId);
            return;
        }
        let cancelled = false;
        const cache = new ExpiringMap<string, GeoJSON.FeatureCollection>();
        let latest: GeoJSON.FeatureCollection | null = null;
        // Redraws when the next discussion ends, so it leaves the map then and not at the next refetch.
        const expiry = createExpiryWatch(() => { if (latest && map.getSource(sourceId)) draw(latest); });
        const draw = (data: GeoJSON.FeatureCollection) => {
            latest = data;
            const now = Date.now();
            const polygons = (activeDiscussionFeatures(data, now).features ?? []).filter(
                (feature): feature is DiscussionFeature => feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon',
            );
            expiry.arm(polygons.map(feature => discussionFeatureExpiryMs(feature, now)), now);
            const features = style ? style(polygons) : polygons;
            if (!ensureOverlayLayers(map, sourceId, layers)) return;
            setOverlayData(map, sourceId, { ...data, features });
            setClickItems?.(sourceId, features.map(clickItem));
        };
        const load = async (refresh = true) => {
            const requestGeneration = ++generationRef.current;
            try {
                const cachedData = cache.get('latest');
                const data = !refresh && cachedData ? cachedData : await fetchActive();
                if (cancelled || requestGeneration !== generationRef.current) return;
                if (data !== cachedData) cache.set('latest', data);
                draw(data);
            } catch (err) {
                console.warn(`Failed to load ${label} layer:`, err);
            }
        };
        void load();
        const interval = window.setInterval(() => void load(), 5 * 60 * 1000);
        const handleStyle = () => {
            void load(false);
        };
        const stopStyleRecovery = subscribeStyleRecovery(map, handleStyle);
        return () => {
            cancelled = true;
            window.clearInterval(interval);
            expiry.clear();
            stopStyleRecovery();
        };
    }, [map, show, setClickItems, clearClickItems, sourceId, layers, fetchActive, style, clickItem, closePopup, label]);

    useEffect(() => () => closePopup(), [closePopup]);
}

/** The link that opens a discussion popup's full text. */
export const discussionFoot = (): string => popFoot(popActionLink('Read the discussion', 'read'));

/** Open a discussion popup at `lngLat` and wire its link, when a discussion URL is known, to the reader. */
export function showDiscussionPopup(
    map: MapLibreMap,
    popupRef: MutableRefObject<MapPopupHandle | null>,
    { html, lngLat, modal, onClose }: { html: () => string; lngLat: [number, number]; modal: DiscussionModalOptions | null; onClose?: () => void },
): void {
    openOverlayPopup(map, popupRef, { lng: lngLat[0], lat: lngLat[1] }, html, {
        onAction: () => { if (modal) openDiscussionModal(modal); },
        onClose,
    });
}
