'use client';

import { useCallback, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchWpcActiveMpdDiscussions, type WpcMpdProperties } from '@/utils/api/wpc-mpd-client';
import { fetchDiscussionText } from '@/utils/api/discussion-text-client';
import { safeHttpUrl } from '@/utils/helpers/html';
import type { MapClickItem } from '../utils/mapClickContent';
import { LAYER_SLOT } from './layerOrder';
import { polygonVertexCenter, type OverlayLayerDef } from './geojsonOverlay';
import { discussionFoot, showDiscussionPopup, useDiscussionOverlay, type DiscussionFeature } from './useDiscussionOverlay';
import { popCard, popHeader, popReadings, popRow, type PopupReading } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';

const MPD_SOURCE_ID = 'wpc-mpd';
const MPD_FILL_LAYER_ID = 'wpc-mpd-fill';
const MPD_OUTLINE_LAYER_ID = 'wpc-mpd-outline';
const MPD_LAYERS: OverlayLayerDef[] = [
    { id: MPD_FILL_LAYER_ID, kind: 'fill', slot: LAYER_SLOT.discussions, paint: { 'fill-color': ['get', '_fill'], 'fill-opacity': 0.14 } },
    {
        id: MPD_OUTLINE_LAYER_ID,
        kind: 'line',
        slot: LAYER_SLOT.discussions,
        paint: { 'line-color': ['get', '_stroke'], 'line-width': 2, 'line-opacity': 1, 'line-dasharray': [10, 6] },
    },
];

const COUNTDOWN_INTERVAL_MS = 30 * 1000;

function parseWpcValidTime(value: string | null | undefined, now: number): number | null {
    const match = value?.match(/(?:^|\D)(\d{2})(\d{2})(\d{2})(?:\D|$)/);
    if (!match) return null;

    const day = Number(match[1]);
    const hour = Number(match[2]);
    const minute = Number(match[3]);
    if (day < 1 || day > 31 || hour > 23 || minute > 59) return null;

    const current = new Date(now);
    const candidates: number[] = [];

    for (const monthOffset of [-1, 0, 1]) {
        const candidateMonth = new Date(Date.UTC(
            current.getUTCFullYear(),
            current.getUTCMonth() + monthOffset,
            1,
        ));
        const timestamp = Date.UTC(
            candidateMonth.getUTCFullYear(),
            candidateMonth.getUTCMonth(),
            day,
            hour,
            minute,
        );
        const candidate = new Date(timestamp);

        if (candidate.getUTCMonth() === candidateMonth.getUTCMonth()) {
            candidates.push(timestamp);
        }
    }

    return candidates.reduce<number | null>((closest, candidate) => {
        if (closest === null) return candidate;
        return Math.abs(candidate - now) < Math.abs(closest - now) ? candidate : closest;
    }, null);
}

function expiryReading(value: string, now = Date.now()): PopupReading {
    const label = 'Expires in';
    const expiresAt = parseWpcValidTime(value, now);
    if (expiresAt === null) return { label, value, small: true };

    const diffMs = expiresAt - now;
    if (diffMs <= 0) return { label, value: 'Expired', small: true };

    const totalMinutes = Math.ceil(diffMs / 60_000);
    const days = Math.floor(totalMinutes / 1_440);
    const hours = Math.floor((totalMinutes % 1_440) / 60);
    const minutes = totalMinutes % 60;
    const parts: Array<[string, string]> = [];

    if (days > 0) parts.push([String(days), 'd']);
    if (hours > 0) parts.push([String(hours), 'h']);
    if (minutes > 0 || parts.length === 0) parts.push([String(minutes), 'min']);

    return { label, parts };
}

