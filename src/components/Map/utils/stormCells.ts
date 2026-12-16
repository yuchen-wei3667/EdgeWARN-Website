import type { Cell } from '@/types';
import { escapeHtml } from '@/utils/helpers/html';
import { formatWindKnots, type DisplayUnits } from '@/utils/units/displayUnits';
import { popArrow, popBars, popCard, popHeader, popReadings } from '../popups/popupHtml';

interface StormcastCone {
    center?: number[];
    radius?: number;
    uncertainty_radius?: number;
    uncertainty?: number;
    radius_max?: number;
}

interface StormcastData {
    forecast_cones?: StormcastCone[];
    u?: number;
    v?: number;
    motion_u?: number;
    motion_v?: number;
    vx?: number;
    vy?: number;
}

interface StormcastModuleContainer {
    StormCast?: StormcastData;
    stormcast?: StormcastData;
    Stormcast?: StormcastData;
}

export function getStormcastData(modules: Record<string, unknown> | undefined): StormcastData | null {
    if (!modules) return null;
    const container = modules as StormcastModuleContainer;
    return container.StormCast ?? container.stormcast ?? container.Stormcast ?? null;
}

/**
 * StormProb output convention (EdgeWARN Core `BuiltinStormProbAdapter`).
 *
 * ```json
 * { "status": "success", "model_version": "stormprob/v1",
 *   "initial_wind_mps": [u, v],
 *   "leads": [{ "lead_minutes": 15, "predicted_centroid": [lat, lon],
 *                "polygon": { "type": "Polygon", "coordinates": [[[lon, lat], ...]] }, ... }] }
 * ```
 *
 * Lead polygons are GeoJSON in [longitude, latitude]; `predicted_centroid`
 * and `initial_wind_mps` follow the `[lat, lon]` / `[u, v]` m/s convention.
 */
export interface StormProbLead {
    lead_minutes?: number;
    valid_time?: string;
    status?: string;
    east_km?: number;
    north_km?: number;
    predicted_centroid?: number[];
    polygon?: {
        type?: string;
        coordinates?: number[][][];
    };
}

interface StormProbData {
    status?: string;
    model_version?: string;
    analysis_time?: string;
    leads?: StormProbLead[];
    initial_wind_mps?: number[];
    alert_geometry?: {
        geometry_kind?: string;
        status?: string;
    };
}

interface StormProbModuleContainer {
    StormProb?: StormProbData;
    stormprob?: StormProbData;
}

export function getStormProbData(modules: Record<string, unknown> | undefined): StormProbData | null {
    if (!modules) return null;
    const container = modules as StormProbModuleContainer;
    return container.StormProb ?? container.stormprob ?? null;
}

/**
 * Derive StormProb motion from the operational 15-minute displacement.
 * StormProb reports east/north displacement in km; the panel displays knots.
 */
function getStormProb15MinuteMotionMps(
    modules: Record<string, unknown> | undefined,
): { u: number; v: number } | null {
    const lead = getStormProbLeads(modules).find((candidate) => toFiniteNumber(candidate.lead_minutes, 0) === 15);
    if (!lead) return null;

    const eastKm = Number(lead.east_km);
    const northKm = Number(lead.north_km);
    if (!Number.isFinite(eastKm) || !Number.isFinite(northKm)) return null;

    const seconds = 15 * 60;
    const u = eastKm * 1000 / seconds;
    const v = northKm * 1000 / seconds;
    return Math.abs(u) > 0.001 || Math.abs(v) > 0.001 ? { u, v } : null;
}

/** Successful StormProb leads with usable geometry, sorted by lead time. */
export function getStormProbLeads(modules: Record<string, unknown> | undefined): StormProbLead[] {
    const data = getStormProbData(modules);
    const leads = Array.isArray(data?.leads) ? data.leads : [];
    return leads
        .filter((lead) => lead && Array.isArray(lead.polygon?.coordinates?.[0]) && (lead.polygon?.coordinates?.[0]?.length ?? 0) >= 4)
        .sort((a, b) => toFiniteNumber(a.lead_minutes, 0) - toFiniteNumber(b.lead_minutes, 0));
}

