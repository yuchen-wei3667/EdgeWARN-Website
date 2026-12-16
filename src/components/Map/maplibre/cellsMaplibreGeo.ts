import type { Cell } from '@/types';
import { getCellSeverityStyle } from '@/utils/helpers/styling';
import { parseTimestampUTC } from '@edgewarn/web-utils/time';
import {
    getPolygonApproxRadius,
    getPolygonCentroid,
    generatePolygonSegmentHulls,
    projectAndScalePolygon,
    toRad,
} from '@edgewarn/web-utils/geo';
import { getNumberProperty, getStormcastData, getStormMotionMps, getStormProbLeads, normalizeCellBbox, stormProbLeadCentroidLatLon, toFiniteNumber } from '../utils/stormCells';

/** Spherical destination: bearing is clockwise from true north, distance in metres. */
function motionDestination(origin: [number, number], bearing: number, distance: number): [number, number] {
    const lat = toRad(origin[1]);
    const lon = toRad(origin[0]);
    const angle = distance / 6371000;
    const heading = toRad(bearing);
    const targetLat = Math.asin(Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(heading));
    const targetLon = lon + Math.atan2(Math.sin(heading) * Math.sin(angle) * Math.cos(lat), Math.cos(angle) - Math.sin(lat) * Math.sin(targetLat));
    return [((targetLon * 180 / Math.PI + 540) % 360) - 180, targetLat * 180 / Math.PI];
}

/** Selected-cell presentation only; forecast generation and motion estimation are unchanged. */
export function buildSelectedCellForecast(cell: Cell): GeoJSON.FeatureCollection {
    const features: GeoJSON.Feature[] = [];
    const origin = cellCentroidLngLat(cell);
    if (!origin || !cell.bbox) return { type: 'FeatureCollection', features };
    const modules = (cell.modules || cell.properties?.modules) as Record<string, unknown> | undefined;
    const color = getCellSeverityStyle(getNumberProperty(cell, 'ProbSevere', 'prob_severe')).color;
    const leads = getStormProbLeads(modules);
    const lead = leads.find((candidate) => Number(candidate.lead_minutes) === 30);
    if (lead?.polygon) {
        const rings = lead.polygon.coordinates?.map((ring) => closeRing(ring.map(([lon, lat]): [number, number] => [lon > 180 ? lon - 360 : lon, lat])));
        if (rings?.length && rings.every((ring) => ring.length >= 4 && ring.every((point) => point.every(Number.isFinite)))) {
            features.push({ type: 'Feature', properties: { _kind: 'forecast', _color: color }, geometry: { type: 'Polygon', coordinates: rings } });
        }
    } else if (leads.length === 0) {
        // Preserve the legacy radius/translation calculation, selecting its 30-minute endpoint only.
        const data = getStormcastData(modules);
        const cones = data?.forecast_cones ?? [];
        const cone = cones[cones.length >= 12 ? 5 : 1];
        if (cone) {
            const coords = normalizeCellBbox(cell.bbox as number[][]);
            let u = toFiniteNumber(data?.u ?? data?.motion_u ?? cell.properties?.vx, 0);
            let v = toFiniteNumber(data?.v ?? data?.motion_v ?? cell.properties?.vy, 0);
            if (data?.u === undefined && data?.motion_u === undefined && cell.properties?.vx !== undefined) {
                u *= 0.514444;
                v *= 0.514444;
            }
            const radius = getPolygonApproxRadius(coords);
            const scale = cone.radius && cone.radius > 0 && radius > 0 ? cone.radius / radius : 1;
            const polygon = projectAndScalePolygon(coords, origin[1] + v * 1800 / 111132, origin[0] + u * 1800 / (111132 * Math.cos(toRad(origin[1]))), scale);
            const ring = closeRing(polygon.map(([lat, lon]): [number, number] => [lon, lat]));
            if (ring.length >= 4 && ring.every((point) => point.every(Number.isFinite))) {
                features.push({ type: 'Feature', properties: { _kind: 'forecast', _color: color }, geometry: { type: 'Polygon', coordinates: [ring] } });
            }
        }
    }
    const motion = getStormMotionMps(modules, cell.properties);
    const speed = getNumberProperty(cell, 'speed');
    const direction = getNumberProperty(cell, 'direction');
    const distance = motion ? Math.hypot(motion.u, motion.v) * 1800 : (speed ?? 0) * 0.514444 * 1800;
    const bearing = motion ? Math.atan2(motion.u, motion.v) * 180 / Math.PI : direction;
    if (bearing !== undefined && Number.isFinite(distance) && distance > 0) {
        const tip = motionDestination(origin, bearing, distance);
        // Geographic wings keep the whole arrow anchored through pan, zoom, bearing and pitch.
        const headLength = Math.min(800, distance * 0.06);
        const backBearing = Math.atan2(
            Math.sin(toRad(origin[0] - tip[0])) * Math.cos(toRad(origin[1])),
            Math.cos(toRad(tip[1])) * Math.sin(toRad(origin[1])) - Math.sin(toRad(tip[1])) * Math.cos(toRad(origin[1])) * Math.cos(toRad(origin[0] - tip[0])),
        ) * 180 / Math.PI;
        features.push({ type: 'Feature', properties: { _kind: 'track', _color: color }, geometry: { type: 'MultiLineString', coordinates: [
            [origin, tip],
            [motionDestination(tip, backBearing - 25, headLength), tip, motionDestination(tip, backBearing + 25, headLength)],
        ] } });
    }
    return { type: 'FeatureCollection', features };
}

