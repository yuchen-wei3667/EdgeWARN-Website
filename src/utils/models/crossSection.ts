import { componentsFromWind, rotateWind } from '@edgewarn/web-utils/met';
import { getDataset, isModelId, OPEN_METEO_BUCKET, projectionFor, type GridProjection } from '@edgewarn/web-utils/models';
import { haversineMeters, wrap180 } from '../helpers/geo.ts';
import type { PointSectionDone, PointSectionRequest } from './pointSeriesProtocol.ts';
import { SECTION_INPUTS, type SectionAir, type SectionField } from './sectionFields.ts';

/**
 * Vertical cross sections for the model viewer: which model copy a section is read from, where along the line it is
 * sampled, and turning the point worker's answer into a [level][sample] grid. Pure, so the main thread and tests use
 * it without the GPL reader.
 *
 * A section is read from Open-Meteo's copy (`data_spatial/`, every variable a 2-D array in 32 x 32 chunks), the same
 * copy the sounding reads, because only the chunks the line crosses need to come down: under 1 MB in 48 requests for
 * all 37 levels of HRRR temperature over 900 km, where NOAA's GRIB2 path reads each level's whole message (21.6 MB), since
 * its packing cannot be decoded in part.
 */

export interface SectionPoint { lat: number; lng: number }
export interface SectionLine { a: SectionPoint; b: SectionPoint }

/** Samples along a line: about one per grid cell, at most this many. */
export const SECTION_MAX_SAMPLES = 400;
/** The top of a section, hPa: levels above it are neither read nor drawn. */
export const SECTION_TOP_HPA = 200;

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
    if (!column || column.kind !== 'open-meteo') return null;
    const levels = column.levels.filter((p) => p >= SECTION_TOP_HPA).sort((x, y) => y - x);
    if (levels.length < 2) return null;
    return {
        label: requested.label, slug: column.model, levels,
        projection: projectionFor(column.grid), roundMinutes: borrow ? borrow.roundMinutes : null,
    };
}

interface SectionSamples {
    /** Fractional column and row on the copy's grid. */
    i: number[];
    j: number[];
    /** Distance from the line's start, km. */
    km: number[];
    /** The way toward B at each sample, as east and north parts of a unit vector. */
    toward: [number, number][];
    /** How far the grid's rows are turned from the parallels at each sample, radians. */
    rotation: number[];
}

/**
 * Evenly spaced samples, straight in grid space, or null when an end lies outside the grid. On a grid that closes around
 * the globe the line goes the shorter way, across the seam between the last column and the first when that is shorter.
 */
export function sectionSamples(projection: GridProjection, line: SectionLine): SectionSamples | null {
    const [ia, ja] = projection.forward(line.a.lat, line.a.lng);
    const [ibRaw, jb] = projection.forward(line.b.lat, line.b.lng);
    const { nx, ny } = projection;
    const closes = Math.abs(wrap180(projection.inverse(nx, ja)[1] - projection.inverse(0, ja)[1])) < 1e-6;
    const ib = closes ? ibRaw - nx * Math.round((ibRaw - ia) / nx) : ibRaw;
    const inside = (i: number, j: number) => (closes || (i >= 0 && i <= nx - 1)) && j >= 0 && j <= ny - 1;
    if (!inside(ia, ja) || !inside(ib, jb)) return null;
    const n = Math.min(SECTION_MAX_SAMPLES, Math.max(2, Math.ceil(Math.hypot(ib - ia, jb - ja)) + 1));
    const out: SectionSamples = { i: [], j: [], km: [], toward: [], rotation: [] };
    const step = (ib - ia) / (n - 1), rowStep = (jb - ja) / (n - 1);
    for (let k = 0; k < n; k++) {
        const f = k / (n - 1);
        const i = ia + f * (ib - ia), j = ja + f * (jb - ja);
        const [lat, lng] = projection.inverse(i, j);
        out.i.push(closes ? ((i % nx) + nx) % nx : i);
        out.j.push(j);
        out.km.push(haversineMeters(line.a, { lat, lng }) / 1000);
        const [latAfter, lngAfter] = projection.inverse(i + step, j + rowStep);
        const east = wrap180(lngAfter - lng) * Math.cos((lat * Math.PI) / 180), north = latAfter - lat;
        const length = Math.hypot(east, north) || 1;
        out.toward.push([east / length, north / length]);
        out.rotation.push(projection.rotation(lat, lng));
    }
    return out;
}

