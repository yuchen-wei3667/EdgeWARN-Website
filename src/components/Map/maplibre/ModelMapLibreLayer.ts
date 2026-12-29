'use client';

import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { MODEL_COARSEST_LEVEL, MODEL_PRELOAD_OVERVIEW_FRAMES, MODEL_UPLOADS_PER_FRAME, type ModelLevel } from '@/config/models.ts';
import { MODEL_TILE_SIZE } from '@edgewarn/web-utils/models';
import { fieldFloor, isVectorField, type ModelFieldDef } from '@edgewarn/web-utils/models';
import { getDataset, type ModelId } from '@edgewarn/web-utils/models';
import type { ModelGrid } from '@edgewarn/web-utils/grib2';
import { projectionFor, type GridProjection } from '@edgewarn/web-utils/models';
import { modelFrameId, type ModelTileKey } from '@/utils/models/protocol';
import { levelLayout, tileTexels } from '@edgewarn/web-utils/models';
import { chooseModelLevel, finerRectsByTile, type ViewBounds } from '../layers/models/modelGeometry';
import { movingGridKey, planModelTiles } from '../layers/models/frameGrid';
import { ModelGpuTileStore } from '../layers/models/ModelGpuTileStore';
import type { ModelResolvedColormap } from '../layers/models/modelColormap';
import { MODEL_COLORMAP_TEXTURE_SIZE } from '../layers/models/modelColormap';
import { modelTileSampler, readsNearest } from '../layers/models/modelSampling';
import { lookAheadPriority, MODEL_PRIORITY } from '../layers/models/ModelTilePipeline';
import type { ModelFrameRef, ModelPipelineTile, ModelSubscription, ModelTilePipeline } from '../layers/models/ModelTilePipeline';
import {
    modelFragmentShader, MODEL_MAX_SKIP_RECTS, MODEL_PROJECTION_UNIFORMS, MODEL_UNIFORMS, modelVertexShader, type ModelProjectionShader,
    modelReliefFragmentShader, modelReliefVertexShader, MODEL_RELIEF_UNIFORMS,
} from './modelsShader';
import { reliefHeight, reliefMeshData, RELIEF_VERTEX_FLOATS, supportsRelief } from '../layers/models/modelRelief';
import { linkGlProgram } from './glProgram';
import { segmentsKey } from './segmentBlendShader';
import type { Colormap } from '@/types';
import { clamp } from '@edgewarn/web-utils/geo';
import { mercatorX, mercatorY } from '@/utils/helpers/geo';
import { tileId } from '@/utils/helpers/tiles';
import { MapLayerEvents } from '../layers/tiles/layerEvents';

export type ModelLayerPhase = 'idle' | 'loading' | 'ready' | 'missing' | 'error';
export interface ModelLayerStatus { phase: ModelLayerPhase; message: string | null; done: number; total: number }

interface ModelMapLibreLayerOptions {
    /** The MapLibre layer id; a second field on the same map needs its own. */
    id?: string;
    pipeline: ModelTilePipeline;
    /** The dataset the layer starts on; each frame names its own, and the layer follows it. */
    model: ModelId;
    field: ModelFieldDef;
    colormap: ModelResolvedColormap;
    opacity?: number;
    /** A frame (shown or preloaded) has every tile it asked for drawable, or can never have them. */
    onFrameDrawable?: (frameId: string) => void;
    /** The layer now draws this frame. */
    onFrameShown?: (frameId: string | null) => void;
    onStatus?: (status: ModelLayerStatus) => void;
    /** Delay before a camera move starts new decodes, while resident tiles keep drawing. */
    settleMs?: number;
    strictFrames?: boolean;
    retainPreviousFrame?: boolean;
    /**
     * The camera never moves and each frame is drawn once (an export): only the tiles in view load, without the ring around
     * them or the overview under them, and the tiles of frames already drawn are dropped.
     */
    fixedView?: boolean;
    onFrameFailed?: (frameId: string) => void;
    onFrameInvalidated?: (frameId: string) => void;
    /** The CPU copies the readout asked for (`sample`) for the shown frame have landed. */
    onReadoutData?: (frameId: string) => void;
}

/** Latitude limit of the flat map; globe vertices also carry their unclipped latitude. */
const MERCATOR_MAX_LAT = 85.0511;
const mercY = (lat: number) => mercatorY(clamp(lat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT));
/** Degrees added around each tile's quad so float rounding never clips its edge. */
const QUAD_PAD_DEG = 0.05;
/** A tile's quad is cut into cells about this many degrees across, so on the globe its flat triangles stay close to the curved surface. */
const MESH_CELL_DEG = 2;

/** Share of the colormap's range over which a field fades in above its floor. */
const MASK_FEATHER = 0.01;

interface QuadMesh { buffer: WebGLBuffer; vertices: number }
/** A tile's 3D surface: its vertex and index buffers, or null where the tile cannot be laid as one (a pole). */
interface ReliefMesh { vertices: WebGLBuffer; indices: WebGLBuffer; count: number }
/** 3D surfaces kept on the GPU, about 2 MB each; a view that needs more keeps the ones it draws. */
const RELIEF_MESHES_KEPT = 24;

/**
 * Grid cells between the lines of a grid-space mesh: the largest power-of-two share of a full-detail tile whose
 * cells span at most MESH_CELL_DEG near the grid's centre. Every tile edge of every level then lies on a mesh line.
 */
function latticeStep(grid: ModelGrid, proj: GridProjection, factors: readonly number[]): number {
    const ci = grid.nx / 2, cj = grid.ny / 2;
    const [lat, lng] = proj.inverse(ci, cj);
    let step = MODEL_TILE_SIZE * factors[0];
    for (; step > 1 && step % 2 === 0; step /= 2) {
        const [latI, lngI] = proj.inverse(ci + step, cj);
        const [latJ, lngJ] = proj.inverse(ci, cj + step);
        const span = Math.max(Math.abs(latI - lat), Math.abs(lngI - lng), Math.abs(latJ - lat), Math.abs(lngJ - lng));
        if (span <= MESH_CELL_DEG) break;
    }
    return step;
}

/** Fractional cell positions of the mesh lines from `a` to `b`: both ends, and every lattice line between. */
function latticeLines(a: number, b: number, step: number): number[] {
    const out = [a];
    for (let k = Math.floor((a + 0.5) / step) + 1; k * step - 0.5 < b; k++) out.push(k * step - 0.5);
    out.push(b);
    return out;
}

/**
 * The triangles of a tile laid on the grid itself: lines of constant i and j, projected to mercator, so the mesh
 * follows the tile's own outline instead of a lng/lat box around it. It reaches one texel past the tile's interior
 * on every side, since a projected grid line is a curve and the straight edge between two lattice points cuts
 * across it; the fragment shader's owner test keeps each pixel to one tile. `skip` (whole-cell rectangles of finer
 * resident tiles) leaves out the lattice cells they cover, with one cell of slack for the same curve. Null where a
 * tile cannot be laid this way (it crosses the antimeridian or holds a pole): the caller falls back to a box.
 */