export const STORM_CELLS_SOURCE_ID = 'storm-cells';
export const STORM_CELLS_FILL_LAYER_ID = 'storm-cells-fill';
export const STORM_CELLS_OUTLINE_LAYER_ID = 'storm-cells-outline';
export const STORM_HISTORY_SOURCE_ID = 'storm-cell-history';
export const STORM_HISTORY_CASING_LAYER_ID = 'storm-cell-history-casing';
export const STORM_HISTORY_LAYER_ID = 'storm-cell-history-line';
export const STORM_FORECAST_SOURCE_ID = 'storm-cells-forecast';
export const STORM_FORECAST_FILL_LAYER_ID = 'storm-forecast-fill';
export const STORM_FORECAST_TRACK_LAYER_ID = 'storm-forecast-track';

export function cellFeatureId(cell: Cell): string {
    return `cell:${String(cell.id)}`;
}

function closeRing(ring: Array<[number, number]>): Array<[number, number]> {
    if (ring.length === 0) return ring;
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] === last[0] && first[1] === last[1]) return ring;
    return [...ring, [first[0], first[1]]];
}

/** Cell polygon ring as GeoJSON [longitude, latitude] positions. */
export function cellPolygonRing(cell: Cell): Array<[number, number]> | null {
    if (!cell.bbox || !Array.isArray(cell.bbox) || cell.bbox.length < 3) return null;
    const coords = normalizeCellBbox(cell.bbox as number[][]);
    const ring = coords
        .filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]))
        .map(([lat, lon]): [number, number] => [lon, lat]);
    if (ring.length < 3) return null;
    return closeRing(ring);
}

function buildCellFeature(cell: Cell): GeoJSON.Feature<GeoJSON.Polygon> | null {
    const ring = cellPolygonRing(cell);
    if (!ring) return null;
    const probSevere = getNumberProperty(cell, 'ProbSevere', 'prob_severe');
    const { color } = getCellSeverityStyle(probSevere);
    return {
        type: 'Feature',
        id: cellFeatureId(cell),
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: {
            _color: color,
            probSevere: probSevere ?? null,
        },
    };
}

export function buildCellsFeatureCollection(cells: Cell[]): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
    const features: Array<GeoJSON.Feature<GeoJSON.Polygon>> = [];
    for (const cell of cells) {
        const feature = buildCellFeature(cell);
        if (feature) features.push(feature);
    }
    return { type: 'FeatureCollection', features };
}

