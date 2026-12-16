/**
 * Nominatim (OpenStreetMap) geocoding utility.
 * https://nominatim.org/release-docs/develop/api/Search/
 *
 * Requests are proxied through /api/geocode because Nominatim's usage policy
 * requires a custom User-Agent, which browsers forbid setting on fetch.
 */

export interface NominatimResult {
    display_name: string;
    lat: string;
    lon: string;
    type: string;
    /** "City, ST", from /api/geocode (see utils/geo/placeRows). */
    label?: string;
    /** The county, only when two results share a label. */
    detail?: string | null;
}

/** The short name a picked result is stored under. */
export const placeLabel = (result: NominatimResult): string =>
    result.label ?? result.display_name.split(',').slice(0, 2).join(',').trim();

/**
 * Search for a location by name using the Nominatim geocoding API.
 * Returns up to 5 results. Pass an AbortSignal to cancel in-flight requests.
 */
export async function searchLocation(
    query: string,
    signal?: AbortSignal,
): Promise<NominatimResult[]> {
    if (!query || query.length < 3) return [];

    try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`, { signal });
        if (!res.ok) return [];

        const data: NominatimResult[] = await res.json();
        return data;
    } catch {
        // Aborted or network error — silently return empty
        return [];
    }
}