function gridMeshData(ctx: GridContext, key: ModelTileKey, step: number, skip?: Float32Array): Float32Array | null {
    const { grid, proj, factors } = ctx;
    const f = factors[key.level];
    const layout = levelLayout(key.level, grid.nx, grid.ny, factors);
    const { c0, r0, c1, r1 } = tileTexels(layout, key.tx, key.ty);
    const is = latticeLines(c0 * f - 0.5 - f, Math.min(c1 * f, grid.nx) - 0.5 + f, step);
    const js = latticeLines(r0 * f - 0.5 - f, Math.min(r1 * f, grid.ny) - 0.5 + f, step);
    const lat = new Float64Array(is.length * js.length);
    const lng = new Float64Array(is.length * js.length);
    let west = Infinity, east = -Infinity;
    for (let b = 0; b < js.length; b++) {
        for (let a = 0; a < is.length; a++) {
            const [y, x] = proj.inverse(is[a], js[b]);
            if (!Number.isFinite(y) || !Number.isFinite(x)) return null;
            lat[b * is.length + a] = Math.max(-90, Math.min(90, y));
            lng[b * is.length + a] = x;
            west = Math.min(west, x);
            east = Math.max(east, x);
        }
    }
    if (east - west >= 180) return null;
    // Off the grid nothing is drawn anyway, so it counts as covered.
    const inside = (i: number, j: number) => {
        if (i < -0.5 || j < -0.5 || i > grid.nx - 0.5 || j > grid.ny - 0.5) return true;
        for (let k = 0; k < skip!.length; k += 4) {
            if (i > skip![k] - 0.5 && j > skip![k + 1] - 0.5 && i < skip![k + 2] - 0.5 && j < skip![k + 3] - 0.5) return true;
        }
        return false;
    };
    // Tile edges are lattice lines, so a lattice cell lies in one finer tile's rectangle or none. It is left out when
    // that tile covers it and the finer tiles also cover one cell past each of its sides: the slack for the curve.
    const covered = (ia: number, ib: number, ja: number, jb: number) => {
        if (!skip) return false;
        const ci = (ia + ib) / 2, cj = (ja + jb) / 2;
        return inside(ci, cj) && inside(ia - 1, cj) && inside(ib + 1, cj) && inside(ci, ja - 1) && inside(ci, jb + 1);
    };
    const out = new Float32Array((is.length - 1) * (js.length - 1) * 18);
    let at = 0;
    const put = (v: number) => { out[at++] = mercatorX(lng[v]); out[at++] = mercY(lat[v]); out[at++] = lat[v]; };
    for (let b = 0; b + 1 < js.length; b++) {
        for (let a = 0; a + 1 < is.length; a++) {
            if (covered(is[a], is[a + 1], js[b], js[b + 1])) continue;
            const v00 = b * is.length + a, v10 = v00 + 1, v01 = v00 + is.length, v11 = v01 + 1;
            for (const v of [v00, v10, v01, v10, v11, v01]) put(v);
        }
    }
    return out.subarray(0, at);
}

/**
 * What the layer needs of one dataset's grid: its declared grid, the projection onto it and the level factors. For a
 * moving grid (`moving`) the declared grid is only the shape and a placeholder corner: it plans tiles, and each frame is
 * projected with the grid its own tiles carry (`frameContext`).
 */
interface GridContext { model: ModelId; label: string; grid: ModelGrid; proj: GridProjection; factors: readonly number[]; moving: boolean }
const gridContexts = new ExpiringMap<ModelId, GridContext>();
function gridContext(model: ModelId): GridContext {
    let ctx = gridContexts.get(model);
    if (!ctx) {
        const dataset = getDataset(model);
        ctx = { model, label: dataset.shortLabel, grid: dataset.grid, proj: projectionFor(dataset.grid), factors: dataset.factors, moving: !!dataset.movingGrid };
        gridContexts.set(model, ctx);
    }
    return ctx;
}

/** The contexts of moving-grid frames by the projection that shapes them, so a frame's grid is built once, not on every draw. */
const frameContexts = new ExpiringMap<string, GridContext>();
/**
 * The grid to draw or sample a frame with. The dataset's context for a fixed grid; for a moving one, the grid the
 * frame's decoded tiles carry (every tile of a frame has the same), or the placeholder before any has arrived.
 */
function frameContext(base: GridContext, tileGrid: ModelGrid | undefined): GridContext {
    if (!base.moving || !tileGrid) return base;
    const key = `${base.model}|${movingGridKey(tileGrid)}`;
    let ctx = frameContexts.get(key);
    if (!ctx) {
        ctx = { ...base, grid: tileGrid, proj: projectionFor(tileGrid) };
        frameContexts.set(key, ctx);
    }
    return ctx;
}

/**
 * MapLibre custom layer drawing one model field decoded in the browser. Tiles hold float16 values on
 * the model's own Lambert grid (R16F, or RG16F for vectors); each tile is drawn as its mercator
 * bounding quad and the fragment shader projects every pixel back onto the grid, so there is no
 * lookup table or warp mesh. The coarsest level of the shown hour is always kept under the finer
 * tiles, so zooming never shows holes, and a new hour replaces the old one only once it is drawable.
 */
export class ModelMapLibreLayer implements CustomLayerInterface {
    id: string;
    type = 'custom' as const;
    /**
     * MapLibre reads this on every frame: a drawn 3D surface shares the depth buffer with the map, a flat field does not.
     * The height view is 3D only while it can draw (a field that stands as heights, drawn at all).
     */
    get renderingMode(): '2d' | '3d' { return this.reliefActive ? '3d' : '2d'; }

    private readonly pipeline: ModelTilePipeline;
    private readonly options: ModelMapLibreLayerOptions;
    private field: ModelFieldDef;
    private colormap: ModelResolvedColormap;
    private drawField: ModelFieldDef;
    private drawColormap: ModelResolvedColormap;
    private colormapDirty = true;
    private opacity: number;
    /** Filled-contour band width in display units; 0 draws a smooth fill. */
    private band = 0;
    /** The 3D height view's height scale; 0 draws the field flat. */
    private relief = 0;
    private target: ModelFrameRef | null = null;
    /** The frame being drawn; it stays on screen until the target is drawable. */
    private shown: string | null = null;
    /** The frame drawn before `shown`, which a fixed view never draws again. */
    private passed: string | null = null;
    private playing = false;
    private preloadFrames: ModelFrameRef[] = [];
    /** Preloaded frames load at the level on screen, instead of the coarser one used while playing. */
    private backgroundPreload = false;

    private map: MapLibreMap | null = null;
    private program: WebGLProgram | null = null;
    private vao: WebGLVertexArrayObject | null = null;
    private uniforms: Record<string, WebGLUniformLocation | null> = {};
    private cmapTexture: WebGLTexture | null = null;
    /** One buffer per mercator quad of a tile: two when the tile crosses the antimeridian. Expired meshes free their buffers. */
    private readonly quads = new ExpiringMap<string, QuadMesh[]>({ onExpire: meshes => { for (const { buffer } of meshes) this.quadGl?.deleteBuffer(buffer); } });
    private quadGl: WebGL2RenderingContext | null = null;
    /** A coarser tile's mesh without the lattice cells finer resident tiles cover, built for one `coverSignature`. */
    private readonly coverMeshes = new Map<string, { signature: string; meshes: QuadMesh[] }>();
    private readonly latticeSteps = new WeakMap<GridContext, number>();
    /** The projection the program was compiled for; it is rebuilt when the map switches between mercator and globe. */
    private variant = '';
    /** The segmented colormap compiled into the program (its thresholds live in the shader), or null for the texture path. */
    private programColormap: Colormap | null = null;
    private coverSignature = '';
    private finerByTile: ReadonlyMap<string, Float32Array> = new Map();
    private reliefProgram: WebGLProgram | null = null;
    /** The height view's program would not compile on this GPU: the field draws flat instead. */
    private reliefFailed = false;
    private reliefVariant = '';
    private reliefVao: WebGLVertexArrayObject | null = null;
    private reliefUniforms: Record<string, WebGLUniformLocation | null> = {};
    /** Each tile's 3D surface by grid and tile; expired surfaces free their buffers. */
    private readonly reliefMeshes = new ExpiringMap<string, ReliefMesh | null>({
        onExpire: mesh => { if (mesh) { this.quadGl?.deleteBuffer(mesh.vertices); this.quadGl?.deleteBuffer(mesh.indices); } },
    });

