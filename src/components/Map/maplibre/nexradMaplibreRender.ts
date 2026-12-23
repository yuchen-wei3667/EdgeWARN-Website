/** Station markers for the station radar layers: badge HTML, and which stations a zoom has room for. */
import { mercatorX, mercatorY } from '../../../utils/helpers/geo.ts';

/** `terminal`: a TDWR, told apart by colour where both networks are on. */
export type NexradStationVisualState = 'selected' | 'available' | 'terminal';

export function getNexradStationPalette(state: NexradStationVisualState): { background: string; outline: string; shadow: string } {
    switch (state) {
        case 'selected':
            return { background: '#166534', outline: '#22c55e', shadow: '0 0 0 2px rgba(34,197,94,0.26), 0 8px 18px rgba(0,0,0,0.45)' };
        case 'available':
            return { background: '#1d4ed8', outline: '#60a5fa', shadow: '0 0 0 1px rgba(96,165,250,0.18), 0 6px 14px rgba(0,0,0,0.35)' };
        case 'terminal':
            return { background: '#6d28d9', outline: '#a78bfa', shadow: '0 0 0 1px rgba(167,139,250,0.18), 0 6px 14px rgba(0,0,0,0.35)' };
    }
}

export function buildNexradStationHtml(siteId: string, state: NexradStationVisualState, zoom: number): { html: string; width: number; height: number } {
    const compact = zoom < 6;
    const { background, outline, shadow } = getNexradStationPalette(state);
    const fontSize = compact ? 10 : 11;
    const padding = compact ? '2px 9px' : '3px 11px';
    return {
        html: `<div style="display:flex;align-items:center;justify-content:center;padding:${padding};border-radius:10px;background:${background};border:1px solid ${outline};box-shadow:${shadow};color:#f8fafc;font-size:${fontSize}px;font-weight:800;letter-spacing:.03em;line-height:1;white-space:nowrap;text-align:center;">${siteId}</div>`,
        width: compact ? 42 : 48,
        height: compact ? 18 : 21,
    };
}

/** Zoom-bucketed station filtering (a station every 2.5 to 5 degrees when zoomed out). */
export function filterNexradSitesByZoom<T extends { id: string; lat: number; lon: number }>(
    sites: T[],
    zoom: number,
    selectedSiteId: string | null,
): T[] {
    let gridDegrees: number | null = null;

    if (zoom < 4) gridDegrees = null;
    else if (zoom < 5) gridDegrees = 5;
    else if (zoom < 6) gridDegrees = 2.5;
    else return sites;

    const seen = new Set<string>();
    return sites.filter((site) => {
        if (selectedSiteId && site.id === selectedSiteId) return true;
        if (gridDegrees === null) return false;
        const cellKey = `${Math.round(site.lat / gridDegrees)},${Math.round(site.lon / gridDegrees)}`;
        if (seen.has(cellKey)) return false;
        seen.add(cellKey);
        return true;
    });
}

interface Place { id: string; lat: number; lon: number }

/** MapLibre's world is this many pixels wide at zoom 0. */
const WORLD_PX = 512;
/** Room a badge needs, centre to centre: its size at full zoom and a small gap. */
const BADGE_SPACE_PX = { x: 52, y: 24 };
const TDWR_MIN_ZOOM = 4;

/**
 * The TDWRs whose badges have room at this zoom. They stand a few kilometres from each other around the big cities and
 * from the WSR-88D nearby, so a degree grid would not keep them apart: one that would cover a badge already `placed`
 * waits until the map is zoomed in. The open station always shows.
 */
export function tdwrSitesWithRoom<T extends Place>(sites: readonly T[], placed: readonly Place[], zoom: number, selectedSiteId: string | null): T[] {
    const world = WORLD_PX * 2 ** zoom;
    const at = ({ lat, lon }: Place) => ({ x: mercatorX(lon) * world, y: mercatorY(lat) * world });
    const open = sites.filter((site) => site.id === selectedSiteId);
    if (zoom < TDWR_MIN_ZOOM) return open;
    const taken = [...placed, ...open].map(at);
    return sites.filter((site) => {
        if (site.id === selectedSiteId) return true;
        const here = at(site);
        if (taken.some((other) => Math.abs(other.x - here.x) < BADGE_SPACE_PX.x && Math.abs(other.y - here.y) < BADGE_SPACE_PX.y)) return false;
        taken.push(here);
        return true;
    });
}