export function cellCentroidLngLat(cell: Cell): [number, number] | null {
    if (!cell.bbox || !Array.isArray(cell.bbox) || cell.bbox.length === 0) return null;
    try {
        const coords = normalizeCellBbox(cell.bbox as number[][]);
        const [lat, lon] = getPolygonCentroid(coords);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        return [lon, lat];
    } catch {
        return null;
    }
}

function cellHistoryTime(value: unknown): number | null {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string' || !value.trim()) return null;
    const text = value.trim();
    const compact = parseTimestampUTC(text);
    // The backend also emits ISO timestamps without a zone; those are UTC.
    const naiveUtc = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text);
    const time = compact?.getTime() ?? Date.parse(naiveUtc ? `${text.replace(' ', 'T')}Z` : text);
    return Number.isFinite(time) ? time : null;
}

/** Observed centroid path only, clipped to the cell currently drawn on the map. */
export function buildSelectedCellHistory(cell: Cell, history: Cell[], timestamp: string | null): GeoJSON.FeatureCollection<GeoJSON.LineString> {
    const empty: GeoJSON.FeatureCollection<GeoJSON.LineString> = { type: 'FeatureCollection', features: [] };
    const cutoff = cellHistoryTime(cell.timestamp ?? cell.properties?.timestamp) ?? cellHistoryTime(timestamp);
    const origin = cellCentroidLngLat(cell);
    if (cutoff === null || !origin) return empty;
    const points = history
        .filter((entry) => entry && String(entry.id) === String(cell.id))
        .map((entry) => ({ time: cellHistoryTime(entry.timestamp ?? entry.properties?.timestamp), point: cellCentroidLngLat(entry) }))
        .filter((entry): entry is { time: number; point: [number, number] } =>
            entry.time !== null && entry.time < cutoff && entry.point !== null)
        .sort((a, b) => a.time - b.time);
    const byTime = new Map(points.map(({ time, point }) => [time, point]));
    const coordinates: [number, number][] = [];
    for (const point of [...byTime.values(), origin]) {
        const previous = coordinates[coordinates.length - 1];
        if (!previous || point[0] !== previous[0] || point[1] !== previous[1]) coordinates.push(point);
    }
    if (coordinates.length < 2) return empty;
    return { type: 'FeatureCollection', features: [{
        type: 'Feature',
        properties: { _color: getCellSeverityStyle(getNumberProperty(cell, 'ProbSevere', 'prob_severe')).color },
        geometry: { type: 'LineString', coordinates },
    }] };
}

interface CellForecastGeoJSON {
    uncertainty: Array<GeoJSON.Feature<GeoJSON.Polygon>>;
    forecast: Array<GeoJSON.Feature<GeoJSON.Polygon>>;
    track: GeoJSON.Feature<GeoJSON.LineString> | null;
    ticks: Array<GeoJSON.Feature<GeoJSON.Point>>;
}

/**
 * Storm-motion forecast geometry (cones, track, tick marks) for the focused
 * cell. Prefers StormProb lead polygons; falls back to the legacy StormCast
 * cone projection when no StormProb output is present.
 */
export function buildCellForecastGeoJSON(cell: Cell): CellForecastGeoJSON {
    const empty: CellForecastGeoJSON = { uncertainty: [], forecast: [], track: null, ticks: [] };
    if (!cell.bbox || !Array.isArray(cell.bbox) || cell.bbox.length === 0) return empty;
    const coordsTyped = normalizeCellBbox(cell.bbox as number[][]);
    if (coordsTyped.length < 3) return empty;
    const modules = (cell.modules || cell.properties?.modules) as Record<string, unknown> | undefined;
    if (!modules) return empty;

    const stormProb = buildStormProbForecastGeoJSON(coordsTyped, modules);
    if (stormProb) return stormProb;

    return buildLegacyStormcastForecastGeoJSON(cell, coordsTyped, modules);
}

