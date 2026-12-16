/** The places a person keeps on `/models`: a name and a point. Pure helpers; storage and sampling live elsewhere. */
export interface ViewerLocation {
    id: string;
    name: string;
    lat: number;
    lng: number;
}

/** What the add form holds: text, as typed. */
export interface LocationDraft {
    name: string;
    lat: string;
    lng: string;
}

export const LOCATIONS_KEY = 'edgewarn.viewer.locations';
/** Each location is one sample per frame, so the list stays small enough to read at a glance. */
export const LOCATION_LIMIT = 24;
const LOCATION_NAME_LIMIT = 40;
/** Decimals kept: 0.0001° is about 11 m, finer than any model grid. */
const COORDINATE_DECIMALS = 4;

type LocationResult = { ok: true; location: ViewerLocation } | { ok: false; message: string };

const round = (value: number) => Number(value.toFixed(COORDINATE_DECIMALS));

/** "40.7128°N, 74.0060°W". */
export function coordinateText(point: { lat: number; lng: number }): string {
    return `${Math.abs(point.lat).toFixed(2)}°${point.lat < 0 ? 'S' : 'N'}, ${Math.abs(point.lng).toFixed(2)}°${point.lng < 0 ? 'W' : 'E'}`;
}

function parseCoordinate(text: string, label: string, limit: number): { value: number } | { message: string } {
    const trimmed = text.trim();
    if (!trimmed) return { message: `Enter a ${label}.` };
    const value = Number(trimmed);
    if (!Number.isFinite(value)) return { message: `${label[0].toUpperCase()}${label.slice(1)} must be a number.` };
    if (Math.abs(value) > limit) return { message: `${label[0].toUpperCase()}${label.slice(1)} must be between -${limit} and ${limit}.` };
    return { value: round(value) };
}

/**
 * A location from the form's text. An empty name falls back to the coordinates, so a place is never unnamed.
 * Refuses a full list and a point already saved, and says why.
 */
export function makeLocation(draft: LocationDraft, existing: readonly ViewerLocation[], id: string): LocationResult {
    if (existing.length >= LOCATION_LIMIT) return { ok: false, message: `Up to ${LOCATION_LIMIT} locations. Remove one to add another.` };
    const lat = parseCoordinate(draft.lat, 'latitude', 90);
    if ('message' in lat) return { ok: false, message: lat.message };
    const lng = parseCoordinate(draft.lng, 'longitude', 180);
    if ('message' in lng) return { ok: false, message: lng.message };
    const twin = existing.find(l => l.lat === lat.value && l.lng === lng.value);
    if (twin) return { ok: false, message: `Already saved as ${twin.name}.` };
    const name = draft.name.trim().slice(0, LOCATION_NAME_LIMIT) || coordinateText({ lat: lat.value, lng: lng.value });
    return { ok: true, location: { id, name, lat: lat.value, lng: lng.value } };
}

/** The stored list, keeping only well-formed entries; anything else in storage is dropped rather than trusted. */
export function parseLocations(text: string | null): ViewerLocation[] {
    if (!text) return [];
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return []; }
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: ViewerLocation[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const { id, name, lat, lng } = item as Record<string, unknown>;
        if (typeof id !== 'string' || !id || seen.has(id) || typeof name !== 'string') continue;
        if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
        seen.add(id);
        out.push({ id, name: name.slice(0, LOCATION_NAME_LIMIT), lat, lng });
        if (out.length === LOCATION_LIMIT) break;
    }
    return out;
}

export function serializeLocations(list: readonly ViewerLocation[]): string {
    return JSON.stringify(list);
}
