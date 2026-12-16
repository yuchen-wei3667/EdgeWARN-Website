'use client';

import { useCallback, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchSpcActiveMesoscaleDiscussions, fetchSpcMcdDiscussion } from '@/utils/api/spc-client';
import { fetchDiscussionText } from '@/utils/api/discussion-text-client';
import { safeHttpUrl } from '@/utils/helpers/html';
import type { MapClickItem } from '../utils/mapClickContent';
import { LAYER_SLOT } from './layerOrder';
import { polygonVertexCenter, type OverlayLayerDef } from './geojsonOverlay';
import { discussionFoot, showDiscussionPopup, useDiscussionOverlay, type DiscussionFeature } from './useDiscussionOverlay';
import { popCard, popHeader, popReadings, popRow, popText } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';

const MCD_SOURCE_ID = 'spc-mcd';
const MCD_FILL_LAYER_ID = 'spc-mcd-fill';
const MCD_OUTLINE_LAYER_ID = 'spc-mcd-outline';
const MCD_LAYERS: OverlayLayerDef[] = [
    { id: MCD_FILL_LAYER_ID, kind: 'fill', slot: LAYER_SLOT.discussions, paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.1 } },
    {
        id: MCD_OUTLINE_LAYER_ID,
        kind: 'line',
        slot: LAYER_SLOT.discussions,
        paint: { 'line-color': '#ef4444', 'line-width': 2, 'line-opacity': 1, 'line-dasharray': [5, 5] },
    },
];

interface UseSPCMCDMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    setClickItems?: (source: string, items: MapClickItem[]) => void;
    clearClickItems?: (source: string) => void;
}

function mcdLabel(properties: GeoJSON.GeoJsonProperties): string {
    return String(properties?.name ?? properties?.LABEL ?? 'Mesoscale Discussion');
}

function mcdExpiry(properties: GeoJSON.GeoJsonProperties): string | null {
    const folderpath = properties?.folderpath;
    if (typeof folderpath === 'string' && folderpath.includes('Active Till')) {
        return folderpath.split('Active Till')[1]?.trim() || null;
    }
    const expire = properties?.EXPIRE;
    return typeof expire === 'string' && expire ? expire : null;
}

function mcdUrl(properties: GeoJSON.GeoJsonProperties): string | null {
    const raw = properties?.popupinfo ?? properties?.link ?? properties?.LINK ?? '';
    const url = safeHttpUrl(typeof raw === 'string' ? raw.replace(/^http:/, 'https:') : raw);
    return url;
}

function mcdId(feature: GeoJSON.Feature, index: number): string {
    const props = feature.properties ?? {};
    if (props.objectid !== undefined && props.objectid !== null) return `md-${String(props.objectid)}`;
    if (props.id !== undefined && props.id !== null) return `md-${String(props.id)}`;
    return `md-unknown-${index}`;
}

type McdMetrics = Awaited<ReturnType<typeof fetchSpcMcdDiscussion>>['metrics'];

/** `loading` shimmers where the metrics will land; null means the discussion could not be read. */
function mcdPopupHtml(label: string, expiry: string | null, metrics: McdMetrics | 'loading' | null, readable: boolean): string {
    const number = label.match(/\d+/)?.[0];
    const header = popHeader({
        icon: 'doc',
        title: number ? `Mesoscale discussion ${Number(number)}` : label,
        subtitle: expiry ? `SPC, until ${expiry}` : 'SPC',
    });
    let body: string;
    if (metrics === 'loading') {
        const row = '<div class="ew-pop__row"><span class="ew-pop__skel" data-w="label"></span><span class="ew-pop__skel" data-w="short"></span></div>';
        body = '<div class="ew-pop__read"><div><p class="ew-pop__label">Loading metrics</p><span class="ew-pop__skel" data-w="value"></span></div></div>' + row.repeat(3);
    } else {
        const readings = [
            ...(metrics?.watch_prob ? [{ label: 'Chance of a watch', value: metrics.watch_prob }] : []),
            ...(metrics?.concerning ? [{ label: 'Concerning', value: metrics.concerning, small: true }] : []),
        ];
        const rows = ([['Tornado', metrics?.tornado_intensity], ['Wind', metrics?.wind_gust], ['Hail', metrics?.hail_size]] as const)
            .map(([name, value]) => (value ? popRow(name, value) : ''))
            .join('');
        body = popReadings(readings) + rows || popText('Metrics unavailable.');
    }
    return popCard(header + body + (readable ? discussionFoot() : ''), { size: 'xl' });
}

export function useSPCMCDMapLibreLayer({ map, show, setClickItems, clearClickItems }: UseSPCMCDMapLibreLayerProps) {
    const popupRef = useRef<MapPopupHandle | null>(null);

    const closePopup = useCallback(() => {
        if (popupRef.current) {
            popupRef.current.remove();
            popupRef.current = null;
        }
    }, []);

    const openMcdPopup = useCallback((feature: DiscussionFeature, lngLat: [number, number]) => {
        if (!map) return;
        closePopup();
        const props = feature.properties ?? {};
        const label = mcdLabel(props);
        const expiry = mcdExpiry(props);
        const url = mcdUrl(props);
        let metrics: McdMetrics | 'loading' | null = url ? 'loading' : null;
        const html = () => mcdPopupHtml(label, expiry, metrics, Boolean(url));
        let closed = false;
        showDiscussionPopup(map, popupRef, {
            html,
            lngLat,
            onClose: () => { closed = true; },
            modal: url ? {
                title: label,
                sourceLabel: 'SPC',
                accentColor: '#ef4444',
                loadContent: (signal) => fetchDiscussionText(url, signal),
                footerLink: { href: url, label: 'Open on spc.noaa.gov' },
            } : null,
        });
        if (!url) return;
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 8000);
        const show = (next: McdMetrics | null) => {
            window.clearTimeout(timeout);
            metrics = next;
            // Not open yet: `html` reads the metrics when it is. Closed or replaced: leave the map alone.
            if (!closed) popupRef.current?.setHtml(html());
        };
        fetchSpcMcdDiscussion(url, controller.signal).then((response) => show(response.metrics), () => show(null));
    }, [map, closePopup]);

    const clickItem = useCallback((feature: DiscussionFeature, index: number): MapClickItem => {
        const props = feature.properties ?? {};
        return {
            id: `spc-mcd:${mcdId(feature, index)}`,
            category: 'outlook',
            title: mcdLabel(props),
            subtitle: String(props.concerning ?? 'Active discussion'),
            geometry: feature.geometry,
            source: 'Storm Prediction Center',
            properties: props,
            priority: 10,
            onSelect: () => {
                if (!map) return;
                const center = polygonVertexCenter(feature.geometry, map.getCenter().toArray() as [number, number]);
                openMcdPopup(feature, center);
            },
        };
    }, [map, openMcdPopup]);

    useDiscussionOverlay({
        map, show, setClickItems, clearClickItems,
        sourceId: MCD_SOURCE_ID,
        layers: MCD_LAYERS,
        fetchActive: fetchSpcActiveMesoscaleDiscussions,
        clickItem,
        closePopup,
        label: 'SPC MCD',
    });
}