/**
 * StormProb forecast geometry. Each lead already carries an operational
 * forecast polygon (GeoJSON [lon, lat]) plus a predicted centroid
 * ([lat, lon]), so no motion projection is needed. The operational envelope
 * already includes the calibrated uncertainty buffer, so no separate
 * uncertainty swath is rendered.
 */
function buildStormProbForecastGeoJSON(
    coordsTyped: [number, number][],
    modules: Record<string, unknown>,
): CellForecastGeoJSON | null {
    const leads = getStormProbLeads(modules);
    if (leads.length === 0) return null;

    const forecast: Array<GeoJSON.Feature<GeoJSON.Polygon>> = [];
    for (const lead of leads) {
        const ring = lead.polygon?.coordinates?.[0];
        if (!Array.isArray(ring) || ring.length < 4) continue;
        const lngLatRing = closeRing(
            ring
                .filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
                .map(([lon, lat]): [number, number] => [lon > 180 ? lon - 360 : lon, lat]),
        );
        if (lngLatRing.length < 4) continue;
        forecast.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [lngLatRing] }, properties: {} });
    }
    if (forecast.length === 0) return null;

    const trackPositions: Array<[number, number]> = [];
    const ticks: Array<GeoJSON.Feature<GeoJSON.Point>> = [];
    try {
        const cellCentroid = getPolygonCentroid(coordsTyped);
        trackPositions.push([cellCentroid[1], cellCentroid[0]]);
    } catch {
        // Skip the track origin when the centroid cannot be computed.
    }

    for (const lead of leads) {
        const centroid = stormProbLeadCentroidLatLon(lead);
        if (!centroid) continue;
        const [cLat, cLon] = centroid;
        trackPositions.push([cLon, cLat]);
        ticks.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [cLon, cLat] }, properties: {} });
    }

    const track =
        trackPositions.length > 1
            ? { type: 'Feature', geometry: { type: 'LineString', coordinates: trackPositions }, properties: {} } as GeoJSON.Feature<GeoJSON.LineString>
            : null;

    return { uncertainty: [], forecast, track, ticks };
}

