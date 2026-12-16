import {
    SOUNDING_COMPARE_MAX_EXTRA, SOUNDING_COMPARE_MAX_REQUESTS, SOUNDING_FIELDS_PER_LEVEL, SOUNDING_REQUEST_OVERHEAD, SOUNDING_REQUESTS_PER_VARIABLE,
    SOUNDING_SURFACE_FIELDS,
} from '../../config/sounding.ts';
import { profileTarget } from './sources/omPointReader.ts';
import { ColumnError } from './sources/types.ts';
import type { Column, ColumnSeries } from './types.ts';
import { greatCircleMeters } from '../helpers/geo.ts';

/**
 * What overlaying several models on one sounding needs besides the reads themselves: which of the asked-for
 * models can give a profile at the point and why not, how far each model's own cell is from the point, what the cold reads
 * are expected to cost, and which column of each series belongs to a valid time. A model with no step at the valid time
 * shows nothing for it: the time is never held or nearest-matched.
 */

const EARTH_RADIUS_KM = 6371.229;

/** @public */
export type CompareEntry =
    | { model: string; ok: true; label: string; cell: { i: number; j: number; lat: number; lon: number }; distanceKm: number; expectedRequests: number }
    | { model: string; ok: false; reason: string };

/** @public */
export interface ComparePlan {
    /** The primary model first, then the extras in the order asked; duplicates and the primary's repeats dropped. */
    entries: CompareEntry[];
    /** Models beyond the allowed number, left out. */
    dropped: string[];
    /** Set when the expected cold reads of the supported models exceed the ceiling. */
    refusal: string | null;
    expectedRequests: number;
}

const distanceKm = (lat1: number, lon1: number, lat2: number, lon2: number): number =>
    greatCircleMeters(lat1, lon1, lat2, lon2, EARTH_RADIUS_KM * 1000) / 1000;

/** Requests one cold read of a model is expected to make: two a variable (levels x fields, plus the surface) and a few more. */
export function expectedRequests(levels: number): number {
    return SOUNDING_REQUESTS_PER_VARIABLE * (levels * SOUNDING_FIELDS_PER_LEVEL + SOUNDING_SURFACE_FIELDS) + SOUNDING_REQUEST_OVERHEAD;
}

export function planComparison(primary: string, extras: readonly string[], point: { lat: number; lon: number }, maxExtra = SOUNDING_COMPARE_MAX_EXTRA): ComparePlan {
    const asked = [...new Set(extras)].filter((m) => m !== primary);
    const extra = asked.slice(0, maxExtra);
    const entries: CompareEntry[] = [primary, ...extra].map((model): CompareEntry => {
        try {
            const target = profileTarget(model, point.lat, point.lon);
            return {
                model, ok: true, label: target.requested.label, cell: target.cell,
                distanceKm: distanceKm(point.lat, point.lon, target.cell.lat, target.cell.lon),
                expectedRequests: expectedRequests(target.levels.length),
            };
        } catch (error) {
            if (error instanceof ColumnError) return { model, ok: false, reason: error.message };
            throw error;
        }
    });
    const expected = entries.reduce((n, e) => n + (e.ok ? e.expectedRequests : 0), 0);
    return {
        entries, dropped: asked.slice(maxExtra), expectedRequests: expected,
        refusal: expected > SOUNDING_COMPARE_MAX_REQUESTS
            ? `This comparison would make about ${expected} requests to Open-Meteo (the limit is ${SOUNDING_COMPARE_MAX_REQUESTS}); remove a model.`
            : null,
    };
}

/** The column of a series at exactly a valid time, or the sentence that says there is none. */
export function columnAtValidTime(series: ColumnSeries | null, validMs: number): { column: Column } | { note: string } {
    const column = series?.columns.find((c) => c.validMs === validMs);
    if (column) return { column };
    const hour = `${new Date(validMs).toISOString().slice(11, 16)}Z`;
    return { note: `No step at ${hour}` };
}