    private readonly store = new ModelGpuTileStore<WebGLTexture>();
    /** Grid of the dataset being requested (the target frame's), for planning tiles... */
    private ctx: GridContext;
    /** ...and of the one on screen: the previous dataset's frame stays up, on its own grid, until the new one is drawable. A moving grid is refined per frame from its tiles (`frameContext`). */
    private drawCtx: GridContext;
    private level: ModelLevel | null = null;
    private wanted: ModelTileKey[] = [];
    /** The target frame's requests: the tiles in view (with the overview), and the ring around them. */
    private subs: ModelSubscription[] = [];
    /** The shown frame's CPU copies are being fetched for the readout (they are dropped after upload and only fetched when asked for). */
    private readoutFrame: string | null = null;
    private readonly preloadSubs = new Map<string, { sub: ModelSubscription; sig: string }>();
    /** Frames whose requests settled, with tiles not yet on the GPU. Reported once none are left. */
    private readonly awaitingGpu = new Map<string, ModelTileKey[]>();
    /** The target frame and the tile sets that put it on screen: the overview, or the tiles in view. Any one set drawable shows it. */
    private showWhen: { frameId: string; keySets: ModelTileKey[][] } | null = null;
    private status: ModelLayerStatus = { phase: 'idle', message: null, done: 0, total: 0 };
    private missingFrames = new Set<string>();
    private failedFrames = new Set<string>();
    private unsubscribeEvict: (() => void) | null = null;
    private readonly events = new MapLayerEvents({
        onSettled: () => this.refresh(),
        settleMs: () => this.options.settleMs ?? 150,
        onContextRestored: () => this.handleContextRestored(),
    });
    private disposed = false;

    constructor(options: ModelMapLibreLayerOptions) {
        this.options = options;
        this.pipeline = options.pipeline;
        this.field = options.field;
        this.colormap = options.colormap;
        this.drawField = options.field;
        this.drawColormap = options.colormap;
        this.opacity = options.opacity ?? 0.7;
        this.id = options.id ?? 'model-layer';
        this.ctx = gridContext(options.model);
        this.drawCtx = this.ctx;
    }

    private frameOf(ref: ModelFrameRef): string { return modelFrameId(ref); }
    private get targetFrame(): string | null { return this.target ? this.frameOf(this.target) : null; }
    private get fieldPrefix(): string { return `${this.target?.model ?? this.ctx.model}|${this.field.id}|`; }

    // --- MapLibre lifecycle -----------------------------------------------------------------

    onAdd(map: MapLibreMap): void {
        this.map = map;
        this.disposed = false;
        this.events.contextLost = false;
        this.retainFrames();
        if (this.targetFrame) this.pipeline.setPinned(this.targetFrame, true, this);
        this.unsubscribeEvict = this.pipeline.onEvict((tile) => {
            // The pipeline is shared: most evictions are of tiles only another map's layer has drawn.
            const drawn = this.store.has(tile.frame, tile.key);
            this.store.evict(tile);
            this.options.onFrameInvalidated?.(tile.frame);
            this.preloadSubs.get(tile.frame)?.sub.cancel();
            this.preloadSubs.delete(tile.frame);
            if (tile.pinned && !this.disposed && !this.events.contextLost) this.events.handleMove();
            if (drawn) this.map?.triggerRepaint();
        });
        this.events.attach(map);
        this.refresh();
    }

    onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
        this.events.detach(map);
        this.unsubscribeEvict?.();
        this.unsubscribeEvict = null;
        this.cancelRequests();
        if (!this.events.contextLost) {
            for (const texture of this.store.allTextures()) gl.deleteTexture(texture);
            for (const meshes of this.quads.values()) for (const { buffer } of meshes) gl.deleteBuffer(buffer);
            for (const { meshes } of this.coverMeshes.values()) for (const { buffer } of meshes) gl.deleteBuffer(buffer);
            if (this.cmapTexture) gl.deleteTexture(this.cmapTexture);
            if (this.program) gl.deleteProgram(this.program);
            if (this.vao) gl.deleteVertexArray(this.vao);
            for (const mesh of this.reliefMeshes.values()) if (mesh) { gl.deleteBuffer(mesh.vertices); gl.deleteBuffer(mesh.indices); }
            if (this.reliefProgram) gl.deleteProgram(this.reliefProgram);
            if (this.reliefVao) gl.deleteVertexArray(this.reliefVao);
        }
        this.quads.clear();
        this.coverMeshes.clear();
        this.reliefMeshes.clear();
        this.reliefProgram = null;
        this.reliefVao = null;
        this.store.clear();
        // The textures are gone, so the pipeline's copies of them must go too.
        this.pipeline.releaseOwner(this);
        this.cmapTexture = null;
        this.program = null;
        this.vao = null;
        this.map = null;
    }

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
        if (this.disposed || this.events.contextLost) return;
        const segmented = segmentsKey(this.drawColormap.stored) ? this.drawColormap.stored : null;
        if (!this.program || this.variant !== options.shaderData.variantName || this.programColormap !== segmented) {
            this.initializeProgram(gl, options.shaderData, segmented);
        }
        if (!this.program) return;
        for (const texture of this.store.takeDeletes()) gl.deleteTexture(texture);
        if (this.uploadPending(gl)) this.publishStatus();
        if (this.store.pendingUploads > 0) this.map?.triggerRepaint();
        if (this.awaitingGpu.size > 0 || this.showWhen) this.reportDrawable();
        if (this.colormapDirty || !this.cmapTexture) this.uploadColormap(gl);
        if (!this.shown || (this.options.strictFrames && !this.options.retainPreviousFrame && this.shown !== this.targetFrame)) return;

        // Coarse first, so finer tiles paint over it.
        const records = this.store.recordsOf(this.shown).sort((a, b) => b.tile.key.level - a.tile.key.level);
        if (records.length === 0) return;
        // A coarse tile leaves out what finer resident tiles cover: translucent, the overlap would blend twice and show as a patch.
        const finerRects = this.finerRects(records.map((r) => r.tile.key));
        if (this.reliefActive) {
            this.renderRelief(gl, options, records, finerRects);
            return;
        }

        this.vao ??= gl.createVertexArray();
        gl.bindVertexArray(this.vao);
        gl.useProgram(this.program);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enableVertexAttribArray(0);
        const u = this.uniforms;
        // A moving grid is drawn with the grid its own tiles carry: the corner changes from hour to hour.
        const drawCtx = frameContext(this.drawCtx, records[0].tile.grid);
        const { grid, proj, factors } = drawCtx;
        const p = options.defaultProjectionData;
        gl.uniformMatrix4fv(u.u_projection_matrix, false, p.mainMatrix as unknown as Float32List);
        gl.uniformMatrix4fv(u.u_projection_fallback_matrix, false, p.fallbackMatrix as unknown as Float32List);
        gl.uniform4f(u.u_projection_tile_mercator_coords, ...p.tileMercatorCoords);
        gl.uniform4f(u.u_projection_clipping_plane, ...p.clippingPlane);
        gl.uniform1f(u.u_projection_transition, p.projectionTransition);
        gl.uniform1i(u.u_projection_clip_antimeridian, p.clipAntimeridian ? 1 : 0);
        gl.uniform1i(u.u_tex, 0);
        gl.uniform1i(u.u_cmap, 1);
        gl.uniform2f(u.u_range, this.drawColormap.stored.range[0], this.drawColormap.stored.range[1]);
        gl.uniform1f(u.u_opacity, this.opacity);
        gl.uniform1f(u.u_globe, p.projectionTransition);
        gl.uniform1f(u.u_vector, isVectorField(this.drawField, this.drawCtx.model) ? 1 : 0);
        gl.uniform1f(u.u_cut, Math.max(this.drawColormap.floor ?? fieldFloor(this.drawField), -1e30));
        const [rangeLow, rangeHigh] = this.drawColormap.stored.range;
        gl.uniform1f(u.u_feather, Math.max((rangeHigh - rangeLow) * MASK_FEATHER, 1e-6));
        gl.uniform1f(u.u_band, this.band);
        gl.uniform1f(u.u_bandOffset, this.drawField.display?.offset ?? 0);
        gl.uniform2f(u.u_gridSize, grid.nx, grid.ny);
        const projection = proj.uniforms();
        gl.uniform1f(u.u_projKind, projection.kind);
        gl.uniform4f(u.u_projA, ...projection.a);
        gl.uniform4f(u.u_projB, ...projection.b);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.cmapTexture);
        gl.activeTexture(gl.TEXTURE0);

        // A flat map shows the world more than once when the view crosses the antimeridian: draw each copy in view.
        const shifts = p.projectionTransition > 0 ? [0] : this.worldCopiesInView();
        for (const { tile, texture } of records) {
            const skip = finerRects.get(tileId(tile.key));
            const quads = skip ? this.coverQuadsFor(gl, tile.key, drawCtx, skip) : this.quadsFor(gl, tile.key, drawCtx);
            if (!quads.length) continue;
            const layout = levelLayout(tile.key.level, grid.nx, grid.ny, factors);
            const { c0, r0, c1, r1 } = tileTexels(layout, tile.key.tx, tile.key.ty);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.uniform4f(u.u_level, layout.factor, 1, c1 - c0, r1 - r0);
            gl.uniform4f(u.u_tile, c0, r0, tile.width, tile.height);
            gl.uniform1i(u.u_skipCount, skip ? skip.length / 4 : 0);
            if (skip) gl.uniform4fv(u.u_skip, skip);
            for (const { buffer, vertices } of quads) {
                gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
                for (const shift of shifts) {
                    gl.uniform1f(u.u_worldShift, shift);
                    gl.drawArrays(gl.TRIANGLES, 0, vertices);
                }
            }
        }

        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    // --- public controls --------------------------------------------------------------------

    /** Stage a new field; the viewer keeps the displayed field until its replacement is drawable. */
    setField(field: ModelFieldDef, colormap: ModelResolvedColormap): this {
        if (field.id === this.field.id) return this.setColormap(colormap);
        this.cancelRequests();
        const keep = this.options.retainPreviousFrame ? this.shown : null;
        this.store.evictFrames(this.fieldPrefix, keep);
        if (keep) {
            if (this.targetFrame && this.targetFrame !== keep) this.pipeline.setPinned(this.targetFrame, false, this);
        } else {
            this.pipeline.releaseOwner(this);
            this.shown = null;
            this.options.onFrameShown?.(null);
        }
        this.field = field;
        this.colormap = colormap;
        if (!keep) {
            this.drawField = field;
            this.drawColormap = colormap;
            this.colormapDirty = true;
        }
        this.target = null;
        this.missingFrames.clear();
        this.failedFrames.clear();
        this.retainFrames();
        this.map?.triggerRepaint();
        return this;
    }

    /** Stage the next hour. A retaining viewer also keeps the old image while a new run is being discovered. */
    setFrame(frame: ModelFrameRef | null): this {
        const next = frame ? this.frameOf(frame) : null;
        if (next === this.targetFrame) return this;
        const old = this.targetFrame;
        if (old && old !== this.shown) this.pipeline.setPinned(old, false, this);
        this.target = frame;
        this.setStatus({ phase: next ? 'loading' : 'idle', message: null, done: 0, total: 0 });
        if (frame) this.ctx = gridContext(frame.model);
        if (next) this.pipeline.setPinned(next, true, this);
        if (!next && !this.options.retainPreviousFrame) {
            if (this.shown) this.pipeline.setPinned(this.shown, false, this);
            this.shown = null;
            this.options.onFrameShown?.(null);
        }
        this.retainFrames();
        // Here rather than when the next frame is shown: the step redraws the map anyway.
        if (this.passed && this.options.fixedView) this.pipeline.dropFrames(this.passed);
        this.refresh();
        return this;
    }

    setColormap(colormap: ModelResolvedColormap): this {
        this.colormap = colormap;
        if (this.drawField.id === this.field.id && this.drawColormap !== colormap
            && (!this.shown || this.drawColormap.product === colormap.product)) {
            this.drawColormap = colormap;
            this.colormapDirty = true;
            this.map?.triggerRepaint();
        }
        return this;
    }

    /** Draw the field as filled contours this many display units wide, or as a smooth fill (null). */
    setBands(interval: number | null): this {
        const band = interval && interval > 0 ? interval : 0;
        if (band !== this.band) { this.band = band; this.map?.triggerRepaint(); }
        return this;
    }

    /** Draw the field as a 3D surface with this height scale, or flat (null or 0). */
    setRelief(scale: number | null): this {
        const relief = scale && scale > 0 ? scale : 0;
        if (relief !== this.relief) { this.relief = relief; this.map?.triggerRepaint(); }
        if (!relief) this.trimReliefMeshes(0);
        return this;
    }

    /** Whether the field is drawn as a 3D surface now: the height view is on, the field stands as heights, and it is drawn at all. */
    get reliefActive(): boolean {
        return this.relief > 0 && this.opacity > 0 && !this.reliefFailed && supportsRelief(this.drawField, this.drawColormap.stored);
    }

    setOpacity(opacity: number): this {
        if (opacity !== this.opacity) { this.opacity = opacity; this.map?.triggerRepaint(); }
        return this;
    }

    /** While playing, hours load one level coarser and only in-view tiles are requested. */
    setPlaying(playing: boolean): this {
        if (playing !== this.playing) { this.playing = playing; this.refresh(); }
        return this;
    }

    /**
     * Load these hours (other than the current one) at the level playback draws, and report each
     * through `onFrameDrawable` once it is. An empty list stops preloading.
     */
    setPreload(frames: ModelFrameRef[], background = false): this {
        const wasAnimating = this.animating;
        this.preloadFrames = frames;
        if (!this.target && frames[0]) this.ctx = gridContext(frames[0].model);
        this.retainFrames();
        this.backgroundPreload = background;
        // Starting or stopping a preload changes the level frames are drawn at.
        if (wasAnimating !== this.animating) this.refresh(); else this.requestPreload();
        return this;
    }

    /** Values (one per channel, stored units) under a lng/lat in the shown hour, from resident CPU copies. */
    sample(lng: number, lat: number): number[] | null {
        return this.sampler()?.(lng, lat) ?? null;
    }

    /** `sample` for many points of the shown hour (wind barbs): the resident tiles are gathered once, not per point. */
    sampler(): ((lng: number, lat: number) => number[] | null) | null {
        if (!this.shown || (this.options.strictFrames && this.shown !== this.targetFrame)) return null;
        const tiles = this.pipeline.tilesOf(this.shown);
        this.requestReadoutData(tiles);
        const { proj, factors } = frameContext(this.drawCtx, tiles[0]?.grid);
        return modelTileSampler(proj, tiles, readsNearest(this.drawField), factors);
    }

    /**
     * A frame stepped onto from the preload shows from the GPU and holds no CPU copies, which the readout reads.
     * They are decoded once, when the readout first asks and the frame has none.
     */
    private requestReadoutData(tiles: readonly ModelPipelineTile[]): void {
        const frame = this.shown;
        if (!frame || frame !== this.targetFrame || this.readoutFrame === frame || this.playing || this.animating || !this.target) return;
        if (tiles.length === 0 || tiles.some((tile) => tile.data)) return;
        this.readoutFrame = frame;
        const sub = this.pipeline.request({
            frame: this.target, tiles: tiles.map((tile) => tile.key), priority: MODEL_PRIORITY.visible, needData: true,
        }, { onTile: this.handleTile, onError: (keys, message, missing) => this.handleError(frame, keys, message, missing) });
        this.subs.push(sub);
        // Consumers that sampled an empty frame (wind barbs) draw again once the data is here.
        void sub.settled.then(() => { if (!this.disposed && this.readoutFrame === frame) this.options.onReadoutData?.(frame); });
    }

    /** The shown frame has tiles but no CPU copies yet, so a sample reads nothing until its readout decode lands. */
    get readoutPending(): boolean {
        if (!this.shown) return false;
        const tiles = this.pipeline.tilesOf(this.shown);
        return tiles.length > 0 && !tiles.some((tile) => tile.data);
    }

    /** The frame on screen. */
    get shownFrame(): string | null { return this.shown; }
    get displayColormap(): ModelResolvedColormap['display'] { return this.drawColormap.display; }
    get hasPendingFrame(): boolean { return this.shown !== this.targetFrame; }

    refresh(): void {
        const map = this.map;
        if (!map || this.disposed) return;
        const frame = this.target;
        const previous = this.subs;
        if (!frame) {
            this.subs = [];
            for (const sub of previous) sub.cancel();
            this.wanted = [];
            this.setStatus({ phase: 'idle', message: null, done: 0, total: 0 });
            this.requestPreload();
            map.triggerRepaint();
            return;
        }
        const bounds = this.viewBounds(map);
        const centreLat = (bounds.south + bounds.north) / 2;
        const { proj, factors } = this.ctx;
        this.level = chooseModelLevel(map.getZoom(), centreLat, proj.cellMetres(centreLat), factors, this.level);
        const level = this.drawLevel();
        // Playback asks only for tiles in view, the same set preloading loaded; the ring is for panning.
        const { moving } = this.ctx;
        const inView = planModelTiles(moving, proj, bounds, level, factors, 0);
        const visible = this.animating || this.options.fixedView ? inView : planModelTiles(moving, proj, bounds, level, factors, 1);
        const inViewIds = new Set(inView.map(tileId));
        const ring = visible.filter(key => !inViewIds.has(tileId(key)));
        // The coarse level always backs the finer one, so zooming and panning never show holes.
        const coarse = level === MODEL_COARSEST_LEVEL || this.options.fixedView ? [] : planModelTiles(moving, proj, bounds, MODEL_COARSEST_LEVEL, factors, 0);
        this.wanted = visible;
        const frameId = this.frameOf(frame);
        const handlers = { onTile: this.handleTile, onError: (keys: ModelTileKey[], message: string, missing: boolean) => this.handleError(frameId, keys, message, missing) };
        const absent = (keys: ModelTileKey[]) => keys.filter(key => !this.store.has(frameId, key));
        // Tiles already on the GPU are not decoded again; the CPU copies the readout needs are fetched when it asks (`sample`).
        this.readoutFrame = null;
        this.subs = [];
        if (inView.length || coarse.length) this.subs.push(this.pipeline.request({ frame, tiles: absent([...coarse, ...inView]), priority: MODEL_PRIORITY.visible, needData: true }, handlers));
        // The ring is for panning: it waits behind everything in view.
        if (ring.length) this.subs.push(this.pipeline.request({ frame, tiles: absent(ring), priority: MODEL_PRIORITY.ring, needData: true }, handlers));
        // New requests first, then cancel the old ones, so shared tiles never lose their consumer.
        for (const sub of previous) sub.cancel();
        this.options.onFrameInvalidated?.(frameId);
        const keySets = [coarse, inView].filter(keys => keys.length);
        this.showWhen = { frameId, keySets: keySets.length ? keySets : [[]] };
        this.watch(frameId, [...coarse, ...visible], ...this.subs);
        this.requestPreload();
        this.publishStatus();
        map.triggerRepaint();
    }

    dispose(): void {
        this.disposed = true;
        this.cancelRequests();
        this.unsubscribeEvict?.();
        this.pipeline.releaseOwner(this);
        this.store.clear();
        this.map = null;
    }

    // --- internals --------------------------------------------------------------------------

    /** Playing, or loading every frame before playback: frames load and draw one level coarser. */
    private get animating(): boolean {
        return this.playing || (this.preloadFrames.length > 0 && !this.backgroundPreload);
    }

    private drawLevel(): ModelLevel {
        const level = this.level ?? MODEL_COARSEST_LEVEL;
        return (this.animating ? Math.min(MODEL_COARSEST_LEVEL, level + 1) : level) as ModelLevel;
    }

    /** Offsets, in worlds, of the copies of the world the view reaches; the unwrapped view longitudes say which. */
    private worldCopiesInView(): number[] {
        const b = this.map?.getBounds();
        if (!b) return [0];
        const west = b.getWest(), east = b.getEast();
        const copies = [-1, 0, 1].filter((k) => east > -180 + 360 * k && west < 180 + 360 * k);
        return copies.length ? copies : [0];
    }

    private viewBounds(map: MapLibreMap): ViewBounds {
        const b = map.getBounds();
        return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    }

    private setStatus(status: ModelLayerStatus): void {
        const s = this.status;
        if (s.phase === status.phase && s.message === status.message && s.done === status.done && s.total === status.total) return;
        this.status = status;
        this.options.onStatus?.(status);
    }

    private publishStatus(): void {
        const frame = this.targetFrame;
        if (!frame) return;
        if (this.missingFrames.has(frame)) {
            this.setStatus({ phase: 'missing', message: `${this.field.label} is not published for this hour yet`, done: 0, total: 0 });
            return;
        }
        const total = this.wanted.length;
        const done = this.wanted.filter((key) => this.store.has(frame, key)).length;
        if (this.status.phase === 'error' && done < total) return;
        this.setStatus({ phase: done >= total ? 'ready' : 'loading', message: done >= total ? null : `Loading ${this.ctx.label} ${this.field.label}`, done, total });
    }

    private readonly handleTile = (tile: ModelPipelineTile): void => {
        // A tile's grid was checked against the dataset's declared one where it was decoded, so it is not re-planned here (a moving grid's shape was checked; its corner is drawn as the tile carries it).
        if (this.disposed || !tile.frame.startsWith(this.fieldPrefix)) return;
        this.store.enqueue({ ...tile });
        this.map?.triggerRepaint();
    };

    private handleError(frameId: string, _keys: ModelTileKey[], message: string, missing: boolean): void {
        if (this.disposed) return;
        this.failedFrames.add(frameId);
        this.options.onFrameFailed?.(frameId);
        if (missing) this.missingFrames.add(frameId);
        if (frameId === this.targetFrame) {
            if (!missing) this.setStatus({ phase: 'error', message, done: 0, total: this.wanted.length });
            this.publishStatus();
        }
    }

    private requestPreload(): void {
        const map = this.map;
        if (!map) return;
        if (this.level === null) {
            const bounds = this.viewBounds(map);
            const lat = (bounds.south + bounds.north) / 2;
            this.level = chooseModelLevel(map.getZoom(), lat, this.ctx.proj.cellMetres(lat), this.ctx.factors, null);
        }
        const level = this.drawLevel();
        const tiles = planModelTiles(this.ctx.moving, this.ctx.proj, this.viewBounds(map), level, this.ctx.factors, 0);
        // The overview too for the next frames, so stepping onto a loaded one finds both sets it can show from.
        const coarse = level === MODEL_COARSEST_LEVEL || this.options.fixedView ? [] : planModelTiles(this.ctx.moving, this.ctx.proj, this.viewBounds(map), MODEL_COARSEST_LEVEL, this.ctx.factors, 0);
        const tileSig = (list: readonly ModelTileKey[]) => list.map((t) => `${t.level},${t.tx},${t.ty}`).join(';');
        const sigWith = `${level}|${tileSig([...coarse, ...tiles])}`;
        const sigWithout = `${level}|${tileSig(tiles)}`;
        const want = new Map(this.preloadFrames.map((f) => [this.frameOf(f), f]));
        const current = this.targetFrame;
        for (const [frameId, entry] of [...this.preloadSubs]) {
            if (!want.has(frameId) || frameId === current) { entry.sub.cancel(); this.preloadSubs.delete(frameId); }
        }
        let index = -1;
        for (const [frameId, frame] of want) {
            index++;
            if (frameId === current) continue;
            const withOverview = index < MODEL_PRELOAD_OVERVIEW_FRAMES;
            const sig = withOverview ? sigWith : sigWithout;
            if (this.preloadSubs.get(frameId)?.sig === sig) continue;
            this.preloadSubs.get(frameId)?.sub.cancel();
            const sub = this.pipeline.request({ frame, tiles: (withOverview ? [...coarse, ...tiles] : tiles).filter(key => !this.store.has(frameId, key)), needData: true, priority: lookAheadPriority(index, false) }, {
                onTile: this.handleTile,
                onError: (keys, message, missing) => this.handleError(frameId, keys, message, missing),
            });
            this.preloadSubs.set(frameId, { sub, sig });
            this.options.onFrameInvalidated?.(frameId);
            this.watch(frameId, tiles, sub);
        }
    }

    /** Once a request settles, wait for its tiles to reach the GPU, then report the frame. */
    private watch(frameId: string, keys: ModelTileKey[], ...subs: ModelSubscription[]): void {
        const settled = Promise.all(subs.map(sub => sub.settled));
        void settled.then(() => {
            if (this.disposed) return;
            if (frameId !== this.targetFrame && !this.preloadFrames.some((f) => this.frameOf(f) === frameId)) return;
            this.awaitingGpu.set(frameId, keys);
            this.reportDrawable();
            this.map?.triggerRepaint();
        });
    }

    private reportDrawable(): void {
        const early = this.showWhen;
        if (early) {
            if (early.frameId !== this.targetFrame || this.failedFrames.has(early.frameId)) this.showWhen = null;
            else if (early.keySets.some((keys) => keys.every((key) => this.store.has(early.frameId, key)))) { this.showWhen = null; this.showTarget(); }
        }
        for (const [frameId, keys] of [...this.awaitingGpu]) {
            if (this.failedFrames.has(frameId)) { this.awaitingGpu.delete(frameId); continue; }
            const left = keys.filter((key) => !this.store.has(frameId, key));
            if (left.length > 0) continue;
            this.awaitingGpu.delete(frameId);
            if (frameId === this.targetFrame) this.showTarget();
            this.options.onFrameDrawable?.(frameId);
        }
    }

    private showTarget(): void {
        const frame = this.targetFrame;
        if (!frame || this.shown === frame) return;
        if (this.shown) this.pipeline.setPinned(this.shown, false, this);
        this.passed = this.shown;
        this.shown = frame;
        this.drawField = this.field;
        this.drawColormap = this.colormap;
        this.colormapDirty = true;
        this.retainFrames();
        this.drawCtx = this.ctx;
        this.options.onFrameShown?.(frame);
        this.publishStatus();
        this.map?.triggerRepaint();
    }

    private retainFrames(): void {
        this.pipeline.setRetained(this, [this.targetFrame, this.shown, ...this.preloadFrames.map(f => this.frameOf(f))].filter((f): f is string => f !== null));
    }

    private cancelRequests(): void {
        for (const sub of this.subs) sub.cancel();
        this.subs = [];
        for (const { sub } of this.preloadSubs.values()) sub.cancel();
        this.preloadSubs.clear();
        this.awaitingGpu.clear();
        this.showWhen = null;
        this.events.cancelSettle();
    }

    /**
     * For each tile on screen (by `tileId`), the resident finer tiles over its own cells, flat for the shader
     * (`finerRectsByTile`). Worked out again only when the set of tiles or the grid changes.
     */
    private finerRects(keys: readonly ModelTileKey[]): ReadonlyMap<string, Float32Array> {
        const { model, grid, factors } = this.drawCtx;
        const signature = `${model}#${keys.map(tileId).join('|')}`;
        if (signature === this.coverSignature) return this.finerByTile;
        this.coverSignature = signature;
        this.finerByTile = finerRectsByTile(keys, grid, factors, MODEL_MAX_SKIP_RECTS);
        return this.finerByTile;
    }

    private quadsFor(gl: WebGL2RenderingContext, key: ModelTileKey, ctx: GridContext): QuadMesh[] {
        this.quadGl = gl;
        const { model, grid, proj, factors } = ctx;
        // A moving grid's quads lie where that frame's corner puts them, so the corner is part of the key.
        const id = `${model}${ctx.moving ? `@${movingGridKey(grid)}` : ''}/${key.level}/${key.tx}/${key.ty}`;
        const cached = this.quads.get(id);
        if (cached) return cached;
        const fitted = gridMeshData(ctx, key, this.latticeStep(ctx));
        if (fitted) {
            const meshes = this.meshesOf(gl, fitted);
            this.quads.set(id, meshes);
            return meshes;
        }
        const f = factors[key.level];
        const layout = levelLayout(key.level, grid.nx, grid.ny, factors);
        const { c0, r0, c1, r1 } = tileTexels(layout, key.tx, key.ty);
        // Cells covered by the tile's texels, clamped to the grid.
        const i0 = Math.max(-0.5, c0 * f - 0.5), i1 = Math.min(grid.nx - 0.5, c1 * f - 0.5);
        const j0 = Math.max(-0.5, r0 * f - 0.5), j1 = Math.min(grid.ny - 0.5, r1 * f - 0.5);
        const meshes: QuadMesh[] = [];
        for (const [w, s, e, n] of proj.rectBounds(i0, j0, i1, j1)) {
            const west = w - QUAD_PAD_DEG, east = e + QUAD_PAD_DEG, north = n + QUAD_PAD_DEG, south = s - QUAD_PAD_DEG;
            // Vertices sit on one lng/lat lattice shared by every tile, so where two tiles overlap their triangles coincide and a pixel gets the same position from either; the pixel at a shared edge is then owned by exactly one.
            // The two boxes of an antimeridian split must not extend into each
            // other's world copy: on the globe those copies occupy the same pixels.
            const c0 = Math.max(-180 / MESH_CELL_DEG, Math.floor(west / MESH_CELL_DEG));
            const c1 = Math.min(180 / MESH_CELL_DEG, Math.ceil(east / MESH_CELL_DEG));
            const r0 = Math.floor(south / MESH_CELL_DEG), r1 = Math.ceil(north / MESH_CELL_DEG);
            const cols = Math.max(1, c1 - c0), rows = Math.max(1, r1 - r0);
            // Grid points in lng/lat, as mercator; two triangles per cell.
            const xs = Array.from({ length: cols + 1 }, (_, c) => mercatorX((c0 + c) * MESH_CELL_DEG));
            const lats = Array.from({ length: rows + 1 }, (_, r) => Math.max(-90, Math.min(90, (r1 - r) * MESH_CELL_DEG)));
            const ys = lats.map(mercY);
            const data = new Float32Array(cols * rows * 18);
            let at = 0;
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const ax = xs[c], bx = xs[c + 1], ay = ys[r], by = ys[r + 1];
                    const an = lats[r], bn = lats[r + 1];
                    data.set([ax, ay, an, bx, ay, an, ax, by, bn, bx, ay, an, bx, by, bn, ax, by, bn], at);
                    at += 18;
                }
            }
            const buffer = gl.createBuffer();
            if (!buffer) continue;
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            meshes.push({ buffer, vertices: cols * rows * 6 });
        }
        this.quads.set(id, meshes);
        return meshes;
    }

    private latticeStep(ctx: GridContext): number {
        let step = this.latticeSteps.get(ctx);
        if (step === undefined) this.latticeSteps.set(ctx, step = latticeStep(ctx.grid, ctx.proj, ctx.factors));
        return step;
    }

    /** One buffer of triangles, or none when every cell was left out. */
    private meshesOf(gl: WebGL2RenderingContext, data: Float32Array): QuadMesh[] {
        if (data.length === 0) return [];
        const buffer = gl.createBuffer();
        if (!buffer) return [];
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        return [{ buffer, vertices: data.length / 3 }];
    }

    /**
     * A tile with finer resident tiles over it: its grid mesh without the lattice cells they cover, so those pixels
     * never run the fragment shader for it. Rebuilt when the set of resident tiles changes (`coverSignature`). A tile
     * that cannot be laid on the grid draws its whole box, and the shader's skip test leaves those pixels out.
     */
    private coverQuadsFor(gl: WebGL2RenderingContext, key: ModelTileKey, ctx: GridContext, skip: Float32Array): QuadMesh[] {
        const id = `${ctx.model}${ctx.moving ? `@${movingGridKey(ctx.grid)}` : ''}/${key.level}/${key.tx}/${key.ty}`;
        const entry = this.coverMeshes.get(id);
        if (entry?.signature === this.coverSignature) return entry.meshes;
        if (entry) for (const { buffer } of entry.meshes) gl.deleteBuffer(buffer);
        const fitted = gridMeshData(ctx, key, this.latticeStep(ctx), skip);
        if (!fitted) { this.coverMeshes.delete(id); return this.quadsFor(gl, key, ctx); }
        const meshes = this.meshesOf(gl, fitted);
        this.coverMeshes.set(id, { signature: this.coverSignature, meshes });
        return meshes;
    }

    /** Every texture and buffer died with the context: forget them and decode again (bytes are cached). */
    private readonly handleContextRestored = (): void => {
        this.cancelRequests();
        this.store.resetAfterContextLoss();
        this.pipeline.releaseOwner(this);
        this.quads.clear();
        this.coverMeshes.clear();
        this.reliefMeshes.clear();
        this.program = null;
        this.vao = null;
        this.reliefProgram = null;
        this.reliefVao = null;
        this.cmapTexture = null;
        this.colormapDirty = true;
        this.shown = null;
        this.events.contextLost = false;
        this.retainFrames();
        if (this.targetFrame) this.pipeline.setPinned(this.targetFrame, true, this);
        this.refresh();
    };

    /**
     * The 3D height view: every resident tile of the shown frame as a surface, coarse first with the cells finer tiles
     * cover left out (as in the flat view). Drawn twice: once into the depth buffer only, then in colour where the
     * surface is nearest, so a translucent surface shows its front face once and never its hidden slopes.
     */
    private renderRelief(
        gl: WebGL2RenderingContext, options: CustomRenderMethodInput,
        records: ReturnType<ModelGpuTileStore<WebGLTexture>['recordsOf']>, finerRects: ReadonlyMap<string, Float32Array>,
    ): void {
        const map = this.map;
        if (!map) return;
        if (!this.reliefProgram || this.reliefVariant !== options.shaderData.variantName) this.initializeReliefProgram(gl, options.shaderData);
        if (!this.reliefProgram) return;
        this.quadGl = gl;
        const drawCtx = frameContext(this.drawCtx, records[0].tile.grid);
        const { grid, factors } = drawCtx;
        const u = this.reliefUniforms;
        const p = options.defaultProjectionData;
        this.reliefVao ??= gl.createVertexArray();
        gl.bindVertexArray(this.reliefVao);
        gl.useProgram(this.reliefProgram);
        gl.enableVertexAttribArray(0);
        gl.enableVertexAttribArray(1);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniformMatrix4fv(u.u_projection_matrix, false, p.mainMatrix as unknown as Float32List);
        gl.uniformMatrix4fv(u.u_projection_fallback_matrix, false, p.fallbackMatrix as unknown as Float32List);
        gl.uniform4f(u.u_projection_tile_mercator_coords, ...p.tileMercatorCoords);
        gl.uniform4f(u.u_projection_clipping_plane, ...p.clippingPlane);
        gl.uniform1f(u.u_projection_transition, p.projectionTransition);
        gl.uniform1i(u.u_projection_clip_antimeridian, p.clipAntimeridian ? 1 : 0);
        gl.uniform1i(u.u_tex, 0);
        gl.uniform1i(u.u_cmap, 1);
        const [rangeLow, rangeHigh] = this.drawColormap.stored.range;
        gl.uniform2f(u.u_range, rangeLow, rangeHigh);
        gl.uniform1f(u.u_opacity, this.opacity);
        gl.uniform1f(u.u_vector, isVectorField(this.drawField, this.drawCtx.model) ? 1 : 0);
        gl.uniform1f(u.u_cut, Math.max(this.drawColormap.floor ?? fieldFloor(this.drawField), -1e30));
        gl.uniform1f(u.u_feather, Math.max((rangeHigh - rangeLow) * MASK_FEATHER, 1e-6));
        gl.uniform1f(u.u_band, this.band);
        gl.uniform1f(u.u_bandOffset, this.drawField.display?.offset ?? 0);
        gl.uniform2f(u.u_gridSize, grid.nx, grid.ny);
        gl.uniform1f(u.u_height, reliefHeight(map.getZoom(), map.getContainer().clientHeight, this.relief));
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.cmapTexture);
        gl.activeTexture(gl.TEXTURE0);

        const shifts = p.projectionTransition > 0 ? [0] : this.worldCopiesInView();
        const draws = records.flatMap(({ tile, texture }) => {
            const mesh = this.reliefMeshFor(gl, tile.key, drawCtx);
            return mesh ? [{ tile, texture, mesh, skip: finerRects.get(tileId(tile.key)) }] : [];
        });
        this.trimReliefMeshes(Math.max(RELIEF_MESHES_KEPT, records.length));
        // The basemap's own polygons (water, land cover) left depth in the buffer that the flat surface at ground level
        // would lose to wherever they sit "nearer", cutting shard-shaped holes in the field. The relief is drawn over the
        // basemap, so it starts from an empty depth buffer and only its own surface orders its pixels.
        gl.depthMask(true);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        for (const colour of [false, true]) {
            gl.colorMask(colour, colour, colour, colour);            for (const { tile, texture, mesh, skip } of draws) {
                const layout = levelLayout(tile.key.level, grid.nx, grid.ny, factors);
                const { c0, r0, c1, r1 } = tileTexels(layout, tile.key.tx, tile.key.ty);
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.uniform4f(u.u_level, layout.factor, 1, c1 - c0, r1 - r0);
                gl.uniform4f(u.u_tile, c0, r0, tile.width, tile.height);
                gl.uniform1i(u.u_skipCount, skip ? skip.length / 4 : 0);
                if (skip) gl.uniform4fv(u.u_skip, skip);
                gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vertices);
                gl.vertexAttribPointer(0, 3, gl.FLOAT, false, RELIEF_VERTEX_FLOATS * 4, 0);
                gl.vertexAttribPointer(1, 2, gl.FLOAT, false, RELIEF_VERTEX_FLOATS * 4, 12);
                gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
                for (const shift of shifts) {
                    gl.uniform1f(u.u_worldShift, shift);
                    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
                }
            }
        }
        gl.colorMask(true, true, true, true);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    private reliefMeshFor(gl: WebGL2RenderingContext, key: ModelTileKey, ctx: GridContext): ReliefMesh | null {
        const id = `${ctx.model}${ctx.moving ? `@${movingGridKey(ctx.grid)}` : ''}/${key.level}/${key.tx}/${key.ty}`;
        const cached = this.reliefMeshes.get(id);
        if (cached !== undefined) { this.reliefMeshes.touch(id); return cached; }
        const data = reliefMeshData(ctx.grid, ctx.proj, ctx.factors, key);
        const vertices = data ? gl.createBuffer() : null;
        const indices = data ? gl.createBuffer() : null;
        let mesh: ReliefMesh | null = null;
        if (data && vertices && indices) {
            gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
            gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);
            // The element buffer belongs to whichever vertex array is bound: none here, so the upload leaves the draw's alone.
            gl.bindVertexArray(null);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
            gl.bindVertexArray(this.reliefVao);
            mesh = { vertices, indices, count: data.indices.length };
        } else {
            if (vertices) gl.deleteBuffer(vertices);
            if (indices) gl.deleteBuffer(indices);
        }
        this.reliefMeshes.set(id, mesh);
        return mesh;
    }

    /** Free the surfaces drawn longest ago until `keep` are left. */
    private trimReliefMeshes(keep: number): void {
        for (const [id, mesh] of this.reliefMeshes) {
            if (this.reliefMeshes.size <= keep) return;
            if (mesh) { this.quadGl?.deleteBuffer(mesh.vertices); this.quadGl?.deleteBuffer(mesh.indices); }
            this.reliefMeshes.delete(id);
        }
    }

    private initializeReliefProgram(gl: WebGL2RenderingContext, shader: ModelProjectionShader & { variantName: string }): void {
        if (this.reliefProgram) gl.deleteProgram(this.reliefProgram);
        this.reliefProgram = null;
        try {
            this.reliefProgram = linkGlProgram(gl, 'Model relief', modelReliefVertexShader(shader), modelReliefFragmentShader, ['a_merc', 'a_ij']);
        } catch (error) {
            console.error(error);
            this.reliefFailed = true;
            this.map?.triggerRepaint();
            return;
        } finally {
            this.reliefVariant = shader.variantName;
        }
        this.reliefUniforms = {};
        for (const name of [...MODEL_RELIEF_UNIFORMS, ...MODEL_PROJECTION_UNIFORMS]) this.reliefUniforms[name] = gl.getUniformLocation(this.reliefProgram, name);
    }

    private initializeProgram(gl: WebGL2RenderingContext, shader: ModelProjectionShader & { variantName: string }, segmented: Colormap | null): void {
        if (this.program) gl.deleteProgram(this.program);
        const program = linkGlProgram(gl, 'Model layer', modelVertexShader(shader), modelFragmentShader(segmented), ['a_merc']);
        this.program = program;
        this.variant = shader.variantName;
        this.programColormap = segmented;
        this.uniforms = {};
        for (const name of [...MODEL_UNIFORMS, ...MODEL_PROJECTION_UNIFORMS]) this.uniforms[name] = gl.getUniformLocation(program, name);
    }

    private uploadColormap(gl: WebGL2RenderingContext): void {
        this.cmapTexture ??= gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.cmapTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        // Step colormaps (categories, banded scales) must not blend between neighbouring colours.
        const filter = this.drawColormap.stored.interpolate ? gl.LINEAR : gl.NEAREST;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, MODEL_COLORMAP_TEXTURE_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.drawColormap.texture);
        gl.bindTexture(gl.TEXTURE_2D, null);
        this.colormapDirty = false;
    }

    /** Create textures for tiles that arrived, a few per frame. Returns true if any were uploaded. */
    private uploadPending(gl: WebGL2RenderingContext): boolean {
        // The frame under the cursor first, then look-ahead frames, so a preload never delays what is about to show.
        // A fixed view has no motion to keep smooth: everything goes up at once, instead of over several full redraws.
        const tiles = this.store.drainUploads(this.options.fixedView ? Infinity : MODEL_UPLOADS_PER_FRAME, (tile) => tile.frame === this.targetFrame);
        if (tiles.length === 0) return false;
        const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        let uploaded = false;
        for (const tile of tiles) {
            if (!tile.data) continue;
            const texture = gl.createTexture();
            if (!texture) continue;
            const nearest = this.field.kind === 'categorical';
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
            const two = tile.channels === 2;
            gl.texImage2D(gl.TEXTURE_2D, 0, two ? gl.RG16F : gl.R16F, tile.width, tile.height, 0, two ? gl.RG : gl.RED, gl.HALF_FLOAT, new Uint16Array(tile.data));
            this.store.uploaded(tile, texture);
            this.pipeline.markUploaded(tile);
            uploaded = true;
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        return uploaded;
    }
}
