import { getDataset, isModelId, OPEN_METEO_BUCKET, projectionFor, type GridProjection } from '@edgewarn/web-utils/models';
import { haversineMeters } from '../helpers/geo.ts';
import type { PointSectionDone, PointSectionRequest } from './pointSeriesProtocol.ts';

/**
 * Vertical cross sections for the model viewer: which model copy a section is read from, where along the line it is
 * sampled, and turning the point worker's answer into a [level][sample] grid. Pure, so the main thread and tests use
 * it without the GPL reader.
 *
 * A section is read from Open-Meteo's copy (`data_spatial/`, every variable a 2-D array in 32 x 32 chunks), the same
 * copy the sounding reads, because only the chunks the line crosses need to come down: about 135 KB and 114 requests
 * for 37 levels of HRRR temperature over 900 km, where NOAA's GRIB2 path reads each level's whole message (21.6 MB),
 * since its packing cannot be decoded in part.
 */

export interface SectionPoint { lat: number; lng: number }
export interface SectionLine { a: SectionPoint; b: SectionPoint }

/** Samples along a line: about one per grid cell, at most this many. */
export const SECTION_MAX_SAMPLES = 400;
/** R/cp for dry air, for potential temperature. */
const KAPPA = 0.2857;
const KELVIN = 273.15;

interface SectionTarget {
    /** The dataset asked for. */
    label: string;
    /** Open-Meteo's model name. */
    slug: string;
    levels: readonly number[];
    projection: GridProjection;
    /** Minutes a valid time is rounded to when the model borrows another's pressure levels; null otherwise. */
    roundMinutes: number | null;
}

/** Where a model's sections come from: its profile copy (or the one it borrows), or null when it has none. */
export function sectionTarget(model: string): SectionTarget | null {
    if (!isModelId(model)) return null;
    const requested = getDataset(model);
    const borrow = requested.profiles?.borrowFrom;
    const dataset = borrow && isModelId(borrow.dataset) ? getDataset(borrow.dataset) : requested;
    const column = dataset.profiles?.column;
    if (!column || column.kind !== 'open-meteo' || column.levels.length < 2) return null;
    return {
        label: requested.label, slug: column.model, levels: [...column.levels].sort((x, y) => y - x),
        projection: projectionFor(column.grid), roundMinutes: borrow ? borrow.roundMinutes : null,
    };
}

interface SectionSamples {
    /** Fractional column and row on the copy's grid. */
    i: number[];
    j: number[];
    /** Distance from the line's start, km. */
    km: number[];
}

/** Evenly spaced samples, straight in grid space, or null when an end lies outside the grid. */
export function sectionSamples(projection: GridProjection, line: SectionLine): SectionSamples | null {
    const [ia, ja] = projection.forward(line.a.lat, line.a.lng);
    const [ib, jb] = projection.forward(line.b.lat, line.b.lng);
    const inside = (i: number, j: number) => i >= 0 && j >= 0 && i <= projection.nx - 1 && j <= projection.ny - 1;
    if (!inside(ia, ja) || !inside(ib, jb)) return null;
    const n = Math.min(SECTION_MAX_SAMPLES, Math.max(2, Math.ceil(Math.hypot(ib - ia, jb - ja)) + 1));
    const out: SectionSamples = { i: [], j: [], km: [] };
    for (let k = 0; k < n; k++) {
        const f = k / (n - 1);
        const i = ia + f * (ib - ia), j = ja + f * (jb - ja);
        const [lat, lng] = projection.inverse(i, j);
        out.i.push(i);
        out.j.push(j);
        out.km.push(haversineMeters(line.a, { lat, lng }) / 1000);
    }
    return out;
}

export type SectionFieldId = 'temperature' | 'relative_humidity' | 'wind_speed' | 'vertical_velocity';

export interface SectionField {
    id: SectionFieldId;
    label: string;
    /** Variable families to try in order (`<family>_<level>hPa`). */
    families: readonly (readonly string[])[];
    /** The colormap (by key in the bundled set) and the units it is drawn in. */
    colormap: string;
    units: 'K' | '%' | 'm/s';
    /** The family set's values at one sample and level, in `units`. */
    value: (raw: readonly number[]) => number;
}