function mpdPopupHtml(properties: WpcMpdProperties, readable: boolean): string {
    return popCard(
        popHeader({
            icon: 'rain',
            title: `Precipitation discussion ${properties.mpdNumber ?? ''}`.trim(),
            subtitle: properties.issueTime ? `WPC, issued ${properties.issueTime}` : 'WPC',
        })
        + (properties.validEnd ? popReadings([expiryReading(properties.validEnd)]) : '')
        + (properties.mpdType ? popRow('Concerning', properties.mpdType) : '')
        + (properties.forecaster ? popRow('Forecaster', properties.forecaster) : '')
        + (readable ? discussionFoot() : ''),
        { size: 'xl' },
    );
}

interface UseWPCMPDMapLibreLayerProps {
    map: MapLibreMap | null;
    show: boolean;
    setClickItems?: (source: string, items: MapClickItem[]) => void;
    clearClickItems?: (source: string) => void;
}

function getMpdColors(mpdType?: string | null): { stroke: string; fill: string } {
    const normalized = (mpdType ?? '').toLowerCase();
    if (normalized.includes('unlikely')) return { stroke: '#0ea5e9', fill: '#38bdf8' };
    if (normalized.includes('likely')) return { stroke: '#e11d48', fill: '#fb7185' };
    return { stroke: '#8b5cf6', fill: '#a78bfa' };
}

/** Colours each polygon by its hazard for the layers' `_fill` and `_stroke`. */
function styleMpds(polygons: DiscussionFeature[]): DiscussionFeature[] {
    return polygons.map((feature) => {
        const props = (feature.properties ?? {}) as unknown as WpcMpdProperties;
        const colors = getMpdColors(props.mpdType);
        return { ...feature, properties: { ...(feature.properties ?? {}), _stroke: colors.stroke, _fill: colors.fill } };
    });
}

export function useWPCMPDMapLibreLayer({ map, show, setClickItems, clearClickItems }: UseWPCMPDMapLibreLayerProps) {
    const popupRef = useRef<MapPopupHandle | null>(null);

    const closePopup = useCallback(() => {
        popupRef.current?.remove();
        popupRef.current = null;
    }, []);

    const openMpdPopup = useCallback((properties: WpcMpdProperties, lngLat: [number, number]) => {
        if (!map) return;
        closePopup();
        const colors = getMpdColors(properties.mpdType);
        const discussionUrl = safeHttpUrl(properties.discussionUrl);
        const html = () => mpdPopupHtml(properties, Boolean(discussionUrl));
        // The countdown runs while this popup is up.
        const countdown = window.setInterval(() => popupRef.current?.setHtml(html()), COUNTDOWN_INTERVAL_MS);
        showDiscussionPopup(map, popupRef, {
            html,
            lngLat,
            onClose: () => window.clearInterval(countdown),
            modal: discussionUrl ? {
                title: `MPD #${properties.mpdNumber ?? ''}`,
                sourceLabel: 'WPC',
                accentColor: colors.stroke,
                loadContent: (signal) => fetchDiscussionText(discussionUrl, signal),
                footerLink: { href: discussionUrl, label: 'Open on wpc.ncep.noaa.gov' },
            } : null,
        });
    }, [map, closePopup]);

    const clickItem = useCallback((feature: DiscussionFeature): MapClickItem => {
        const props = (feature.properties ?? {}) as unknown as WpcMpdProperties;
        return {
            id: `wpc-mpd:${String(props.mpdNumber ?? 'unknown')}`,
            category: 'outlook',
            title: `WPC MPD #${String(props.mpdNumber ?? '?')}`,
            subtitle: String(props.mpdType ?? ''),
            geometry: feature.geometry,
            source: 'Weather Prediction Center',
            properties: feature.properties,
            priority: 10,
            onSelect: () => {
                if (!map) return;
                const center = polygonVertexCenter(feature.geometry, map.getCenter().toArray() as [number, number]);
                openMpdPopup(props, center);
            },
        };
    }, [map, openMpdPopup]);

    useDiscussionOverlay({
        map, show, setClickItems, clearClickItems,
        sourceId: MPD_SOURCE_ID,
        layers: MPD_LAYERS,
        fetchActive: fetchWpcActiveMpdDiscussions,
        style: styleMpds,
        clickItem,
        closePopup,
        label: 'WPC MPD',
    });
}
