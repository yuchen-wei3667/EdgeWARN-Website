import type { LineLayerSpecification } from 'maplibre-gl';
import type { ExportBounds } from '../../../config/models/export.ts';

/** Line colours for the region picker map (MapLibre paint, so TypeScript, not CSS). Accent cyan and the Instrument rule tone. */
export const REGION_MAP_PAINT: Record<'region' | 'domain', NonNullable<LineLayerSpecification['paint']>> = {
    region: { 'line-color': '#22d3ee', 'line-width': 2 },
    domain: { 'line-color': 'rgba(148, 163, 184, 0.7)', 'line-width': 1, 'line-dasharray': [2, 2] },
};

const RAD = Math.PI / 180;
/** Points per edge, so a box edge follows the curve of the globe. */
const EDGE_STEPS = 32;
const MERCATOR_LIMIT = 85;

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, lat)) * RAD) / 2));
const mercLat = (y: number) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD;

/**
 * What the export shows of a region. On Mercator the camera fits the region to the output shape, so the frame is the region
 * widened on one axis to `aspect` (width / height); on a globe the camera is centred on the region and the frame is the region.
 */
export function regionFrame(bounds: ExportBounds, projection: 'mercator' | 'globe', aspect: number): ExportBounds {
    if (projection === 'globe') return bounds;
    const [w, s, e, n] = bounds;
    const east = e < w ? e + 360 : e;
    const x0 = w * RAD, x1 = east * RAD, y0 = mercY(s), y1 = mercY(n);
    const width = x1 - x0, height = y1 - y0;
    if (width <= 0 || height <= 0) return bounds;
    if (width / height < aspect) {
        const grow = (height * aspect - width) / 2;
        const west = (x0 - grow) / RAD, eastOut = (x1 + grow) / RAD;
        return [west, s, eastOut > 180 ? eastOut - 360 : eastOut, n];
    }
    const grow = (width / aspect - height) / 2;
    return [w, mercLat(y0 - grow), e, mercLat(y1 + grow)];
}

/** A box as a closed GeoJSON line, densified so it curves with the projection. Crossing the antimeridian keeps going east. */
export function outlineFeature(bounds: ExportBounds): GeoJSON.Feature<GeoJSON.LineString> {
    const [w, s, e, n] = bounds;
    const east = e < w ? e + 360 : e;
    const edge = (from: [number, number], to: [number, number]) => Array.from({ length: EDGE_STEPS }, (_, i) => {
        const f = i / EDGE_STEPS;
        return [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f];
    });
    const coordinates = [
        ...edge([w, s], [east, s]), ...edge([east, s], [east, n]), ...edge([east, n], [w, n]), ...edge([w, n], [w, s]), [w, s],
    ];
    return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } };
}