export const SECTION_FIELDS: readonly SectionField[] = [
    { id: 'temperature', label: 'Temperature', families: [['temperature']], colormap: 'RAP_Temperature', units: 'K', value: ([t]) => t + KELVIN },
    { id: 'relative_humidity', label: 'Humidity', families: [['relative_humidity']], colormap: 'RAP_RelativeHumidity', units: '%', value: ([rh]) => rh },
    {
        id: 'wind_speed', label: 'Wind', families: [['wind_u_component', 'wind_v_component'], ['wind_speed']], colormap: 'RAP_Wind_HL', units: 'm/s',
        value: (raw) => (raw.length === 2 ? Math.hypot(raw[0], raw[1]) : raw[0]),
    },
    // Open-Meteo stores vertical velocity in m/s, positive up (NOAA's VVEL is Pa/s, positive down).
    { id: 'vertical_velocity', label: 'Vertical motion', families: [['vertical_velocity']], colormap: 'Model_Advection', units: 'm/s', value: ([w]) => w },
];

export const sectionField = (id: SectionFieldId): SectionField => SECTION_FIELDS.find((f) => f.id === id)!;

/** The run's `data_spatial/` directory: `<bucket>/data_spatial/<slug>/YYYY/MM/DD/HH00Z`, as the sounding reads it. */
export function sectionRunUrl(slug: string, initMs: number): string {
    const t = new Date(initMs).toISOString();
    return `${OPEN_METEO_BUCKET}/data_spatial/${slug}/${t.slice(0, 4)}/${t.slice(5, 7)}/${t.slice(8, 10)}/${t.slice(11, 13)}00Z`;
}

/** The worker request for a section of `field` (temperature always comes too, for the isentropes). */
export function sectionRequest(target: SectionTarget, samples: SectionSamples, field: SectionField, initMs: number, validMs: number): Omit<PointSectionRequest, 'type' | 'id'> {
    const step = target.roundMinutes ? Math.round(validMs / (target.roundMinutes * 60_000)) * target.roundMinutes * 60_000 : validMs;
    const quantities = field.id === 'temperature' ? [field.families] : [sectionField('temperature').families, field.families];
    return {
        model: target.slug, spatialUrl: sectionRunUrl(target.slug, initMs), validMs: step, levels: target.levels, quantities,
        i: samples.i, j: samples.j, terrainUrl: `${OPEN_METEO_BUCKET}/data/${target.slug}/static/HSURF.om`,
    };
}

export interface SectionGrid {
    /** Pressure, hPa, highest first: one row each. */
    levels: readonly number[];
    km: readonly number[];
    /** Row-major [level][sample], in the field's units; NaN under the ground or where the copy lacks the level. */
    values: Float32Array;
    /** Potential temperature, K, same layout. */
    theta: Float32Array;
    /** Approximate surface pressure at each sample, hPa, or null without terrain. */
    surfaceP: Float32Array | null;
}

/**
 * Surface pressure from terrain height with the standard atmosphere. The copy has no surface pressure; this places the
 * ground to within a few tens of hPa, which is what the drawing's terrain needs.
 */
export const standardPressure = (heightM: number): number => 1013.25 * Math.pow(1 - 2.25577e-5 * heightM, 5.25588);

/** The worker's answer as grids. `done.families[last]` is the field's own family set. */
export function sectionGrid(done: Pick<PointSectionDone, 'families' | 'values' | 'terrain'>, levels: readonly number[], km: readonly number[], field: SectionField): SectionGrid {
    const n = km.length;
    const own = done.families[done.families.length - 1];
    const temperature = done.families[0][0];
    const values = new Float32Array(levels.length * n).fill(Number.NaN);
    const theta = new Float32Array(levels.length * n).fill(Number.NaN);
    const surfaceP = done.terrain ? Float32Array.from(done.terrain, (z) => (Number.isFinite(z) ? standardPressure(Math.max(0, z)) : Number.NaN)) : null;
    levels.forEach((p, r) => {
        const inputs = own.map((f) => done.values[`${f}_${p}hPa`]);
        const t = done.values[`${temperature}_${p}hPa`];
        for (let k = 0; k < n; k++) {
            if (surfaceP && p > surfaceP[k]) continue;
            if (inputs.every(Boolean)) values[r * n + k] = field.value(inputs.map((a) => a[k]));
            if (t) theta[r * n + k] = (t[k] + KELVIN) * Math.pow(1000 / p, KAPPA);
        }
    });
    return { levels, km, values, theta, surfaceP };
}
