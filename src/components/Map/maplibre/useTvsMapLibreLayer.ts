'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { fetchStationTvs } from '@/utils/api/tvs-api';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { volumeIndexForScan } from '@edgewarn/web-utils/nexrad/feed';
import type { TvsDetection } from '@edgewarn/web-utils/nexrad';
import { subscribeStyleRecovery } from './styleRecovery';
import { ensureTvsIcons, ETVS_ICON_ID, TVS_ICON_ID } from './tvsIcon';
import { popBar, popCard, popHeader, popReadings, popRow } from '../popups/popupHtml';
import type { MapPopupHandle } from '../popups/mapPopup';
import { escapeHtml } from '@/utils/helpers/html';
import { getSettings } from '@/hooks/useSettings';
import { formatClock, formatDistanceMeters, formatHeightFeet, formatWindKnots, windParts } from '@/utils/units/displayUnits';
import { LAYER_SLOT } from './layerOrder';
import { ensureOverlayLayers, openOverlayPopup, removeOverlay, setOverlayData, topFeatureAt } from './geojsonOverlay';

const TVS_SOURCE_ID = 'nexrad-tvs';
const TVS_HALO_LAYER_ID = 'nexrad-tvs-halo';
const TVS_DOT_LAYER_ID = 'nexrad-tvs-dot';
const TVS_LAYER_IDS = [TVS_HALO_LAYER_ID, TVS_DOT_LAYER_ID];
/** The radar issues a new product each volume (4-10 min); this asks a little more often. */
const TVS_REFRESH_MS = 60_000;
const TVS_COLOR = '#ef4444';
const ETVS_COLOR = '#f59e0b';
/** A dark disc under the arrows keeps them readable over any radar colour. */
const TVS_DISC_RADIUS = 14;
const TVS_DISC_COLOR = '#0b1220';
const TVS_DISC_OPACITY = 0.78;
const TVS_RING_WIDTH = 1.5;
/** Reflectivity-scale top of the depth bar in the popup. */
const TVS_DEPTH_SCALE_KFT = 20;

interface UseTvsMapLibreLayerProps {
    map: MapLibreMap | null;
    /** The overlay is wanted and a station is open. */
    show: boolean;
    siteId: string | null;
    /** The station's volume ids (`YYYYMMDD-HHMMSS`, start times) and the one under the playhead. */
    volumeIds: readonly string[];
    cursorId: string | null;
}

function toFeatures(detections: TvsDetection[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
    return {
        type: 'FeatureCollection',
        features: detections.map((d) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
            properties: { ...d },
        })),
    };
}

const METERS_PER_NM = 1852;

function popupHtml(properties: GeoJSON.GeoJsonProperties): string {
    const p = properties ?? {};
    const units = getSettings();
    const color = p.kind === 'ETVS' ? ETVS_COLOR : TVS_COLOR;
    const scanned = formatClock(Number(p.scanMs), units, true);
    const base = Number(p.baseKft);
    const top = Number(p.topKft);
    const percent = (kft: number) => Math.min(100, Math.max(0, (kft / TVS_DEPTH_SCALE_KFT) * 100));
    const from = percent(base);
    return popCard(
        popHeader({
            icon: 'vortex',
            tone: color,
            title: p.kind === 'ETVS' ? 'Elevated tornado vortex signature' : 'Tornado vortex signature',
            subtitle: `Storm ${p.stormId}, scanned ${scanned}`,
        })
        + popReadings([
            { label: 'Max ΔV', ...windParts(Number(p.maxDvKt), units) },
            { label: 'Low-level ΔV', ...windParts(Number(p.lowLevelDvKt), units) },
        ])
        + popRow('Position', `${p.azimuthDeg}° at ${formatDistanceMeters(Number(p.rangeNm) * METERS_PER_NM, units, 0)}`)
        + popRow('Max ΔV height', formatHeightFeet(Number(p.maxDvHeightKft) * 1000, units))
        + popRow('Average ΔV', formatWindKnots(Number(p.avgDvKt), units))
        + popRow('Max shear', `${p.maxShearE3PerS} ×10⁻³/s`)
        + '<div class="ew-pop__bars"><div class="ew-pop__br" data-range><span>Depth</span>'
        + popBar(Math.max(percent(top) - from, 0), color, from)
        + `<span>${escapeHtml(`${formatHeightFeet(base * 1000, units)} to ${formatHeightFeet(top * 1000, units)}`)}</span></div></div>`,
        { size: 'md' },
    );
}