/** The run's `data_spatial/` directory: `<bucket>/data_spatial/<slug>/YYYY/MM/DD/HH00Z`, as the sounding reads it. */
export function sectionRunUrl(slug: string, initMs: number): string {
    const t = new Date(initMs).toISOString();
    return `${OPEN_METEO_BUCKET}/data_spatial/${slug}/${t.slice(0, 4)}/${t.slice(5, 7)}/${t.slice(8, 10)}/${t.slice(11, 13)}00Z`;
}

/** The worker request for a section of `field`: only the inputs it is worked out from. */
export function sectionRequest(target: SectionTarget, samples: SectionSamples, field: SectionField, initMs: number, validMs: number): Omit<PointSectionRequest, 'type' | 'id'> {
    const step = target.roundMinutes ? Math.round(validMs / (target.roundMinutes * 60_000)) * target.roundMinutes * 60_000 : validMs;
    return {
        model: target.slug, spatialUrl: sectionRunUrl(target.slug, initMs), validMs: step, levels: target.levels,
        quantities: field.inputs.map((input) => SECTION_INPUTS[input]),
        i: samples.i, j: samples.j, terrainUrl: `${OPEN_METEO_BUCKET}/data/${target.slug}/static/HSURF.om`,
    };
}

export interface SectionGrid {
    /** Pressure, hPa, highest first: one row each. */
    levels: readonly number[];
    km: readonly number[];
    /** Row-major [level][sample], in the field's units; NaN under the ground or where the copy lacks the level. */
    values: Float32Array;
    /** Wind toward east and north, m/s, same layout, for a field drawn with barbs; null otherwise. */
    wind: { u: Float32Array; v: Float32Array } | null;
    /** Approximate surface pressure at each sample, hPa, or null without terrain. */
    surfaceP: Float32Array | null;
}

/**
 * Surface pressure from terrain height with the standard atmosphere. The copy has no surface pressure; this places the
 * ground to within a few tens of hPa, which is what the drawing's terrain needs.
 */
export const standardPressure = (heightM: number): number => 1013.25 * Math.pow(1 - 2.25577e-5 * heightM, 5.25588);

/** Height of a pressure in the standard atmosphere, m: the way back, and the isothermal layer above 11 km (226.32 hPa). */
export const standardHeight = (p: number): number => (p > 226.32 ? (1 - Math.pow(p / 1013.25, 1 / 5.25588)) / 2.25577e-5 : 11_000 + 6341.6 * Math.log(226.32 / p));

/** The worker's answer as a grid of `field`. `done.families` follows `field.inputs`. */
export function sectionGrid(done: Pick<PointSectionDone, 'families' | 'values' | 'terrain'>, levels: readonly number[], samples: SectionSamples, field: SectionField): SectionGrid {
    const { km, toward, rotation } = samples;
    const n = km.length;
    const values = new Float32Array(levels.length * n).fill(Number.NaN);
    const drawn = field.overlay === 'barbs' ? { u: values.slice(), v: values.slice() } : null;
    const surfaceP = done.terrain ? Float32Array.from(done.terrain, (z) => (Number.isFinite(z) ? standardPressure(Math.max(0, z)) : Number.NaN)) : null;
    const familiesOf = (input: SectionField['inputs'][number]) => done.families[field.inputs.indexOf(input)] ?? [];
    const read = (family: string | undefined, p: number, k: number) => (family ? done.values[`${family}_${p}hPa`]?.[k] ?? Number.NaN : Number.NaN);
    const [temperature] = familiesOf('temperature'), [humidity] = familiesOf('humidity'), [vertical] = familiesOf('vertical');
    const wind = familiesOf('wind');
    const isDirection = wind[1] === 'wind_direction';
    levels.forEach((p, r) => {
        for (let k = 0; k < n; k++) {
            if (surfaceP && p > surfaceP[k]) continue;
            const first = read(wind[0], p, k), second = read(wind[1], p, k);
            // Components follow the grid's axes, up to 16 degrees off east and north on HRRR's; a direction is already from true north.
            const earth = isDirection ? componentsFromWind(second, first) : null;
            const [u, v] = earth ? [earth.u, earth.v] : rotateWind(first, second, rotation[k]);
            const [east, north] = toward[k];
            const air: SectionAir = { p, t: read(temperature, p, k), rh: read(humidity, p, k), u, v, along: u * east + v * north, across: v * east - u * north, w: read(vertical, p, k) };
            values[r * n + k] = field.value(air);
            if (drawn) { drawn.u[r * n + k] = u; drawn.v[r * n + k] = v; }
        }
    });
    return { levels, km, values, wind: drawn, surfaceP };
}
