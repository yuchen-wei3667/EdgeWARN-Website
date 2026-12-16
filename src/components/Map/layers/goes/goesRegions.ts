/**
 * Short names for where a mesoscale box sits, matched on its centre. Boxes are checked in order, so
 * small, specific regions come before the broad ones that contain them. No match means no name: the
 * sector menu then leaves the location out rather than guessing.
 */
interface Region { name: string; west: number; south: number; east: number; north: number }

const REGIONS: readonly Region[] = [
    // Coasts and small regions first.
    { name: 'Florida Keys', west: -82.5, south: 24.2, east: -80, north: 25.3 },
    { name: 'South Florida', west: -82.5, south: 25.3, east: -79.8, north: 27.3 },
    { name: 'Central Florida', west: -83.2, south: 27.3, east: -79.8, north: 29.3 },
    { name: 'North Florida', west: -87.7, south: 29.3, east: -80.8, north: 31 },
    { name: 'Puerto Rico and the Virgin Islands', west: -68, south: 17.5, east: -64.2, north: 19 },
    { name: 'Chesapeake Bay', west: -77.5, south: 36.8, east: -75.8, north: 39.6 },
    { name: 'Mid-Atlantic coast', west: -77.5, south: 36.5, east: -71.5, north: 41 },
    { name: 'Southern New England', west: -74, south: 41, east: -69.5, north: 42.9 },
    { name: 'Northern New England', west: -73.5, south: 42.9, east: -66.8, north: 47.5 },
    { name: 'Carolinas and Georgia', west: -85.6, south: 30.5, east: -75.4, north: 36.5 },
    { name: 'Upper Texas coast', west: -96.5, south: 28.3, east: -93.5, north: 30.5 },
    { name: 'South Texas', west: -100.5, south: 25.8, east: -96.5, north: 29 },
    { name: 'Louisiana coast', west: -93.9, south: 28.8, east: -88.8, north: 30.6 },
    { name: 'Central Gulf Coast', west: -91, south: 29.5, east: -85, north: 31.5 },
    { name: 'Puget Sound', west: -123.8, south: 46.8, east: -121.8, north: 48.9 },
    { name: 'Southern California', west: -121, south: 32.5, east: -114.1, north: 35.5 },
    { name: 'Northern California', west: -124.5, south: 37, east: -119.5, north: 42 },
    { name: 'Desert Southwest', west: -117, south: 31.3, east: -106, north: 36.5 },
    { name: 'Four Corners', west: -112, south: 35.5, east: -105.5, north: 39.5 },
    { name: 'Front Range', west: -106.5, south: 37.5, east: -103.5, north: 41.5 },
    // Interior regions.
    { name: 'Southern Plains', west: -103, south: 30, east: -94, north: 37 },
    { name: 'Central Plains', west: -103, south: 37, east: -94, north: 41 },
    { name: 'Northern Plains', west: -104.1, south: 41, east: -96, north: 49 },
    { name: 'Upper Midwest', west: -97.5, south: 41, east: -86.5, north: 49.5 },
    { name: 'Great Lakes', west: -92.5, south: 41, east: -75.5, north: 49 },
    { name: 'Ohio Valley', west: -91, south: 36.5, east: -79.5, north: 41.5 },
    { name: 'Tennessee Valley', west: -90.3, south: 34.5, east: -81.5, north: 36.7 },
    { name: 'Mid-South', west: -94.6, south: 32, east: -88, north: 36.5 },
    { name: 'Deep South', west: -94, south: 30.5, east: -84.9, north: 35 },
    { name: 'Appalachians', west: -84, south: 35, east: -77, north: 40 },
    { name: 'Northeast', west: -80.5, south: 39.6, east: -73.5, north: 45.1 },
    { name: 'Northern Rockies', west: -117.3, south: 42, east: -104, north: 49 },
    { name: 'Great Basin', west: -120, south: 36.5, east: -111, north: 42 },
    { name: 'Pacific Northwest', west: -125, south: 42, east: -116.5, north: 49 },
    { name: 'Rio Grande Valley', west: -108, south: 25.8, east: -100.5, north: 32 },
    // Water and neighbours.
    { name: 'Western Gulf of Mexico', west: -98, south: 18, east: -90, north: 28.3 },
    { name: 'Eastern Gulf of Mexico', west: -90, south: 21, east: -82.5, north: 29.5 },
    { name: 'Bahamas', west: -79.8, south: 20.5, east: -72.5, north: 27.5 },
    { name: 'Western Caribbean', west: -88, south: 9, east: -75, north: 21 },
    { name: 'Eastern Caribbean', west: -75, south: 9, east: -59, north: 18.5 },
    { name: 'Western Atlantic', west: -75, south: 27.5, east: -60, north: 36.5 },
    { name: 'Northwest Atlantic', west: -71.5, south: 36.5, east: -55, north: 46 },
    { name: 'Southern Ontario and Quebec', west: -84, south: 45, east: -70, north: 50 },
    { name: 'Atlantic Canada', west: -69, south: 43.5, east: -52, north: 51 },
    { name: 'Northern Mexico', west: -110, south: 22, east: -98, north: 31.3 },
    { name: 'Southern Mexico', west: -105, south: 14.5, east: -94.5, north: 22 },
    { name: 'Central America', west: -92.5, south: 7, east: -77, north: 18.5 },
];

export function regionName(lon: number, lat: number): string | null {
    return REGIONS.find((r) => lon >= r.west && lon <= r.east && lat >= r.south && lat <= r.north)?.name ?? null;
}

export const GOES_REGION_COUNT = REGIONS.length;