/**
 * TVS and ETVS detections of the open NEXRAD station, from NOAA TGFTP through
 * this site's route. Each detection belongs to the volume it was scanned in;
 * the map shows every detection of the volume under the playhead. Returns how
 * many are on the map.
 */
export function useTvsMapLibreLayer({ map, show, siteId, volumeIds, cursorId }: UseTvsMapLibreLayerProps): void {
    const popupRef = useRef<MapPopupHandle | null>(null);
    const [history, setHistory] = useState<TvsDetection[] | null>(null);

    useEffect(() => {
        if (!show || !siteId) return;
        let cancelled = false;
        let controller: AbortController | null = null;
        const load = async () => {
            controller?.abort();
            controller = new AbortController();
            try {
                const detections = await fetchStationTvs(siteId, controller.signal);
                if (!cancelled) setHistory(detections);
            } catch (err) {
                if (!cancelled && !(err instanceof DOMException && err.name === 'AbortError')) console.warn('Failed to load NEXRAD TVS:', err);
            }
        };
        void load();
        const interval = window.setInterval(() => void load(), TVS_REFRESH_MS);
        return () => {
            cancelled = true;
            controller?.abort();
            window.clearInterval(interval);
            setHistory(null);
        };
    }, [show, siteId]);

    const visible = useMemo(() => {
        if (!history || !cursorId) return null;
        const starts = volumeIds.map((id) => timestampToMs(id) ?? Number.NaN);
        const cursor = volumeIds.indexOf(cursorId);
        if (cursor < 0 || starts.some(Number.isNaN)) return null;
        return history.filter((d) => volumeIndexForScan(starts, d.scanMs) === cursor);
    }, [history, volumeIds, cursorId]);

    useEffect(() => {
        if (!map) return;
        if (!show || !visible) {
            popupRef.current?.remove();
            popupRef.current = null;
            removeOverlay(map, TVS_SOURCE_ID, TVS_LAYER_IDS);
            return;
        }
        const data = toFeatures(visible);
        const colorMatch = ['match', ['get', 'kind'], 'ETVS', ETVS_COLOR, TVS_COLOR];
        const draw = () => {
            ensureTvsIcons(map, TVS_COLOR, ETVS_COLOR);
            if (!ensureOverlayLayers(map, TVS_SOURCE_ID, [
                {
                    id: TVS_HALO_LAYER_ID,
                    kind: 'circle',
                    slot: LAYER_SLOT.reports,
                    paint: {
                        'circle-radius': TVS_DISC_RADIUS,
                        'circle-color': TVS_DISC_COLOR,
                        'circle-opacity': TVS_DISC_OPACITY,
                        'circle-stroke-color': colorMatch,
                        'circle-stroke-width': TVS_RING_WIDTH,
                    },
                },
                {
                    id: TVS_DOT_LAYER_ID,
                    kind: 'symbol',
                    slot: LAYER_SLOT.reports,
                    layout: {
                        'icon-image': ['match', ['get', 'kind'], 'ETVS', ETVS_ICON_ID, TVS_ICON_ID],
                        'icon-allow-overlap': true,
                        'icon-ignore-placement': true,
                    },
                },
            ])) return;
            setOverlayData(map, TVS_SOURCE_ID, data);
        };
        draw();
        const stopStyleRecovery = subscribeStyleRecovery(map, draw);
        const handleClick = (event: { point: { x: number; y: number }; lngLat: { lng: number; lat: number } }) => {
            const feature = topFeatureAt(map, event, [TVS_DOT_LAYER_ID, TVS_HALO_LAYER_ID]);
            if (!feature) return;
            openOverlayPopup(map, popupRef, event.lngLat, () => popupHtml(feature.properties));
        };
        map.on('click', handleClick as never);
        return () => {
            stopStyleRecovery();
            map.off('click', handleClick as never);
        };
    }, [map, show, visible]);

    useEffect(() => () => {
        popupRef.current?.remove();
        popupRef.current = null;
    }, []);

}