/** Legacy StormCast cone-projection forecast geometry. */
function buildLegacyStormcastForecastGeoJSON(
    cell: Cell,
    coordsTyped: [number, number][],
    modules: Record<string, unknown>,
): CellForecastGeoJSON {
    const empty: CellForecastGeoJSON = { uncertainty: [], forecast: [], track: null, ticks: [] };
    const stormCastData = getStormcastData(modules);
    const forecastCones = Array.isArray(stormCastData?.forecast_cones) ? stormCastData.forecast_cones : [];
    if (forecastCones.length === 0) return empty;

    const targetIndices = forecastCones.length >= 12 ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 1, 2, 3];
    const timeStepsMinutes = forecastCones.length >= 12 ? [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60] : [15, 30, 45, 60];

    let u = toFiniteNumber(
        stormCastData?.u !== undefined ? stormCastData.u : stormCastData?.motion_u !== undefined ? stormCastData.motion_u : cell.properties?.vx,
        0,
    );
    let v = toFiniteNumber(
        stormCastData?.v !== undefined ? stormCastData.v : stormCastData?.motion_v !== undefined ? stormCastData.motion_v : cell.properties?.vy,
        0,
    );
    if (stormCastData?.u === undefined && stormCastData?.motion_u === undefined && cell.properties?.vx !== undefined) {
        u = u * 0.514444;
        v = v * 0.514444;
    }

    const [centroidLat, centroidLon] = getPolygonCentroid(coordsTyped);
    const forecastPolygons: [number, number][][] = [coordsTyped];
    const uncertaintyPolygons: [number, number][][] = [coordsTyped];

    forecastCones.forEach((cone, index: number) => {
        const stepIndex = targetIndices.indexOf(index);
        if (stepIndex === -1) return;
        const minutes = timeStepsMinutes[stepIndex];
        const seconds = minutes * 60;
        if (!Number.isFinite(u) || !Number.isFinite(v)) return;
        const dNorth = v * seconds;
        const dEast = u * seconds;
        const deltaLat = dNorth / 111132;
        const deltaLon = dEast / (111132 * Math.cos(toRad(centroidLat)));
        const targetLat = centroidLat + deltaLat;
        const targetLon = centroidLon + deltaLon;
        const uncertainty = cone.uncertainty_radius ?? cone.uncertainty ?? cone.radius_max;
        const uncertaintyRadius =
            typeof uncertainty === 'number' && Number.isFinite(uncertainty) && uncertainty > (cone.radius ?? 0) ? uncertainty : cone.radius ?? 0;
        const originalRadius = getPolygonApproxRadius(coordsTyped);
        const forecastScale = cone.radius && cone.radius > 0 && originalRadius > 0 ? cone.radius / originalRadius : 1.0;
        const uncertaintyScale = uncertaintyRadius > 0 && originalRadius > 0 ? uncertaintyRadius / originalRadius : forecastScale;
        try {
            const uPoly = projectAndScalePolygon(coordsTyped, targetLat, targetLon, uncertaintyScale);
            const uValid = uPoly.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
            if (uValid.length > 2) uncertaintyPolygons.push(uValid);
        } catch (error) {
            console.warn('Failed to project uncertainty poly (UV)', error);
        }
        try {
            const fPoly = projectAndScalePolygon(coordsTyped, targetLat, targetLon, forecastScale);
            const fValid = fPoly.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
            if (fValid.length > 2) forecastPolygons.push(fValid);
        } catch (error) {
            console.warn('Failed to project forecast poly (UV)', error);
        }
    });

    const toLngLatRing = (polygon: [number, number][]): Array<[number, number]> =>
        closeRing(polygon.map(([lat, lon]): [number, number] => [lon, lat]));

    const uncertainty = generatePolygonSegmentHulls(uncertaintyPolygons)
        .map((hull): GeoJSON.Feature<GeoJSON.Polygon> | null => {
            const ring = toLngLatRing(hull as [number, number][]);
            if (ring.length < 4) return null;
            return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
        })
        .filter((feature): feature is GeoJSON.Feature<GeoJSON.Polygon> => Boolean(feature));

    const forecast = generatePolygonSegmentHulls(forecastPolygons)
        .map((hull): GeoJSON.Feature<GeoJSON.Polygon> | null => {
            const ring = toLngLatRing(hull as [number, number][]);
            if (ring.length < 4) return null;
            return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} };
        })
        .filter((feature): feature is GeoJSON.Feature<GeoJSON.Polygon> => Boolean(feature));

    const trackPositions: Array<[number, number]> = [];
    const ticks: Array<GeoJSON.Feature<GeoJSON.Point>> = [];
    try {
        const cellCentroid = getPolygonCentroid(coordsTyped);
        trackPositions.push([cellCentroid[1], cellCentroid[0]]);
    } catch {
        // Skip the track origin when the centroid cannot be computed.
    }

    forecastCones.forEach((cone, index: number) => {
        if (!targetIndices.includes(index)) return;
        if (cone.center && Array.isArray(cone.center) && cone.center.length === 2) {
            const cLat = cone.center[0];
            let cLon = cone.center[1];
            if (cLon > 180) cLon -= 360;
            trackPositions.push([cLon, cLat]);
            ticks.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [cLon, cLat] }, properties: {} });
        }
    });

    const track =
        trackPositions.length > 1
            ? { type: 'Feature', geometry: { type: 'LineString', coordinates: trackPositions }, properties: {} } as GeoJSON.Feature<GeoJSON.LineString>
            : null;

    return { uncertainty, forecast, track, ticks };
}

export function cellOutlineColorExpression(): unknown[] {
    return ['case', ['boolean', ['feature-state', 'selected'], false], '#ffffff', ['get', '_color']];
}
