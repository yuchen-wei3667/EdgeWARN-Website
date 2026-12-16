import { context2d } from './lifecycle';

/** Where the landing page's baked data and videos are served (public/landing). */
export const ASSET = '/landing/';

type LonLat =[lon: number, lat: number];
export type Ring = LonLat[];
export type Phenomenon = 'TO' | 'SV' | 'FF';

/* ---------- small maths ---------- */

export const toRad = (deg: number) => (deg * Math.PI) / 180;
/** Where p sits between a and b, clamped to 0..1. */
export const span = (a: number, b: number, p: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));
export const smoothstep = (x: number) => x * x * (3 - 2 * x);

const FRAME_MS = 1000 / 60;
/** The longest gap one easing step covers, so a stalled tab does not jump to the target. */
const MAX_STEP_MS = 100;
/**
 * The share of the remaining distance to ease this frame, so a fade takes the same time at any refresh rate. `perFrame`
 * is the share at 60 Hz; `last` is the previous frame's time, 0 when the animation is only starting.
 */
export const frameEase = (perFrame: number, time: number, last: number) => 1 - (1 - perFrame) ** (Math.min(MAX_STEP_MS, last ? time - last : FRAME_MS) / FRAME_MS);
/** Kilometres per degree of latitude, and of longitude at the equator. */
export const KM_PER_DEG_LAT = 110.57;
export const KM_PER_DEG_LON = 111.32;

/**
 * Maps a lon/lat `box` drawn at `aspect` (width / height) onto a `width` x `height` canvas without stretching it: the box
 * covers the canvas and is cropped around `focus`, never past its own edges. At the box's own aspect it fills exactly.
 */
export function coverBox(box: [west: number, south: number, east: number, north: number], aspect: number, width: number, height: number, focus: LonLat) {
    const [W, S, E, N] = box;
    const boxW = Math.max(width, height * aspect), boxH = boxW / aspect;
    const fx = ((focus[0] - W) / (E - W)) * boxW, fy = ((N - focus[1]) / (N - S)) * boxH;
    const ox = Math.min(boxW - width, Math.max(0, fx - width / 2)), oy = Math.min(boxH - height, Math.max(0, fy - height / 2));
    return {
        X: (lon: number) => ((lon - W) / (E - W)) * boxW - ox,
        Y: (lat: number) => ((N - lat) / (N - S)) * boxH - oy,
    };
}

/**
 * The longitude span a map window shows: `span` at the 16:10 window it was framed for, narrower when the window is taller
 * (a phone), so the crop zooms in and keeps its north-south extent instead of reaching past the radar's edges.
 */
export const coverSpan = (span: number, width: number, height: number) => span * Math.min(1, width / height / (16 / 10));

/** Even-odd test: is (x, y) inside the ring? */
export function pointInRing(x: number, y: number, ring: Ring): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[i], [bx, by] = ring[j];
        if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside;
}

