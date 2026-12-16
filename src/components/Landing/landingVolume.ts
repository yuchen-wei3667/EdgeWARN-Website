import { VOLUME_DUALPOL_MASK_DBZ } from '@/config/mrmsVolume';
import { buildFieldScale } from '@/components/Map/ui/radarVolume/volumeColor';
import { DEFAULT_CAMERA, cameraMatrices, projectPoint, type CameraMatrices, type OrbitCamera, type SceneBox } from '@/components/Map/ui/radarVolume/volumeCamera';
import { levelModel, prepareVolume, type LevelModel, type PreparedVolume } from '@/components/Map/ui/radarVolume/volumeData';
import { VolumeRenderer } from '@/components/Map/ui/radarVolume/volumeRenderer';
import { loadBundledColormaps } from '@/utils/colormaps/bundle';
import { volumeLevels, type GridRect, type LatLngBounds } from '@edgewarn/web-utils/mrms';

export { DEFAULT_CAMERA, clampCamera } from '@/components/Map/ui/radarVolume/volumeCamera';

/**
 * The landing page's "Go deeper" view: the dashboard's own 3D radar viewer (VolumeRenderer, camera, colours and
 * level model from Map/ui/radarVolume) drawing a real MRMS scan baked into public/landing by
 * scripts/landing/bake-volume.mjs. The landing scene owns the camera so it can fly from a bird's-eye view down
 * into the orbit view; this module turns a camera into pixels and draws the dashboard's box, height axis and north arrow.
 */

/** public/landing/volume-<date>.json, beside the .txt of base64 zlib bytes (one byte a cell, 0 = no data, else (dBZ + 32.5) * 2). */
interface VolumePackMeta { rect: GridRect; nx: number; ny: number; levelsKm: number[] }

interface LandingVolume { prepared: PreparedVolume; model: LevelModel; scale: ReturnType<typeof buildFieldScale> }

/** The bird's-eye pitch: just short of straight down, where the orbit camera's up vector still holds. */
const TOP_PITCH = (89.5 * Math.PI) / 180;
const TOP_MARGIN_KM = 0.5;
const AXIS_TICKS_KM = [5, 10, 15] as const;
const NORTH_ARROW_FRACTION = 0.12;
const NORTH_LABEL_FACTOR = 1.35;
const AXIS_TEXT_GAP = 6;
/** Share of a narrow stage's width the orbit view's box may span, and the room (px) kept beside it for the "15 km" labels. */
const ORBIT_FILL = 0.92;
const AXIS_LABEL_ROOM = 44;
const MAX_DPR = 1.5;
/** The dashboard's 3D colours (radarVolume.module.css: --rv-plot-bg, --rv-land, the amber box and the axis grey). */
const PLOT_BG: [number, number, number] = [4 / 255, 8 / 255, 18 / 255];
const LAND: [number, number, number] = [11 / 255, 20 / 255, 36 / 255];
/** The landing depth scene's ground (landing.css --panel, the flat map's fill). */
const MAP_GROUND: [number, number, number] = [10 / 255, 18 / 255, 36 / 255];
const BOX_COLOR = '#fbbf24';
const AXIS_COLOR = 'rgba(148,163,184,.3)';
const AXIS_TEXT = '#8a9bb0';
const NORTH_TEXT = '#94a3b8';
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

