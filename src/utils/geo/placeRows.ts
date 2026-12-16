/**
 * Turns Nominatim search results (with `addressdetails=1`) into place rows: "City, ST", with the county only
 * where two rows would otherwise read the same, and identical rows removed. Pure, so the route and tests share it.
 */

export interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  hamlet?: string;
  municipality?: string;
  suburb?: string;
  county?: string;
  state?: string;
  postcode?: string;
  'ISO3166-2-lvl4'?: string;
}

export interface RawPlace {
  display_name: string;
  lat: string;
  lon: string;
  type: string;
  name?: string;
  address?: NominatimAddress;
}

interface PlaceRow {
  display_name: string;
  lat: string;
  lon: string;
  type: string;
  /** "Tulsa, OK". */
  label: string;
  /** The county, only when another row has the same label. */
  detail: string | null;
}

const placeName = (place: RawPlace) => {
  const a = place.address ?? {};
  return a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality ?? a.suburb ?? place.name ?? place.display_name.split(',')[0];
};

/** "US-OK" becomes "OK"; territories without a state code keep their name ("Puerto Rico"). */
const stateCode = (address: NominatimAddress | undefined) => {
  const iso = address?.['ISO3166-2-lvl4'];
  const match = iso ? /^US-([A-Z]{2})$/.exec(iso) : null;
  return match ? match[1] : address?.state ?? null;
};

export function placeRows(results: RawPlace[], limit = 5): PlaceRow[] {
  const rows = results.map(place => {
    const state = stateCode(place.address);
    const name = placeName(place).trim();
    return {
      display_name: place.display_name,
      lat: place.lat,
      lon: place.lon,
      type: place.type,
      label: state && state !== name ? `${name}, ${state}` : name,
      county: place.address?.county ?? null,
    };
  });
  // Identical label and county: the same place returned twice (a city and its boundary, a ZIP and its town).
  const seen = new Set<string>();
  const unique = rows.filter(row => {
    const key = `${row.label}|${row.county ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
  const counts = new Map<string, number>();
  for (const row of unique) counts.set(row.label, (counts.get(row.label) ?? 0) + 1);
  return unique.map(({ county, ...row }) => ({ ...row, detail: (counts.get(row.label) ?? 0) > 1 ? county : null }));
}