/** Lead predicted centroid as [lat, lon], or null when missing. */
export function stormProbLeadCentroidLatLon(lead: StormProbLead): [number, number] | null {
    const centroid = lead.predicted_centroid;
    if (!Array.isArray(centroid) || centroid.length < 2) return null;
    const lat = Number(centroid[0]);
    let lon = Number(centroid[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lon > 180) lon -= 360;
    return [lat, lon];
}

const MS_PER_KNOT = 0.514444;

/**
 * Storm motion in m/s (east, north). Prefers StormProb `initial_wind_mps`,
 * falls back to legacy StormCast motion fields, then to cell `vx`/`vy`
 * properties (stored in knots, converted to m/s).
 */
export function getStormMotionMps(
    modules: Record<string, unknown> | undefined,
    properties?: Record<string, unknown> | null
): { u: number; v: number } | null {
    const stormProb = getStormProbData(modules);
    const displacementMotion = getStormProb15MinuteMotionMps(modules);
    if (displacementMotion) return displacementMotion;

    const initialWind = stormProb?.initial_wind_mps;
    if (Array.isArray(initialWind) && initialWind.length >= 2) {
        const u = Number(initialWind[0]);
        const v = Number(initialWind[1]);
        if (Number.isFinite(u) && Number.isFinite(v) && (Math.abs(u) > 0.1 || Math.abs(v) > 0.1)) {
            return { u, v };
        }
    }

    const stormcast = getStormcastData(modules);
    if (stormcast) {
        const u = toFiniteNumber(
            stormcast.u ?? stormcast.motion_u ?? stormcast.vx ?? properties?.vx,
            0
        );
        const v = toFiniteNumber(
            stormcast.v ?? stormcast.motion_v ?? stormcast.vy ?? properties?.vy,
            0
        );
        const fromKnotsProperties =
            stormcast.u === undefined && stormcast.motion_u === undefined && stormcast.vx === undefined &&
            (properties?.vx !== undefined || properties?.vy !== undefined);
        const scaledU = fromKnotsProperties ? u * MS_PER_KNOT : u;
        const scaledV = fromKnotsProperties ? v * MS_PER_KNOT : v;
        if (Math.abs(scaledU) > 0.1 || Math.abs(scaledV) > 0.1) {
            return { u: scaledU, v: scaledV };
        }
        return null;
    }

    if (properties?.vx !== undefined || properties?.vy !== undefined) {
        const u = toFiniteNumber(properties?.vx, 0) * MS_PER_KNOT;
        const v = toFiniteNumber(properties?.vy, 0) * MS_PER_KNOT;
        if (Math.abs(u) > 0.1 || Math.abs(v) > 0.1) {
            return { u, v };
        }
    }

    return null;
}

export function toFiniteNumber(value: unknown, fallback = 0): number {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

export function normalizeCellBbox(bbox: number[][]): [number, number][] {
    return bbox.map((p: number[]) => {
        const val1 = p[0];
        const val2 = p[1];
        let lat: number;
        let lon: number;

        // Disambiguate [lat, lon] vs [lon, lat]. The old `abs(val1) > 90`
        // test failed for eastern-US longitudes (e.g. -75) whose magnitude is
        // under 90. For CONUS, latitude is positive (~20-50) and longitude is
        // negative (~-60 to -130), so sign is the reliable signal: the
        // negative value is longitude. Fall back to magnitude when neither is
        // clearly negative.
        if (val1 < 0 && val2 >= 0) {
            lon = val1;
            lat = val2;
        } else if (val2 < 0 && val1 >= 0) {
            lat = val1;
            lon = val2;
        } else if (Math.abs(val1) > 90) {
            lon = val1;
            lat = val2;
        } else {
            lat = val1;
            lon = val2;
        }

        if (lon > 180) lon -= 360;
        return [lat, lon];
    });
}

export function getNumberProperty(cell: Cell, ...keys: string[]): number | undefined {
    for (const key of keys) {
        const raw = cell.properties?.[key];
        if (raw === undefined || raw === null) continue;
        const parsed = typeof raw === 'string' ? Number.parseFloat(raw) : Number(raw);
        if (Number.isFinite(parsed)) return parsed;
    }

    return undefined;
}

/** The tornado, hail and wind bar colours. */
const CELL_HAZARD_COLORS = { tornado: '#f43f5e', hail: '#38bdf8', wind: '#a3e635' } as const;

/** The phone's storm cell popup. */
export function buildCellPopupHtml(params: {
    trackId: string | number;
    severityColor: string;
    severityLabel: string;
    /** `Scanned 23:41Z`, when the frame time is known. */
    scanned?: string | null;
    speedKt?: number;
    /** Heading the cell moves toward, degrees. */
    directionDeg?: number;
    probSevere?: number;
    probTor?: number;
    probHail?: number;
    probWind?: number;
    /** The wind unit for the motion; knots when not given. */
    units?: Pick<DisplayUnits, 'windSpeedUnit'>;
}) {
    const { trackId, severityColor, severityLabel, scanned, speedKt, directionDeg, probSevere, probTor, probHail, probWind, units = { windSpeedUnit: 'kts' } } = params;
    const percent = (raw: number | undefined) => (raw !== undefined && Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : null);
    const any = percent(probSevere);
    const motion = speedKt === undefined && directionDeg === undefined
        ? 'Unavailable'
        : { html: `${directionDeg === undefined ? '' : popArrow(directionDeg)} ${speedKt === undefined ? '--' : escapeHtml(formatWindKnots(speedKt, units))}` };
    return popCard(
        popHeader({ icon: 'zap', tone: severityColor, title: `Cell ${trackId}`, subtitle: scanned })
        + popReadings([
            { label: severityLabel, dot: severityColor, value: any === null ? '—' : `${any}%`, note: 'chance of severe' },
            { label: 'Motion', value: motion, small: true },
        ])
        + popBars([
            { label: 'Tornado', percent: percent(probTor), color: CELL_HAZARD_COLORS.tornado },
            { label: 'Hail', percent: percent(probHail), color: CELL_HAZARD_COLORS.hail },
            { label: 'Wind', percent: percent(probWind), color: CELL_HAZARD_COLORS.wind },
        ]),
        { size: 'mdw' },
    );
}
