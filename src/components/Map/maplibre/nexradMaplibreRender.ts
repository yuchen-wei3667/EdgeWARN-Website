/** Station markers for the NEXRAD layer: badge HTML and zoom-bucketed filtering. */

export type NexradStationVisualState = 'selected' | 'available';

export function getNexradStationPalette(state: NexradStationVisualState): { background: string; outline: string; shadow: string } {
    switch (state) {
        case 'selected':
            return { background: '#166534', outline: '#22c55e', shadow: '0 0 0 2px rgba(34,197,94,0.26), 0 8px 18px rgba(0,0,0,0.45)' };
        case 'available':
            return { background: '#1d4ed8', outline: '#60a5fa', shadow: '0 0 0 1px rgba(96,165,250,0.18), 0 6px 14px rgba(0,0,0,0.35)' };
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