/** Fetches and decodes the baked scan and builds what the renderer uploads, cropped to `box` like the dashboard's 3D box. */
export async function loadLandingVolume(url: string, box: LatLngBounds): Promise<LandingVolume> {
    const [meta, b64, colormaps] = await Promise.all([
        fetch(`${url}.json`).then(r => r.json() as Promise<VolumePackMeta>),
        fetch(`${url}.txt`).then(r => r.text()),
        loadBundledColormaps(),
    ]);
    const zipped = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const raw = new Uint8Array(await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const cells = meta.nx * meta.ny;
    const data = meta.levelsKm.map((_, k) => {
        const values = new Float32Array(cells);
        for (let i = 0; i < cells; i++) { const v = raw[k * cells + i]; values[i] = v ? v / 2 - 32.5 : NaN; }
        return values;
    });
    // the dashboard's level list, with the heights the pack was baked at
    const levels = volumeLevels('reflectivity').map((l, k) => ({ ...l, levelKm: meta.levelsKm[k] ?? l.levelKm }));
    const scale = buildFieldScale('reflectivity', colormaps);
    const prepared = prepareVolume({ box, region: { rect: meta.rect, data, missing: data.map(() => false), levels }, mask: null, fieldScale: scale, reflScale: scale });
    const model = levelModel(meta.levelsKm);
    if (!prepared || !model) throw new Error('The 3D pack has no usable levels');
    return { prepared, model, scale };
}

/** CSS gradient of the volume's colours from `lo` to `hi` dBZ, for the colour bar under the view. */
export function colorBar(volume: LandingVolume, lo: number, hi: number, stops = 11): string {
    const { ramp, min, max } = volume.scale;
    const at = (v: number) => Math.min(ramp.length / 4 - 1, Math.max(0, Math.round(((v - min) / (max - min)) * (ramp.length / 4 - 1)))) * 4;
    const parts = Array.from({ length: stops }, (_, i) => {
        const k = at(lo + ((hi - lo) * i) / (stops - 1));
        return `rgb(${ramp[k]} ${ramp[k + 1]} ${ramp[k + 2]}) ${((i / (stops - 1)) * 100).toFixed(0)}%`;
    });
    return `linear-gradient(90deg,${parts.join(',')})`;
}

interface ViewParams {
    camera: OrbitCamera; hideBelow: number; stretch: number;
    /** 0..1, the box, axis and north arrow. */
    chrome: number;
    /** 0..1, the background from the landing map's ground (0, so the view arrives on the map's own colour) to the dashboard's plot colour (1, the default). */
    plot?: number;
}

/** One stage of the landing page: a WebGL canvas for the volume and a 2D canvas above it for the box and labels. */
export class LandingVolumeView {
    private renderer: VolumeRenderer;
    private gl: HTMLCanvasElement;
    private overlay: HTMLCanvasElement;
    private volume: LandingVolume;

    /** Throws when WebGL 2 is not available. */
    constructor(gl: HTMLCanvasElement, overlay: HTMLCanvasElement, volume: LandingVolume) {
        this.gl = gl;
        this.overlay = overlay;
        this.volume = volume;
        this.renderer = new VolumeRenderer(gl);
        this.renderer.upload(volume.prepared, volume.scale, volume.scale);
    }

    private scene(stretch: number): SceneBox {
        const { sizeKm } = this.volume.prepared;
        return { halfX: sizeKm.x / 2, halfY: sizeKm.y / 2, height: (this.volume.model.km[3] + TOP_MARGIN_KM) * stretch };
    }

    /** Screen box (CSS px, stage origin) of the floor under a camera. */
    floorRect(camera: OrbitCamera, stretch: number, width: number, height: number): { x: number; y: number; w: number; h: number } {
        const scene = this.scene(stretch);
        const mats = cameraMatrices(camera, scene, width / height);
        const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => projectPoint(mats.viewProj, [sx * scene.halfX, sy * scene.halfY, 0], width, height));
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }

    /** The bird's-eye camera, north up, zoomed so the floor fills `fill` of the stage. */
    topCamera(stretch: number, width: number, height: number, fill = 0.92): OrbitCamera {
        let camera: OrbitCamera = { yaw: 0, pitch: TOP_PITCH, zoom: 1 };
        // the projected size is close to proportional to zoom; two passes settle it
        for (let i = 0; i < 2; i++) {
            const r = this.floorRect(camera, stretch, width, height);
            camera = { ...camera, zoom: camera.zoom * Math.min((width * fill) / r.w, (height * fill) / r.h) };
        }
        return camera;
    }

    /**
     * The orbit view's zoom factor: the camera frames the box by the stage's height, so on a narrow (phone) stage the floor
     * and its height labels would run off the sides. Below 1 only there; 1 wherever the default view already fits.
     */
    fitZoom(stretch: number, width: number, height: number): number {
        const scene = this.scene(stretch);
        let zoom = 1;
        // the projected width is close to proportional to zoom; two passes settle it
        for (let i = 0; i < 2; i++) {
            const mats = cameraMatrices({ ...DEFAULT_CAMERA, zoom }, scene, width / height);
            const xs = [-1, 1].flatMap(sx => [-1, 1].flatMap(sy => [0, scene.height].map(z => projectPoint(mats.viewProj, [sx * scene.halfX, sy * scene.halfY, z], width, height)[0])));
            // the view centres the box, so the labels' room is kept on both sides
            zoom *= (width * ORBIT_FILL - 2 * AXIS_LABEL_ROOM) / (Math.max(...xs) - Math.min(...xs));
        }
        return Math.min(1, zoom);
    }

    draw(params: ViewParams, width: number, height: number): void {
        if (!width || !height) return;
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
        for (const c of [this.gl, this.overlay]) {
            const w = Math.round(width * dpr), h = Math.round(height * dpr);
            if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        }
        const scene = this.scene(params.stretch);
        const mats = cameraMatrices(params.camera, scene, width / height);
        const plot = params.plot ?? 1;
        const bg = PLOT_BG.map((c, i) => MAP_GROUND[i] + (c - MAP_GROUND[i]) * plot) as [number, number, number];
        this.renderer.draw({
            invViewProj: mats.invViewProj, look: 'volume', hideBelow: params.hideBelow, stretch: params.stretch, dual: false,
            gate: Math.max(VOLUME_DUALPOL_MASK_DBZ, params.hideBelow), model: this.volume.model, bg, land: LAND,
        });
        const ctx = this.overlay.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        if (params.chrome > 0.01) this.drawChrome(ctx, mats, scene, params, width, height);
    }

    /** The dashboard's overlay: a dashed amber box with four posts, the height axis on the left-most corner, and north. */
    private drawChrome(ctx: CanvasRenderingContext2D, mats: CameraMatrices, scene: SceneBox, params: ViewParams, width: number, height: number): void {
        const at = (x: number, y: number, z: number) => projectPoint(mats.viewProj, [x, y, z], width, height);
        const { halfX: hx, halfY: hy, height: top } = scene;
        const floor: Array<[number, number]> = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
        const base = floor.map(([x, y]) => at(x, y, 0)), tops = floor.map(([x, y]) => at(x, y, top));
        ctx.globalAlpha = params.chrome;
        ctx.strokeStyle = BOX_COLOR;
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        base.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        base.forEach(([x, y], i) => { ctx.moveTo(x, y); ctx.lineTo(tops[i][0], tops[i][1]); });
        ctx.stroke();
        ctx.setLineDash([]);
        let corner = 0;
        base.forEach(([x], i) => { if (x < base[corner][0]) corner = i; });
        const [cx, cy] = floor[corner];
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(base[corner][0], base[corner][1]);
        ctx.lineTo(tops[corner][0], tops[corner][1]);
        ctx.stroke();
        ctx.font = `11px ${MONO}`;
        ctx.fillStyle = AXIS_TEXT;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const km of AXIS_TICKS_KM) { const [x, y] = at(cx, cy, km * params.stretch); ctx.fillText(`${km} km`, x - AXIS_TEXT_GAP, y); }
        const arrow = Math.min(hx, hy) * 2 * NORTH_ARROW_FRACTION;
        const a = at(0, hy, 0), b = at(0, hy + arrow, 0), t = at(0, hy + arrow * NORTH_LABEL_FACTOR, 0);
        ctx.strokeStyle = AXIS_COLOR;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.fillStyle = NORTH_TEXT;
        ctx.textAlign = 'center';
        ctx.fillText('N', t[0], t[1]);
        ctx.globalAlpha = 1;
    }

    dispose(): void { this.renderer.dispose(); }
}