/** "8:02 PM" for `seconds` after a pack's base time, in the pack's time zone (hours from UTC). */
export function clockLabel(base: string, tzHours: number, seconds: number): string {
    const date = new Date(Date.parse(base) + Math.round(seconds / 60) * 60_000 + tzHours * 3_600_000);
    const hours = date.getUTCHours();
    return `${hours % 12 || 12}:${String(date.getUTCMinutes()).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}

/* ---------- NWS warnings ---------- */

/** NWS warning colours: the single source for every warning polygon on the page. Fill alphas and the halo are shared too. */
export const NWS: Record<Phenomenon, { line: string; fill: string }> & { halo: string } = {
    TO: { line: '#ff0000', fill: 'rgba(255,0,0,.12)' },
    SV: { line: '#ffa500', fill: 'rgba(255,165,0,.06)' },
    FF: { line: '#d9534f', fill: 'rgba(139,0,0,.12)' },
    halo: 'rgba(6,12,26,.85)',
};
export const isPhenomenon = (code: string): code is Phenomenon => code === 'TO' || code === 'SV' || code === 'FF';

/**
 * A warning polygon the way the NWS colours it: fill, then a dark halo, then the coloured line.
 * `path` is a Path2D, or the context's current path when omitted. `unit`: map units per CSS pixel, for the halo width.
 */
export function drawNwsPolygon(ctx: CanvasRenderingContext2D, phenomenon: Phenomenon, lineWidth: number, path?: Path2D, unit = 1): void {
    const colours = NWS[phenomenon];
    const fill = () => (path ? ctx.fill(path) : ctx.fill());
    const stroke = () => (path ? ctx.stroke(path) : ctx.stroke());
    ctx.setLineDash([]);
    ctx.lineJoin = 'round';
    ctx.fillStyle = colours.fill;
    fill();
    ctx.strokeStyle = NWS.halo;
    ctx.lineWidth = lineWidth + 2 * unit;
    stroke();
    ctx.strokeStyle = colours.line;
    ctx.lineWidth = lineWidth;
    stroke();
}

/** Traces a lon/lat ring into the context's current path. */
export function traceRing(ctx: CanvasRenderingContext2D, ring: Ring, x: (lon: number) => number, y: (lat: number) => number): void {
    ctx.beginPath();
    ring.forEach(([lon, lat], k) => (k ? ctx.lineTo(x(lon), y(lat)) : ctx.moveTo(x(lon), y(lat))));
}

/** Strokes every county outline in one path. */
export function strokeCounties(ctx: CanvasRenderingContext2D, counties: Ring[], colour: string, x: (lon: number) => number, y: (lat: number) => number): void {
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const ring of counties) ring.forEach(([lon, lat], k) => (k ? ctx.lineTo(x(lon), y(lat)) : ctx.moveTo(x(lon), y(lat))));
    ctx.stroke();
}

/* ---------- radar colours ---------- */

/** NWS_Reflectivity from public/colormaps.json, the colormap CompRefQC uses in the dashboard: dBZ, r, g, b. */
const REFLECTIVITY_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 35, 150, 190], [5, 26, 26, 117], [10, 48, 48, 156], [15, 101, 101, 211], [20, 93, 251, 93], [25, 63, 198, 63],
    [30, 54, 155, 54], [35, 16, 99, 16], [40, 255, 255, 138], [45, 255, 176, 48], [50, 250, 0, 0], [55, 189, 0, 0],
    [60, 125, 0, 0], [65, 250, 187, 252], [70, 163, 86, 163], [75, 255, 255, 255], [80, 124, 124, 124], [85, 49, 49, 49],
];

/** Colour at `dbz`, interpolated between the stops and held past the last. */
function reflectivityColor(dbz: number): [number, number, number] {
    for (let i = 1; i < REFLECTIVITY_STOPS.length; i++) {
        const a = REFLECTIVITY_STOPS[i - 1], b = REFLECTIVITY_STOPS[i];
        if (dbz <= b[0]) {
            const t = Math.max(0, (dbz - a[0]) / (b[0] - a[0]));
            return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
        }
    }
    const last = REFLECTIVITY_STOPS[REFLECTIVITY_STOPS.length - 1];
    return [last[1], last[2], last[3]];
}

/** The lowest echo drawn on the flat maps (dBZ). */
const RADAR_FLOOR_DBZ = 8;
/** RGBA for each IEM n0q byte (dBZ = byte / 2 - 32.5): the colour, and an alpha that rises with echo strength. */
const RADAR_LUT = (() => {
    const lut = new Uint8ClampedArray(256 * 4);
    for (let v = 1; v < 256; v++) {
        const dbz = v / 2 - 32.5;
        if (dbz < RADAR_FLOOR_DBZ) continue;
        const [r, g, b] = reflectivityColor(dbz);
        lut.set([r, g, b, Math.min(235, 110 + (dbz - RADAR_FLOOR_DBZ) * 6)], v * 4);
    }
    return lut;
})();

/** An offscreen canvas of the given size, its pixels written by `fill`. */
export function pixelCanvas(width: number, height: number, fill: (data: Uint8ClampedArray) => void): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = context2d(canvas);
    const image = ctx.createImageData(width, height);
    fill(image.data);
    ctx.putImageData(image, 0, 0);
    return canvas;
}

/** Upsampled radar frames are about this many pixels wide; the canvas scales the rest of the way. */
const RADAR_UPSAMPLED_WIDTH = 960;

/**
 * One radar frame (width x height n0q bytes starting at `offset`) as a coloured canvas, upsampled the way the
 * interactive map's MRMS shader interpolates (maplibre/mrmsShader.ts): each pixel takes the four nearest cells, averages
 * the dBZ of the ones with echo only (an empty neighbour cannot pull the value toward zero), colours that value, and
 * scales the alpha by the share of the weight that had echo. Blending colours instead (canvas smoothing) mixes the
 * ramp's hues and fades every edge. The canvas covers the same box at a whole multiple of the cell size.
 */
export function radarFrameCanvas(bytes: Uint8Array, offset: number, width: number, height: number): HTMLCanvasElement {
    const scale = Math.max(1, Math.round(RADAR_UPSAMPLED_WIDTH / width));
    const outW = width * scale, outH = height * scale;
    const cell = (x: number, y: number) => bytes[offset + Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
    return pixelCanvas(outW, outH, data => {
        for (let py = 0; py < outH; py++) {
            const ty = (py + 0.5) / scale - 0.5, y0 = Math.floor(ty), fy = ty - y0;   // cell j has its centre at ty = j
            for (let px = 0; px < outW; px++) {
                const tx = (px + 0.5) / scale - 0.5, x0 = Math.floor(tx), fx = tx - x0;
                const a = cell(x0, y0), b = cell(x0 + 1, y0), c = cell(x0, y0 + 1), d = cell(x0 + 1, y0 + 1);
                if (!(a || b || c || d)) continue;
                const wa = a ? (1 - fx) * (1 - fy) : 0, wb = b ? fx * (1 - fy) : 0, wc = c ? (1 - fx) * fy : 0, wd = d ? fx * fy : 0;
                const coverage = wa + wb + wc + wd;
                if (coverage <= 0) continue;
                const sum = wa * a + wb * b + wc * c + wd * d;
                const lut = Math.round(sum / coverage) * 4, o = (py * outW + px) * 4;
                data[o] = RADAR_LUT[lut];
                data[o + 1] = RADAR_LUT[lut + 1];
                data[o + 2] = RADAR_LUT[lut + 2];
                data[o + 3] = RADAR_LUT[lut + 3] * coverage;
            }
        }
    });
}

/* ---------- baked data ---------- */

/** Decodes base64 of zlib bytes (the host serves no .bin, so binary data ships as base64 text). */
async function inflateBase64(base64: string): Promise<Uint8Array> {
    const zipped = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    return new Uint8Array(await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
}

export interface PackWarning {
    id: string;
    ph: Phenomenon;
    /** The NWS event name ("Flash Flood Warning") and the issuing office ("OKX"). */
    product: string;
    wfo: string;
    issue: number;
    expire: number;
    ring: Ring;
    tag?: string;
    dmg?: string;
    emerg?: boolean;
    /** Towns inside the polygon, filled in by the depth scene. */
    place?: string;
}
export interface PackCell { lat: number; lon: number; ring: Ring }
export interface PackReport { t: number; type: string; lat: number; lon: number }
/** public/landing/storm-<date>.json: one storm, its radar box and everything drawn over it. Times are seconds after `base`. */
export interface StormPackMeta {
    box: [west: number, south: number, east: number, north: number];
    base: string;
    tz: number;
    tzn: string;
    frames: number;
    /** Radar frame size, cells. */
    radar: [number, number];
    /** Rotation frame size, cells. */
    az: [number, number];
    /** Frame index of the still the depth scene shows (fractional: the clock reads it, the radar shows the nearest scan). */
    tf: number;
    /** The 3D box: west, east, south, north. */
    vbox: [number, number, number, number];
    towns: Array<[name: string, lon: number, lat: number]>;
    cells: PackCell[];
    motion: { bearing: number; kmh: number };
    warnings: PackWarning[];
    reports: PackReport[];
    counties: Ring[];
    nflash: number;
    capeGrid?: { w: number; h: number; data: number[]; box: [number, number, number, number] };
    /** Rows of [hPa, m, T C, Td C, wind deg, wind speed]. */
    sounding: Array<[number, number, number, number, number | null, number]>;
}
interface StormPack {meta: StormPackMeta; bytes: Uint8Array }

const stormPacks: Record<string, Promise<StormPack>> = {};
/**
 * A storm data pack (public/landing/<name>.json + .txt), fetched and decoded once per page load; the depth scene, the trust
 * strip and the toolkit share it. The .txt holds radar frames (IEM n0q bytes), rotation frames (MRMS AzShear), then GLM
 * flashes as uint16 triplets.
 */
export function stormPack(name: string): Promise<StormPack> {
    stormPacks[name] ??= (async () => {
        const [meta, base64] = await Promise.all([
            fetch(`${ASSET}${name}.json`).then(r => r.json() as Promise<StormPackMeta>),
            fetch(`${ASSET}${name}.txt`).then(r => r.text()),
        ]);
        return { meta, bytes: await inflateBase64(base64) };
    })().catch(error => {
        delete stormPacks[name];
        throw error;
    });
    return stormPacks[name];
}

/* ---------- StormProb ---------- */

interface StormProbField {counts: string; n: number; members: number; lon: number; lat: number; half_km: number }
export interface StormProbCycle { frame: number; field: StormProbField; leads: Array<{ ps: number }>; image?: HTMLCanvasElement }
/** public/landing/stormprob-<date>.json */
export interface StormProbRun { cycles: StormProbCycle[] }

/** The website's StormProb ramp (src/config/stormProb.ts): value %, r, g, b, alpha. */
const STORMPROB_RAMP = [[5, 255, 240, 150, 90], [20, 255, 205, 70, 170], [40, 255, 140, 30, 225], [60, 235, 60, 30, 255], [80, 190, 20, 60, 255], [100, 130, 0, 90, 255]] as const;
/** The same ramp as legend gradient stops: position, "r,g,b". */
const STORMPROB_LEGEND: ReadonlyArray<[number, string]> = [[0, '255,240,150'], [0.2, '255,205,70'], [0.4, '255,140,30'], [0.6, '235,60,30'], [0.8, '190,20,60'], [1, '130,0,90']];

/**
 * A StormProb field as a softened image: the share of 20 simulated storms whose footprint covers each point between
 * T+15 and T+60, coloured with the ramp, nothing under 5%.
 */
async function stormProbImage(field: StormProbField): Promise<HTMLCanvasElement> {
    const counts = await inflateBase64(field.counts);
    const n = field.n;
    const sharp = pixelCanvas(n, n, data => {
        for (let p = 0; p < n * n; p++) {
            const value = (counts[p] / field.members) * 100;
            if (value < 5) continue;
            let k = 1;
            while (k < STORMPROB_RAMP.length - 1 && STORMPROB_RAMP[k][0] < value) k++;
            const a = STORMPROB_RAMP[k - 1], b = STORMPROB_RAMP[k];
            const t = Math.min(1, Math.max(0, (value - a[0]) / (b[0] - a[0])));
            for (let q = 0; q < 4; q++) data[p * 4 + q] = a[q + 1] + (b[q + 1] - a[q + 1]) * t;
        }
    });
    const soft = document.createElement('canvas');
    soft.width = soft.height = n;
    const ctx = context2d(soft);
    ctx.filter = 'blur(1.1px)';
    ctx.drawImage(sharp, 0, 0);
    return soft;
}

/** Draws a cycle's field image centred on its point, scaled by its half-width in km. */
export function drawStormProbField(ctx: CanvasRenderingContext2D, cycle: StormProbCycle, refLat: number, x: (lon: number) => number, y: (lat: number) => number): void {
    if (!cycle.image) return;
    const f = cycle.field, kx = KM_PER_DEG_LON * Math.cos(toRad(refLat)), ky = KM_PER_DEG_LAT;
    const x0 = x(f.lon - f.half_km / kx), x1 = x(f.lon + f.half_km / kx), y0 = y(f.lat + f.half_km / ky), y1 = y(f.lat - f.half_km / ky);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(cycle.image, x0, y0, x1 - x0, y1 - y0);
}

/** The StormProb legend bar ("5%" to "100%" under a caption), bottom right of a map. */
export function drawStormProbLegend(ctx: CanvasRenderingContext2D, opts: { x: number; y: number; width: number; height: number; caption: string; font: string; captionAlign: CanvasTextAlign; captionGap: number }): void {
    const { x, y, width, height } = opts;
    const gradient = ctx.createLinearGradient(x, 0, x + width, 0);
    STORMPROB_LEGEND.forEach(([at, rgb]) => gradient.addColorStop(at, `rgb(${rgb})`));
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = '#c3cfde';
    ctx.font = opts.font;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText('5%', x, y - 2);
    ctx.textAlign = 'right';
    ctx.fillText('100%', x + width, y - 2);
    ctx.textAlign = opts.captionAlign;
    ctx.fillText(opts.caption, opts.captionAlign === 'center' ? x + width / 2 : x + width, y - opts.captionGap);
}

/** Fetches a StormProb run and draws every cycle's field image; null when the run is not available. */
export async function loadStormProb(url: string, onlyFrame?: number): Promise<StormProbRun | null> {
    try {
        const run = await (await fetch(url)).json() as StormProbRun;
        for (const cycle of run.cycles) if (onlyFrame === undefined || cycle.frame === onlyFrame) cycle.image = await stormProbImage(cycle.field);
        return run;
    } catch {
        return null;
    }
}
