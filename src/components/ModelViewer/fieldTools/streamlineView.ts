import { MODEL_STREAMLINE_STYLE as STYLE } from '../../../config/modelFieldToolStyle.ts';
import { getModelField, isVectorField, modelHasField } from '@edgewarn/web-utils/models';
import { getDataset, type EnsembleProduct, type ModelId } from '@edgewarn/web-utils/models';
import type { ModelStreamline } from '../../../utils/models/levelTasks.ts';
import type { ModelFrameRef } from '../../Map/layers/models/ModelTilePipeline.ts';

/** Products whose wind is a wind: a deterministic field, a member or the mean. Spread or chance of a wind is not a flow. */
const FLOW_PRODUCTS: ReadonlySet<EnsembleProduct> = new Set(['mean', 'member']);

/** Earth circumference over MapLibre's 512-pixel world: metres per CSS pixel at zoom 0 on the equator. */
const METRES_PER_PIXEL_Z0 = 40075016.686 / 512;
const MAX_LAT = 85;
/** Decimals the box is rounded to, so a nudge of the map does not trace the view again. */
const BOX_DECIMALS = 2;

/** Whether streamlines can be traced from `fieldId`: a wind the model offers, in a product whose wind is a flow. */
export function canTraceStreamlines(fieldId: string, model: ModelId, product: EnsembleProduct): boolean {
    const def = getModelField(fieldId);
    return !!def && !def.derived && FLOW_PRODUCTS.has(product) && isVectorField(def, model) && modelHasField(def.id, model, product);
}

/** `frame` when its field is a wind to trace, else null (a comparison is never one). */
export function streamlineFrame(frame: ModelFrameRef | null): ModelFrameRef | null {
    return frame && !frame.compare && canTraceStreamlines(frame.fieldId, frame.model, frame.product) ? frame : null;
}

interface StreamlineView {
    bounds: { west: number; south: number; east: number; north: number };
    separationKm: number;
    /** Names the view for the pipeline's dedupe. */
    key: string;
}

const round = (value: number, decimals: number) => Number(value.toFixed(decimals));

/** Two significant figures: separations a zoom step apart differ, a pan does not. */
const tidyKm = (km: number) => Number(km.toPrecision(2));

/** Separation between lines at a zoom and latitude: a fixed spacing on screen, in CSS pixels. */
export function separationAt(zoom: number, lat: number, spacingPx: number = STYLE.spacingPx): number {
    const metresPerPixel = METRES_PER_PIXEL_Z0 * Math.cos(Math.min(MAX_LAT, Math.abs(lat)) * Math.PI / 180) / 2 ** zoom;
    const km = spacingPx * metresPerPixel / 1000;
    return tidyKm(Math.min(STYLE.maxSeparationKm, Math.max(STYLE.minSeparationKm, km)));
}

/**
 * The box to trace and the separation, from the map's bounds (MapLibre's, unwrapped: a view across the antimeridian
 * has east above 180) and zoom, clipped to the model's coverage `[west, south, east, north]` when it is regional.
 * Null when the view and the coverage do not overlap.
 */
export function streamlineView(
    view: { west: number; south: number; east: number; north: number },
    zoom: number,
    coverage: readonly [number, number, number, number] | null,
    spacingPx?: number,
): StreamlineView | null {
    let west = view.west;
    let east = view.east;
    if (east - west >= 360) { west = -180; east = 180; } else {
        const shift = 360 * Math.floor((west + 180) / 360);
        west -= shift;
        east -= shift;
    }
    let south = Math.max(-MAX_LAT, view.south);
    let north = Math.min(MAX_LAT, view.north);
    if (coverage) {
        const [cw, cs, ce, cn] = coverage;
        // The coverage can sit a world to either side of the view (a grid across the antimeridian has east above 180).
        let best: [number, number] | null = null;
        for (const k of [-360, 0, 360]) {
            const w = Math.max(west, cw + k);
            const e = Math.min(east, ce + k);
            if (e > w && (!best || e - w > best[1] - best[0])) best = [w, e];
        }
        if (!best) return null;
        [west, east] = best;
        south = Math.max(south, cs);
        north = Math.min(north, cn);
    }
    if (!(east > west && north > south)) return null;
    const bounds = { west: round(west, BOX_DECIMALS), south: round(south, BOX_DECIMALS), east: round(east, BOX_DECIMALS), north: round(north, BOX_DECIMALS) };
    if (!(bounds.east > bounds.west && bounds.north > bounds.south)) return null;
    const separationKm = separationAt(zoom, (south + north) / 2, spacingPx);
    return { bounds, separationKm, key: `${bounds.west},${bounds.south},${bounds.east},${bounds.north}@${separationKm}` };
}

/** The coverage to clip streamlines to: a regional model's bounds, none for a global one. */
export function streamlineCoverage(model: ModelId): readonly [number, number, number, number] | null {
    const { coverage, bounds } = getDataset(model).capabilities;
    return coverage === 'global' ? null : bounds;
}

/** Lines as GeoJSON, each with its mean speed (m/s) for the line width. */
export function streamlineFeatures(lines: readonly ModelStreamline[]): GeoJSON.FeatureCollection<GeoJSON.LineString> {
    return {
        type: 'FeatureCollection',
        features: lines.map((line) => ({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: line.coordinates },
            properties: { speed: line.speeds.length ? line.speeds.reduce((a, b) => a + b, 0) / line.speeds.length : 0 },
        })),
    };
}

/**
 * An arrowhead pointing along +x (the way a line-placed symbol runs), as RGBA bytes: a filled triangle with an outline.
 * `size` is in device pixels.
 */
export function arrowImage(size: number, fill: readonly number[], outline: readonly number[]): { width: number; height: number; data: Uint8Array } {
    const data = new Uint8Array(size * size * 4);
    // Half-width of the triangle at x (0 at the tip), for a triangle from x0 to the tip at x1.
    const inside = (x: number, y: number, inset: number) => {
        const x0 = size * 0.2 + inset;
        const x1 = size * 0.85 - inset;
        if (x < x0 || x > x1) return false;
        const half = (size * 0.32 - inset) * (x1 - x) / (x1 - x0);
        return Math.abs(y - size / 2) <= half;
    };
    const edge = Math.max(1, size / 9);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const px = x + 0.5;
            const py = y + 0.5;
            const colour = inside(px, py, edge) ? fill : inside(px, py, 0) ? outline : null;
            if (!colour) continue;
            data.set(colour, (y * size + x) * 4);
        }
    }
    return { width: size, height: size, data };
}
