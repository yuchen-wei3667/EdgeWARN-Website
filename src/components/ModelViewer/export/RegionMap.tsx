'use client';

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { ExportBounds } from '@/config/models/export';
import { aspectBox, exportCamera, exportProjection } from '@/utils/models/export/projection';
import type { MapRenderQuality } from '../../Map/maplibre/mapPixelRatio';
import { useMapLibreMapInstance } from '../../Map/maplibre/useMapLibreMapInstance';
import { REGION_MAP_PAINT, outlineFeature, regionFrame } from './regionMapGeometry';
import styles from './ExportStudio.module.css';
import { wrap180 } from '@/utils/helpers/geo';

interface Props {
    quality: MapRenderQuality;
    bounds: ExportBounds;
    /** The source's model domain, drawn as a quiet outline; null when the models do not overlap. */
    domain: ExportBounds | null;
    /** Output width / height, so the frame and a drawn box keep the output's shape. */
    aspect: number;
    drawing: boolean;
    onDrawn: (bounds: ExportBounds) => void;
    label: string;
}

const REGION = 'export-region';
const DOMAIN = 'export-domain';
/** A drag shorter than this many CSS px on either side is a tap, not a box. */
const MIN_DRAG_PX = 8;
/** Room around the region on the picker map, as a share of its short side (Mercator) or in zoom levels (globe). */
const PICKER_PADDING = 0.08;
const PICKER_ZOOM_OUT = 0.4;

type Box = { x: number; y: number; width: number; height: number };

function addOverlays(map: MapLibreMap) {
    for (const id of [DOMAIN, REGION]) {
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        if (!map.getLayer(id)) map.addLayer({ id, type: 'line', source: id, paint: id === REGION ? REGION_MAP_PAINT.region : REGION_MAP_PAINT.domain });
    }
}

/** The basemap the region is picked on, in the projection the export will use. Draw box turns a drag into a region. */
export function RegionMap({ quality, bounds, domain, aspect, drawing, onDrawn, label }: Props) {
    const { mapContainerRef, mapInstance } = useMapLibreMapInstance(quality);
    const [styled, setStyled] = useState(false);
    const [box, setBox] = useState<Box | null>(null);
    const start = useRef<{ x: number; y: number } | null>(null);

    useEffect(() => {
        const map = mapInstance;
        if (!map) return;
        const onStyle = () => { addOverlays(map); setStyled(true); };
        if (map.isStyleLoaded()) onStyle();
        map.on('style.load', onStyle);
        return () => { map.off('style.load', onStyle); };
    }, [mapInstance]);

    // Projection, framing and outlines follow the region.
    useEffect(() => {
        const map = mapInstance;
        if (!map || !styled) return;
        const projection = exportProjection(bounds);
        map.setMinZoom(0);
        map.setProjection({ type: projection });
        (map.getSource(REGION) as GeoJSONSource | undefined)?.setData(outlineFeature(regionFrame(bounds, projection, aspect)));
        (map.getSource(DOMAIN) as GeoJSONSource | undefined)?.setData(domain ? outlineFeature(domain) : { type: 'FeatureCollection', features: [] });
        const { clientWidth: width, clientHeight: height } = map.getContainer();
        const padding = Math.min(width, height) * PICKER_PADDING;
        const cam = projection === 'globe' ? exportCamera(bounds, projection, { width, height }) : null;
        if (cam?.kind === 'center') {
            map.jumpTo({ center: cam.center, zoom: Math.max(0, cam.zoom - PICKER_ZOOM_OUT) });
        } else {
            const [w, s, e, n] = cam?.kind === 'bounds' ? [cam.bounds[0][0], cam.bounds[0][1], cam.bounds[1][0], cam.bounds[1][1]] : regionFrame(bounds, projection, aspect);
            map.fitBounds([[w, s], [e < w ? e + 360 : e, n]], { padding, animate: false });
        }
    }, [mapInstance, styled, bounds, domain, aspect]);

    useEffect(() => {
        const map = mapInstance;
        if (!map) return;
        if (drawing) map.dragPan.disable(); else map.dragPan.enable();
    }, [mapInstance, drawing]);

    const local = (event: PointerEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const onDown = (event: PointerEvent<HTMLDivElement>) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = local(event);
        setBox(null);
    };
    const onMove = (event: PointerEvent<HTMLDivElement>) => {
        if (!start.current) return;
        setBox(aspectBox(start.current, local(event), aspect));
    };
    const onUp = () => {
        const drawn = box;
        start.current = null;
        setBox(null);
        const map = mapInstance;
        if (!map || !drawn || drawn.width < MIN_DRAG_PX || drawn.height < MIN_DRAG_PX) return;
        // Off a globe's limb unproject has no answer, so such a drag is ignored.
        const sw = map.unproject([drawn.x, drawn.y + drawn.height]);
        const ne = map.unproject([drawn.x + drawn.width, drawn.y]);
        const values = [sw?.lng, sw?.lat, ne?.lng, ne?.lat];
        if (values.some(v => v === undefined || !Number.isFinite(v))) return;
        onDrawn([wrap180(sw.lng), sw.lat, wrap180(ne.lng), ne.lat]);
    };

    const boxStyle = box ? { '--xs-box-x': `${box.x}px`, '--xs-box-y': `${box.y}px`, '--xs-box-w': `${box.width}px`, '--xs-box-h': `${box.height}px` } as CSSProperties : undefined;
    return (
        <div className={styles.mapBox}>
            <div ref={mapContainerRef} className={styles.mapCanvas} role="img" aria-label={label} />
            {drawing && (
                <div className={styles.drawLayer} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { start.current = null; setBox(null); }}>
                    {box && <span className={styles.drawBox} style={boxStyle} />}
                </div>
            )}
        </div>
    );
}
