'use client';

import { ExpiringMap, ExpiringSet } from '../../../utils/helpers/expiringMap.ts';
import type { GoesTileCache } from '../../../utils/goes/tileCache.ts';

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { channelOf, getGoesSector, bandLevelOffset, COMPOSITE_TOP_LEVEL, compositeBands, subsolarPoint, pyramidFromWire } from '@edgewarn/web-utils/goes';
import type { GoesBand, GoesSectorId, GoesComposite, LonLat, PyramidGrid } from '@edgewarn/web-utils/goes';
import { GOES_TILE_SIZE, type GoesSatellite } from '@/config/goes';
import type { GoesTileKey } from '@/utils/goes/protocol';
import { gridFootprint, levelForView, planDraws, viewportTiles } from '@edgewarn/web-utils/goes/feed';
import type { GoesDraw, LonLatBounds } from '@edgewarn/web-utils/goes/feed';
import { goesLoadStore } from '../layers/goes/goesLoadStore';
import type { GoesFootprint } from '../layers/goes/goesSectorStore';
import { goesViewKey } from '../layers/goes/goesView';
import { nominalGoesGrid } from '../layers/goes/goesNominalGrid';
import { worldShifts } from '../layers/goes/goesWorldCopies';
import { timestampToDate } from '@edgewarn/web-utils/goes/feed';
import { GOES_PRIORITY } from '../layers/goes/GoesTilePipeline';
import type { GoesPipelineTile, GoesSubscription, GoesTilePipeline } from '../layers/goes/GoesTilePipeline';
import { getGoesCompositeFrame, sourceForLevel } from '../layers/goes/goesSource';
import type { GoesCompositeFrame } from '../layers/goes/goesSource';
import { GOES_COMPOSITE_FRAGMENT_SHADER, GOES_FUSE_VERTEX_SHADER, goesFuseFragmentShader } from './goesCompositeShader';
import { GOES_VERTEX_SHADER, goesTileUniforms } from './goesShader';
import { linkGlProgram } from './glProgram';
import { ringTiles } from '@/utils/helpers/tiles';
import { GoesMeshCache } from './goesMeshCache';
import { MapLayerEvents } from '../layers/tiles/layerEvents';

interface GoesCompositeMapLibreLayerOptions {
    composite: GoesComposite;
    satellite: GoesSatellite;
    sector: GoesSectorId;
    timestamp: string;
    pipeline: GoesTilePipeline;
    /** Where fused tiles are read back from disk (the pipeline's worker writes them); null keeps none. */
    tileCache: GoesTileCache | null;
    /** Bytes of fused RGBA8 tiles kept on the GPU; older tiles outside the current view go first. */
    fusedBytes: number;
    opacity?: number;
    crisp?: boolean;
    prefetchFrames?: number;
    onFirstContent?: () => void;
    /** A frame (shown or preloaded) has every requested tile drawable. */
    onFrameContent?: (timestamp: string, frameKey: string) => void;
    /** The layer now draws this frame. */
    onFrameShown?: (timestamp: string, frameKey: string) => void;
    onError?: (message: string, retryable: boolean) => void;
    onFootprint?: (footprint: GoesFootprint) => void;
    settleMs?: number;
}

/** Component tiles of one composite tile, uploaded as they land, until the last one arrives. */
interface Staged { frame: string; key: GoesTileKey; textures: (WebGLTexture | null)[]; tiles: (GoesPipelineTile | null)[] }
interface Fused { frame: string; key: GoesTileKey; texture: WebGLTexture; bytes: number; lastUsed: number }
interface Arrival { band: number; frame: string; key: GoesTileKey; tile: GoesPipelineTile }
/** A fused tile read from disk, waiting for the next prerender to upload it. */
interface Restored { frame: string; key: GoesTileKey; data: ArrayBuffer; width: number; height: number }
/** A fused tile being copied off the GPU into a pixel buffer, to be kept on disk once the fence passes. */
interface Readback { fid: string; buffer: WebGLBuffer; sync: WebGLSync; width: number; height: number }

const MAX_GRIDS = 32;
const RGBA8_BYTES = 4;

const keyId = (key: GoesTileKey) => `${key.level}/${key.tx}/${key.ty}`;

/** A texture bound to TEXTURE_2D on the active unit, clamped and sampled nearest, with no storage yet. */
function createNearestTexture(gl: WebGL2RenderingContext): WebGLTexture | null {
    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return texture;
}

/**
 * MapLibre custom layer drawing a GOES RGB composite. Component bands come through the shared tile
 * pipeline at matching ground resolution; once all of a tile's components are on the GPU, one fusion
 * pass writes an RGBA8 tile and the 16-bit components are deleted, so a drawn tile costs one texture
 * (4 bytes a texel) rather than one per band. Fused tiles live under a byte budget. Each fused tile is
 * also read back (asynchronously, through a pixel buffer) and kept on disk, and a tile found there is
 * uploaded as it is, with no component decoded.
 */
export class GoesCompositeMapLibreLayer implements CustomLayerInterface {
    id: string;
    type = 'custom' as const;
    renderingMode = '2d' as const;

    private readonly composite: GoesComposite;
    private readonly bands: GoesBand[];
    private readonly offsets: number[];
    private readonly pipeline: GoesTilePipeline;
    private readonly options: GoesCompositeMapLibreLayerOptions;
    private satellite: GoesSatellite;
    private sector: GoesSectorId;
    private timestamp: string;
    /** The frame being drawn. It stays on screen until the target frame is fully drawable, then they swap. */
    private shownTimestamp: string;
    private opacity: number;
    private crisp: boolean;
    private playing = false;
    private prefetchTimestamps: string[] = [];

    private map: MapLibreMap | null = null;
    private drawProgram: WebGLProgram | null = null;
    private fuseProgram: WebGLProgram | null = null;
    private vao: WebGLVertexArrayObject | null = null;
    private quad: WebGLBuffer | null = null;
    private fbo: WebGLFramebuffer | null = null;
    private drawUniforms: Record<string, WebGLUniformLocation | null> = {};
    private fuseUniforms: Record<string, WebGLUniformLocation | null> = {};

    private arrivals: Arrival[] = [];
    private readonly staged = new ExpiringMap<string, Staged>({ onExpire: (entry, id) => this.unstage(id, entry) });
    private readonly fused = new ExpiringMap<string, Fused>({ onExpire: entry => {
        this.fusedBytes -= entry.bytes;
        this.orphanTextures.push(entry.texture);
        this.map?.triggerRepaint();
        if (!this.disposed && !this.events.contextLost && (entry.frame === this.frame || entry.frame === this.shownFrame)) this.events.handleMove();
    } });
    private fusedBytes = 0;
    private readonly restored = new Map<string, Restored>();
    /** Disk lookups in flight, by fused id. */
    private readonly lookups = new Map<string, Promise<void>>();
    /** Fused ids known not to be on disk: their components are requested straight away. */
    private readonly notKept = new ExpiringSet<string>();
    private readbacks: Readback[] = [];
    private readonly meshes = new GoesMeshCache();
    private readonly grids = new ExpiringMap<string, PyramidGrid>();
    private readonly gridLoads = new Set<string>();
    private level: number | null = null;
    private wanted: GoesTileKey[] = [];
    private draws: GoesDraw[] = [];
    private footprint: LonLat[] = [];
    private subs: GoesSubscription[] = [];
    private readonly prefetchSubs = new Map<string, GoesSubscription[]>();
    /** Level and tiles each prefetch was requested with, so an unchanged view does not re-request it. */
    private readonly prefetchSigs = new Map<string, string>();
    private preloading = false;
    /** Preloaded frames whose requests settled, with the tiles not yet drawable. Reported once none are left. */
    private readonly awaitingGpu = new Map<string, GoesTileKey[]>();
    private unsubscribeEvict: (() => void) | null = null;
    private lastError: string | null = null;
    private announcedContent = false;
    private readonly events = new MapLayerEvents({
        onSettled: () => this.refresh(),
        settleMs: () => this.options.settleMs ?? 150,
        onContextRestored: () => this.handleContextRestored(),
    });
    private disposed = false;

    constructor(options: GoesCompositeMapLibreLayerOptions) {
        this.options = options;
        this.composite = options.composite;
        this.bands = compositeBands(options.composite);
        this.offsets = this.bands.map(bandLevelOffset);
        this.satellite = options.satellite;
        this.sector = options.sector;
        this.timestamp = options.timestamp;
        this.shownTimestamp = options.timestamp;
        this.opacity = options.opacity ?? 0.75;
        this.crisp = options.crisp ?? false;
        this.pipeline = options.pipeline;
        this.id = `goes-${options.composite.id}`;
    }

    /** Pipeline frames are namespaced by composite, so `dropFrames` never touches a band layer's tiles. */
    private get prefix(): string { return `${this.composite.id}/`; }
    private get frameKey(): string { return goesViewKey(this.composite.id, this.satellite, this.sector); }
    private frameOf(timestamp: string): string { return `${this.frameKey}|${timestamp}`; }
    private get frame(): string { return this.frameOf(this.timestamp); }
    private get shownFrame(): string { return this.frameOf(this.shownTimestamp); }
    private componentFrame(band: number, timestamp: string): string {
        return `${this.prefix}${goesViewKey(this.bands[band].id, this.satellite, this.sector)}|${timestamp}`;
    }
    private fusedId(frame: string, key: GoesTileKey): string { return `${frame}|${keyId(key)}`; }

    // --- MapLibre lifecycle -----------------------------------------------------------------

    onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
        this.map = map;
        this.disposed = false;
        this.events.contextLost = false;
        this.initializePrograms(gl);
        this.pinFrame(this.timestamp, true);
        this.unsubscribeEvict = this.pipeline.onEvict((tile) => {
            if (!tile.frame.startsWith(this.prefix)) return;
            // An unfused component was evicted: its staged texture is useless alone.
            for (const [id, entry] of this.staged) {
                if (entry.tiles.includes(tile)) { this.unstage(id, entry); break; }
            }
            this.arrivals = this.arrivals.filter((a) => a.tile !== tile);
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
            for (const entry of this.staged.values()) for (const t of entry.textures) if (t) gl.deleteTexture(t);
            for (const entry of this.fused.values()) gl.deleteTexture(entry.texture);
            for (const r of this.readbacks) { gl.deleteBuffer(r.buffer); gl.deleteSync(r.sync); }
            this.meshes.deleteAll(gl);
            if (this.drawProgram) gl.deleteProgram(this.drawProgram);
            if (this.fuseProgram) gl.deleteProgram(this.fuseProgram);
            if (this.vao) gl.deleteVertexArray(this.vao);
            if (this.quad) gl.deleteBuffer(this.quad);
            if (this.fbo) gl.deleteFramebuffer(this.fbo);
        }
        this.forgetGpu();
        this.pipeline.dropFrames(this.prefix);
        this.map = null;
    }

    /** Fusion renders to its own framebuffer, so it runs before MapLibre's main pass. */
    prerender(gl: WebGL2RenderingContext): void {
        if (this.disposed || this.events.contextLost) return;
        if (!this.fuseProgram || !this.drawProgram) this.initializePrograms(gl);
        for (const texture of this.orphanTextures.splice(0)) gl.deleteTexture(texture);
        this.collectReadbacks(gl);
        this.uploadArrivals(gl);
        const restored = this.uploadRestored(gl);
        const fused = this.fuseReady(gl) || restored;
        if (this.awaitingGpu.size > 0) this.reportDrawable();
        const evicted = this.enforceBudget(gl);
        if (fused || evicted) {
            this.rebuildDraws();
            this.publishStatus();
        }
    }

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
        if (this.disposed || this.events.contextLost || !this.drawProgram) return;
        const grid = this.grids.get(this.shownFrame);
        if (this.draws.length === 0 || !grid) return;

        this.vao ??= gl.createVertexArray();
        gl.bindVertexArray(this.vao);
        gl.useProgram(this.drawProgram);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enableVertexAttribArray(0);
        gl.enableVertexAttribArray(1);
        gl.uniformMatrix4fv(this.drawUniforms.u_matrix, false, options.defaultProjectionData.mainMatrix as unknown as Float32List);
        gl.uniform1i(this.drawUniforms.u_tex, 0);
        gl.uniform1f(this.drawUniforms.u_opacity, this.opacity);
        gl.activeTexture(gl.TEXTURE0);
        const now = performance.now();

        const shifts = this.map ? worldShifts(grid.lon0, this.viewBounds(this.map)) : [0];
        for (const draw of this.draws) {
            const record = this.fused.get(this.fusedId(this.shownFrame, draw.tile));
            if (!record) continue;
            record.lastUsed = now;
            const mesh = this.meshes.get(gl, grid, draw.slot);
            if (!mesh || mesh.count === 0) continue;
            gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
            gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
            gl.bindTexture(gl.TEXTURE_2D, record.texture);
            gl.uniform3f(this.drawUniforms.u_map, draw.map.scale, draw.map.ox, draw.map.oy);
            for (const shift of shifts) {
                gl.uniform1f(this.drawUniforms.u_worldShift, shift);
                gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
            }
        }

        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    // --- public controls (same surface as GoesMapLibreLayer) --------------------------------

    setSource(timestamp: string): this {
        if (timestamp === this.timestamp) return this;
        // The drawn frame stays pinned until the new one replaces it on screen.
        if (this.timestamp !== this.shownTimestamp) this.pinFrame(this.timestamp, false);
        this.timestamp = timestamp;
        this.pinFrame(this.timestamp, true);
        this.publishFootprint();
        this.refresh();
        return this;
    }

    setView(satellite: GoesSatellite, sector: GoesSectorId, timestamp: string): this {
        if (satellite === this.satellite && sector === this.sector) return this.setSource(timestamp);
        this.cancelRequests();
        this.pinFrame(this.timestamp, false);
        this.pinFrame(this.shownTimestamp, false);
        // The old sector's fused tiles are deleted by the next prerender's budget pass.
        for (const [id, entry] of this.staged) this.unstage(id, entry);
        this.pipeline.dropFrames(this.prefix);
        this.satellite = satellite;
        this.sector = sector;
        this.timestamp = timestamp;
        // The old sector's tiles are going, so there is nothing to keep on screen.
        this.shownTimestamp = timestamp;
        this.level = null;
        this.wanted = [];
        this.draws = [];
        this.pinFrame(this.timestamp, true);
        this.publishFootprint();
        this.refresh();
        return this;
    }

    setOpacity(opacity: number): this {
        if (opacity !== this.opacity) { this.opacity = opacity; this.map?.triggerRepaint(); }
        return this;
    }

    setCrisp(crisp: boolean): this {
        if (crisp !== this.crisp) { this.crisp = crisp; this.refresh(); }
        return this;
    }

    /** Composites have fixed recipes; accepted so the caller treats both GOES layers alike. */
    setColormap(): this { return this; }

    setPlaying(playing: boolean): this {
        if (playing !== this.playing) { this.playing = playing; this.refresh(); }
        return this;
    }

    setPrefetch(timestamps: string[]): this {
        this.prefetchTimestamps = timestamps;
        this.requestPrefetch();
        return this;
    }

    /**
     * Load every frame given to `setPrefetch`, not just the next few, at the level playback draws.
     * Each frame is reported through `onFrameContent` once all of its tiles have settled.
     */
    setPreload(preload: boolean): this {
        if (preload === this.preloading) return this;
        this.preloading = preload;
        // Re-request frames that settled earlier, so each one reports even when already resident.
        if (preload) this.prefetchSigs.clear();
        this.requestPrefetch();
        return this;
    }

    getSectorFootprint(): LonLat[] { return this.footprint; }

    getRawValueAt(): null { return null; }

    refresh(): void {
        const map = this.map;
        if (!map || this.disposed) return;
        const record = getGoesCompositeFrame(this.frameKey, this.timestamp);
        const grid = record ? this.gridFor(this.frame, record) : null;
        if (!record || !grid) {
            this.rebuildDraws();
            this.publishStatus();
            map.triggerRepaint();
            return;
        }
        const bounds = this.viewBounds(map);
        const level = levelForView(map.getZoom(), bounds, grid, COMPOSITE_TOP_LEVEL, {
            devicePixelRatio: window.devicePixelRatio, crisp: this.crisp, previous: this.level, bias: this.playing ? 1 : 0,
        });
        this.level = level;
        // Playback asks only for tiles in view, the same set preloading loaded; the ring around them is for panning.
        const visible = level === null ? [] : viewportTiles(bounds, level, grid, 0);
        this.wanted = level === null || this.playing ? visible : viewportTiles(bounds, level, grid, 1);
        const previous = this.subs;
        // The rows in view download first, and the frame is shown once they cover it; the ring arrives behind it.
        const inView = this.requestComponents(this.timestamp, record, visible, GOES_PRIORITY.visible, true);
        this.subs = [...inView, ...this.requestComponents(this.timestamp, record, ringTiles(this.wanted, visible), GOES_PRIORITY.ring, true)];
        // New requests first, then cancel the old ones, so shared tiles never lose their consumer.
        for (const sub of previous) sub.cancel();
        this.watchVisible(this.timestamp, visible, inView);
        this.requestPrefetch();
        this.rebuildDraws();
        this.publishStatus();
        map.triggerRepaint();
    }

    dispose(): void {
        this.disposed = true;
        this.cancelRequests();
        this.unsubscribeEvict?.();
        this.pipeline.dropFrames(this.prefix);
        this.forgetGpu();
        goesLoadStore.clear(this.composite.id);
        this.map = null;
    }

    // --- requests ---------------------------------------------------------------------------

    /**
     * Composite tiles not yet fused: those known not to be on disk are requested from the pipeline now; the
     * rest are looked up on disk first and requested only if missing there. Tiles already requested are
     * known misses, so a re-request on a pan reaches the pipeline before the old one is cancelled.
     */
    private requestComponents(timestamp: string, record: GoesCompositeFrame, keys: GoesTileKey[], priority: number, report: boolean): GoesSubscription[] {
        const frame = this.frameOf(timestamp);
        const missing = keys.filter((key) => this.unfused(this.fusedId(frame, key)));
        if (!missing.length) return [];
        const now = missing.filter((key) => !this.options.tileCache || this.notKept.has(this.fusedId(frame, key)));
        const later = missing.filter((key) => !now.includes(key));
        const subs = now.length ? this.requestBands(timestamp, record, now, priority, report) : [];
        if (later.length) subs.push(this.restoreOrRequest(timestamp, record, later, priority, report));
        return subs;
    }

    private unfused(fid: string): boolean { return !this.fused.has(fid) && !this.restored.has(fid); }

    /** Look the tiles up on disk, then request the components of those not found. Settles when all have. */
    private restoreOrRequest(timestamp: string, record: GoesCompositeFrame, keys: GoesTileKey[], priority: number, report: boolean): GoesSubscription {
        const frame = this.frameOf(timestamp);
        let cancelled = false;
        let inner: GoesSubscription[] = [];
        const settled = Promise.all(keys.map((key) => this.lookup(frame, key))).then(async () => {
            const misses = keys.filter((key) => this.unfused(this.fusedId(frame, key)));
            if (cancelled || this.disposed || !frame.startsWith(`${this.frameKey}|`) || !misses.length) return;
            inner = this.requestBands(timestamp, record, misses, priority, report);
            await Promise.all(inner.map((s) => s.settled));
        });
        return { cancel: () => { cancelled = true; for (const s of inner) s.cancel(); }, settled };
    }

    /** One disk lookup per fused tile, shared by every request that wants it. */
    private lookup(frame: string, key: GoesTileKey): Promise<void> {
        const fid = this.fusedId(frame, key);
        let p = this.lookups.get(fid);
        if (p) return p;
        p = (this.options.tileCache?.get(fid) ?? Promise.resolve(null)).then((tile) => {
            this.lookups.delete(fid);
            if (!tile) { this.notKept.add(fid); return; }
            if (this.disposed || !this.unfused(fid)) return;
            this.restored.set(fid, { frame, key, data: tile.data, width: tile.width, height: tile.height });
            this.map?.triggerRepaint();
        });
        this.lookups.set(fid, p);
        return p;
    }

    /** One pipeline request per component band, for the composite tiles not yet fused or staged. */
    private requestBands(timestamp: string, record: GoesCompositeFrame, missing: GoesTileKey[], priority: number, report: boolean): GoesSubscription[] {
        const frame = this.frameOf(timestamp);
        const sector = getGoesSector(this.sector);
        return this.bands.map((band, i) => {
            const offset = this.offsets[i];
            const tiles = missing
                .filter((key) => !this.staged.get(this.fusedId(frame, key))?.textures[i])
                .map((key) => ({ level: key.level + offset, tx: key.tx, ty: key.ty }));
            const componentFrame = this.componentFrame(i, timestamp);
            return this.pipeline.request({
                frame: componentFrame,
                // The fused tile is what gets kept, so components are not.
                source: (l) => ({ ...sourceForLevel(band, sector, record.components[i], l), persist: false }),
                tiles,
                priority,
            }, {
                onTile: (tile) => this.handleTile(i, frame, tile),
                onError: report ? (_keys, message, retryable) => {
                    this.lastError = `${channelOf(band)}: ${message}`;
                    this.publishStatus();
                    this.options.onError?.(message, retryable);
                } : undefined,
            });
        });
    }

    private requestPrefetch(): void {
        const map = this.map;
        if (!map || this.level === null) return;
        const grid = this.grids.get(this.frame);
        if (!grid) return;
        const wantedStamps = new Set(this.preloading
            ? this.prefetchTimestamps
            : this.prefetchTimestamps.slice(0, Math.max(0, this.options.prefetchFrames ?? 0)));
        for (const [timestamp, subs] of [...this.prefetchSubs]) {
            if (!wantedStamps.has(timestamp)) { for (const s of subs) s.cancel(); this.prefetchSubs.delete(timestamp); this.prefetchSigs.delete(timestamp); }
        }
        // A preload uses the level playback draws.
        const level = this.preloading ? this.level : Math.min(COMPOSITE_TOP_LEVEL, this.level + 1);
        const tiles = viewportTiles(this.viewBounds(map), level, grid, 0);
        const sig = `${this.frameKey}|${level}|${JSON.stringify(tiles)}`;
        const frameKey = this.frameKey;
        for (const timestamp of wantedStamps) {
            if (timestamp === this.timestamp) continue;
            if (this.prefetchSigs.get(timestamp) === sig && this.prefetchSubs.has(timestamp)) continue;
            const record = getGoesCompositeFrame(frameKey, timestamp);
            if (!record) continue;
            const old = this.prefetchSubs.get(timestamp) ?? [];
            const subs = this.requestComponents(timestamp, record, tiles, GOES_PRIORITY.prefetch, false);
            this.prefetchSubs.set(timestamp, subs);
            this.prefetchSigs.set(timestamp, sig);
            for (const s of old) s.cancel();
            this.awaitingGpu.delete(timestamp);
            // A replaced or cancelled request is no longer in the map, so it never reports.
            void Promise.all(subs.map((s) => s.settled)).then(() => {
                if (this.disposed || !this.preloading || this.prefetchSubs.get(timestamp) !== subs || this.frameKey !== frameKey) return;
                this.awaitingGpu.set(timestamp, tiles);
                this.reportDrawable();
                this.map?.triggerRepaint();
            });
        }
    }

    /** Report the shown frame once every tile it asked for is drawable, so playback can step on. */
    private watchVisible(timestamp: string, keys: readonly GoesTileKey[], subs: readonly GoesSubscription[]): void {
        void Promise.all(subs.map((sub) => sub.settled)).then(() => {
            if (this.disposed || this.timestamp !== timestamp) return;
            this.awaitingGpu.set(timestamp, [...keys]);
            this.reportDrawable();
            this.map?.triggerRepaint();
        });
    }

    /** Report preloaded frames once every requested tile is drawable, or can no longer become so. */
    private reportDrawable(): void {
        for (const [timestamp, keys] of [...this.awaitingGpu]) {
            const left = keys.filter((key) => this.awaitingComposite(timestamp, key));
            if (left.length > 0) { this.awaitingGpu.set(timestamp, left); continue; }
            this.awaitingGpu.delete(timestamp);
            if (this.disposed) continue;
            if (timestamp === this.timestamp) { this.showTarget(); this.options.onFrameShown?.(timestamp, this.frameKey); }
            this.options.onFrameContent?.(timestamp, this.frameKey);
        }
    }

    /** Swap the drawn frame for the target, now that every tile it asked for is drawable. */
    private showTarget(): void {
        if (this.shownTimestamp === this.timestamp) return;
        this.pinFrame(this.shownTimestamp, false);
        this.shownTimestamp = this.timestamp;
        this.rebuildDraws();
        this.map?.triggerRepaint();
    }

    /** Not fused yet, but still on its way: staged, or a component still holds decoded data. */
    private awaitingComposite(timestamp: string, key: GoesTileKey): boolean {
        const fid = this.fusedId(this.frameOf(timestamp), key);
        if (this.fused.has(fid)) return false;
        if (this.staged.has(fid) || this.restored.has(fid) || this.lookups.has(fid)) return true;
        return this.bands.some((_, i) => {
            const offset = this.offsets[i];
            return Boolean(this.pipeline.get(this.componentFrame(i, timestamp), { level: key.level + offset, tx: key.tx, ty: key.ty })?.data);
        });
    }

    private cancelRequests(): void {
        for (const sub of this.subs) sub.cancel();
        this.subs = [];
        for (const subs of this.prefetchSubs.values()) for (const s of subs) s.cancel();
        this.prefetchSubs.clear();
        this.prefetchSigs.clear();
        this.awaitingGpu.clear();
        this.events.cancelSettle();
    }

    private pinFrame(timestamp: string, pinned: boolean): void {
        for (let i = 0; i < this.bands.length; i++) this.pipeline.setPinned(this.componentFrame(i, timestamp), pinned);
    }

    private readonly handleTile = (band: number, frame: string, tile: GoesPipelineTile): void => {
        if (this.disposed) return;
        const key: GoesTileKey = { level: tile.key.level - this.offsets[band], tx: tile.key.tx, ty: tile.key.ty };
        this.learnGrid(frame, pyramidFromWire(tile.grid, tile.shift - this.offsets[band]));
        this.arrivals.push({ band, frame, key, tile });
        this.map?.triggerRepaint();
    };

    // --- grid -------------------------------------------------------------------------------

    /** The composite pyramid (2 km at level 0): the sector's fixed one, or for a moving sector from the first component's metadata. */
    private gridFor(frame: string, record: GoesCompositeFrame): PyramidGrid | null {
        const known = this.grids.get(frame);
        if (known) return known;
        const nominal = nominalGoesGrid(this.satellite, this.sector, 2);
        if (nominal) {
            this.rememberGrid(frame, nominal);
            if (frame === this.frame) this.publishFootprint();
            return nominal;
        }
        if (this.gridLoads.has(frame)) return null;
        const band = this.bands[0];
        const source = sourceForLevel(band, getGoesSector(this.sector), record.components[0], COMPOSITE_TOP_LEVEL + this.offsets[0]);
        this.gridLoads.add(frame);
        this.pipeline.meta(source).then((wire) => {
            this.gridLoads.delete(frame);
            this.rememberGrid(frame, pyramidFromWire(wire, source.shift - this.offsets[0]));
            if (frame === this.frame) { this.publishFootprint(); this.refresh(); }
        }, (error: Error) => {
            this.gridLoads.delete(frame);
            this.lastError = error.message;
            this.publishStatus();
            this.options.onError?.(error.message, true);
        });
        return null;
    }

    /** A tile brings its file's own grid. If tiles were chosen on another one, choose again. */
    private learnGrid(frame: string, grid: PyramidGrid): void {
        const known = this.grids.get(frame);
        if (known?.id === grid.id) return;
        this.rememberGrid(frame, grid);
        if (known && frame === this.frame) { this.publishFootprint(); this.events.handleMove(); }
    }

    private rememberGrid(frame: string, grid: PyramidGrid): void {
        this.grids.set(frame, grid);
        while (this.grids.size > MAX_GRIDS) this.grids.delete(this.grids.keys().next().value!);
    }

    private publishFootprint(): void {
        const grid = this.grids.get(this.frame);
        this.footprint = grid ? gridFootprint(grid) : [];
        this.options.onFootprint?.({ satellite: this.satellite, sector: this.sector, ring: this.footprint });
    }

    private viewBounds(map: MapLibreMap): LonLatBounds {
        const b = map.getBounds();
        return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    }

    private rebuildDraws(): void {
        const grid = this.grids.get(this.shownFrame);
        this.draws = grid ? planDraws(this.wanted, (key) => this.fused.has(this.fusedId(this.shownFrame, key)), grid, COMPOSITE_TOP_LEVEL) : [];
    }

    // --- status -----------------------------------------------------------------------------

    private publishStatus(): void {
        if (this.disposed) return;
        const id = this.composite.id;
        const record = getGoesCompositeFrame(this.frameKey, this.timestamp);
        if (!record) return; // the listing owns the status until the frame is known
        if (!this.grids.has(this.frame)) {
            goesLoadStore.set(id, this.lastError
                ? { phase: 'error', message: this.lastError, timestamp: this.timestamp }
                : { phase: 'metadata', done: 0, total: 0, pendingBands: [], timestamp: this.timestamp, message: null });
            return;
        }
        const total = this.wanted.length;
        let done = 0;
        const pending = new Set<number>();
        for (const key of this.wanted) {
            const fid = this.fusedId(this.frame, key);
            if (this.fused.has(fid)) { done++; continue; }
            if (this.restored.has(fid)) continue; // read from disk, waiting only to be uploaded
            const entry = this.staged.get(fid);
            this.bands.forEach((_, i) => { if (!entry?.textures[i]) pending.add(i); });
        }
        const pendingBands = [...pending].sort((a, b) => a - b).map((i) => channelOf(this.bands[i]));
        const phase = done >= total ? 'ready' : this.lastError ? 'error' : pendingBands.length ? 'decoding' : 'compositing';
        if (phase === 'ready') this.lastError = null;
        goesLoadStore.set(id, { phase, done, total, pendingBands, timestamp: this.timestamp, message: phase === 'error' ? this.lastError : null });
    }

    // --- GPU --------------------------------------------------------------------------------

    /** Upload component tiles that arrived since the last frame and release their CPU copies. */
    private uploadArrivals(gl: WebGL2RenderingContext): void {
        if (!this.arrivals.length) return;
        const arrivals = this.arrivals;
        this.arrivals = [];
        const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        gl.activeTexture(gl.TEXTURE0);
        for (const { band, frame, key, tile } of arrivals) {
            if (!tile.data) continue;
            const fid = this.fusedId(frame, key);
            if (this.fused.has(fid)) { this.pipeline.drop(tile.frame, tile.key); continue; }
            let entry = this.staged.get(fid);
            if (!entry) {
                entry = { frame, key, textures: this.bands.map(() => null), tiles: this.bands.map(() => null) };
                this.staged.set(fid, entry);
            }
            if (entry.textures[band]) continue;
            const texture = createNearestTexture(gl);
            if (!texture) continue;
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, tile.width, tile.height, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array(tile.data));
            this.pipeline.markUploaded(tile);
            entry.textures[band] = texture;
            entry.tiles[band] = tile;
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        this.publishStatus();
    }

    /** Upload the fused tiles read from disk. Returns true if any became drawable. */
    private uploadRestored(gl: WebGL2RenderingContext): boolean {
        if (!this.restored.size) return false;
        const viewPrefix = `${this.frameKey}|`;
        const store = [gl.UNPACK_ALIGNMENT, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL].map((p) => [p, gl.getParameter(p)] as const);
        // The bytes are exactly what the fusion pass wrote: no flip and no premultiply on the way back in.
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.activeTexture(gl.TEXTURE0);
        const now = performance.now();
        let any = false;
        for (const [fid, r] of this.restored) {
            if (this.fused.has(fid) || !r.frame.startsWith(viewPrefix)) continue;
            const texture = createNearestTexture(gl);
            if (!texture) continue;
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, r.width, r.height);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, r.width, r.height, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(r.data));
            this.addFused(fid, r.frame, r.key, texture, r.width * r.height * RGBA8_BYTES, now);
            any = true;
        }
        this.restored.clear();
        gl.bindTexture(gl.TEXTURE_2D, null);
        for (const [p, value] of store) gl.pixelStorei(p, value as number);
        return any;
    }

    private addFused(fid: string, frame: string, key: GoesTileKey, texture: WebGLTexture, bytes: number, now: number): void {
        this.fused.set(fid, { frame, key, texture, bytes, lastUsed: now });
        this.fusedBytes += bytes;
        if (!this.announcedContent && frame === this.frame) {
            this.announcedContent = true;
            this.options.onFirstContent?.();
        }
    }

    /** Copy the tile just fused (in the bound framebuffer) to a pixel buffer, without waiting for the GPU. */
    private queueReadback(gl: WebGL2RenderingContext, fid: string, width: number, height: number): void {
        const buffer = gl.createBuffer();
        if (!buffer) return;
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
        gl.bufferData(gl.PIXEL_PACK_BUFFER, width * height * RGBA8_BYTES, gl.STREAM_READ);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!sync) { gl.deleteBuffer(buffer); return; }
        this.readbacks.push({ fid, buffer, sync, width, height });
    }

    /** Send every read-back tile whose copy has finished to the worker to keep; the others wait for a later frame. */
    private collectReadbacks(gl: WebGL2RenderingContext): void {
        if (!this.readbacks.length) return;
        const waiting: Readback[] = [];
        for (const r of this.readbacks) {
            if (gl.getSyncParameter(r.sync, gl.SYNC_STATUS) !== gl.SIGNALED) { waiting.push(r); continue; }
            const data = new Uint8Array(r.width * r.height * RGBA8_BYTES);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, r.buffer);
            gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
            gl.deleteBuffer(r.buffer);
            gl.deleteSync(r.sync);
            this.pipeline.keep(r.fid, data.buffer, r.width, r.height);
            // Look on disk next time; if the write has not landed by then, the lookup misses and decodes as before.
            this.notKept.delete(r.fid);
        }
        this.readbacks = waiting;
        if (waiting.length) this.map?.triggerRepaint();
    }

    /** Fuse every staged tile whose components are all uploaded. Returns true if any were fused. */
    private fuseReady(gl: WebGL2RenderingContext): boolean {
        const ready = [...this.staged].filter(([, e]) => e.textures.every(Boolean));
        if (!ready.length || !this.fuseProgram || !this.quad) return false;

        const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const prevViewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
        const caps = [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE].map((cap) => [cap, gl.isEnabled(cap)] as const);
        for (const [cap] of caps) gl.disable(cap);

        this.fbo ??= gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.useProgram(this.fuseProgram);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
        this.bands.forEach((_, i) => gl.uniform1i(this.fuseUniforms[`u_b${i}`], i));

        const now = performance.now();
        let fused = false;
        for (const [fid, entry] of ready) {
            const first = entry.tiles[0]!;
            gl.activeTexture(gl.TEXTURE0);
            const texture = createNearestTexture(gl);
            if (!texture) continue;
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, first.width, first.height);
            gl.bindTexture(gl.TEXTURE_2D, null);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
            gl.viewport(0, 0, first.width, first.height);

            const scales = new Float32Array(this.bands.length * 2);
            const fills = new Uint32Array(this.bands.length);
            this.bands.forEach((band, i) => {
                const u = goesTileUniforms(band, entry.tiles[i]!.grid);
                scales[i * 2] = u.scale;
                scales[i * 2 + 1] = u.offset;
                fills[i] = u.fill;
                gl.activeTexture(gl.TEXTURE0 + i);
                gl.bindTexture(gl.TEXTURE_2D, entry.textures[i]);
            });
            gl.uniform2fv(this.fuseUniforms.u_scale, scales);
            gl.uniform1uiv(this.fuseUniforms.u_fill, fills);
            if (this.composite.solar) this.setSolarUniforms(gl, entry);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            // A solar recipe fused without a grid was drawn as daytime: show it, but do not keep the guess.
            if (this.options.tileCache && (!this.composite.solar || this.grids.has(entry.frame))) this.queueReadback(gl, fid, first.width, first.height);

            this.addFused(fid, entry.frame, entry.key, texture, first.width * first.height * RGBA8_BYTES, now);
            // The 16-bit components are no longer needed anywhere.
            for (const t of entry.textures) if (t) gl.deleteTexture(t);
            entry.tiles.forEach((tile) => { if (tile) this.pipeline.drop(tile.frame, tile.key); });
            this.staged.delete(fid);
            fused = true;
        }

        this.bands.forEach((_, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); });
        gl.activeTexture(gl.TEXTURE0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
        gl.viewport(prevViewport[0], prevViewport[1], prevViewport[2], prevViewport[3]);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        for (const [cap, on] of caps) if (on) gl.enable(cap);
        return fused;
    }

    /** Scan angles of this tile's texels (halo included) and the sun at the frame's scan start. */
    private setSolarUniforms(gl: WebGL2RenderingContext, entry: Staged): void {
        const grid = this.grids.get(entry.frame);
        const ts = entry.frame.slice(entry.frame.lastIndexOf('|') + 1);
        // No grid yet means no sun: draw the tile as daytime rather than guess.
        if (!grid) { gl.uniform4f(this.fuseUniforms.u_sat, 0, 0, 1, 0); gl.uniform2f(this.fuseUniforms.u_sx, 0, 0); gl.uniform2f(this.fuseUniforms.u_sy, 0, 0); gl.uniform2f(this.fuseUniforms.u_sun, Math.PI / 2, 0); return; }
        const s = 2 ** entry.key.level;
        // Texel index i (0 is the halo) is pyramid texel tx * T + i - 1; its centre pixel is t * s + (s - 1) / 2.
        const along = (origin: number, step: number, t0: number) => [origin + step * ((t0 * GOES_TILE_SIZE - 1) * s + (s - 1) / 2), step * s];
        const [ax, bx] = along(grid.x0, grid.dx, entry.key.tx);
        const [ay, by] = along(grid.y0, grid.dy, entry.key.ty);
        const sun = subsolarPoint(timestampToDate(ts));
        gl.uniform2f(this.fuseUniforms.u_sx, ax, bx);
        gl.uniform2f(this.fuseUniforms.u_sy, ay, by);
        gl.uniform4f(this.fuseUniforms.u_sat, grid.satDistance / 1000, grid.req / 1000, grid.rpol / 1000, (grid.lon0 * Math.PI) / 180);
        gl.uniform2f(this.fuseUniforms.u_sun, sun.lat, sun.lon);
    }

    /**
     * Over budget: delete fused tiles least recently drawn first, never one the current view wants.
     * Tiles from another satellite or sector are deleted outright.
     */
    private enforceBudget(gl: WebGL2RenderingContext): boolean {
        const keep = new Set(this.wanted.flatMap((key) => [this.fusedId(this.frame, key), this.fusedId(this.shownFrame, key)]));
        const viewPrefix = `${this.frameKey}|`;
        const anyForeign = [...this.fused.values()].some((e) => !e.frame.startsWith(viewPrefix));
        if (!anyForeign && this.fusedBytes <= this.options.fusedBytes) return false;
        let evicted = false;
        const candidates = [...this.fused].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
        for (const [fid, entry] of candidates) {
            const foreign = !entry.frame.startsWith(viewPrefix);
            if (!foreign && (this.fusedBytes <= this.options.fusedBytes || keep.has(fid))) continue;
            gl.deleteTexture(entry.texture);
            this.fusedBytes -= entry.bytes;
            this.fused.delete(fid);
            evicted = true;
        }
        return evicted;
    }

    private unstage(id: string, entry: Staged): void {
        // Called outside a GL callback, so the textures are deleted at the next prerender.
        for (const tile of entry.tiles) if (tile) this.pipeline.drop(tile.frame, tile.key);
        this.staged.delete(id);
        if (this.map && !this.events.contextLost) {
            const textures = entry.textures.filter((t): t is WebGLTexture => t !== null);
            if (textures.length) this.orphanTextures.push(...textures);
            this.map.triggerRepaint();
        }
    }

    private orphanTextures: WebGLTexture[] = [];

    private forgetGpu(): void {
        this.staged.clear();
        this.fused.clear();
        this.fusedBytes = 0;
        this.arrivals = [];
        this.restored.clear();
        this.readbacks = [];
        this.orphanTextures = [];
        this.meshes.clear();
        this.drawProgram = null;
        this.fuseProgram = null;
        this.vao = null;
        this.quad = null;
        this.fbo = null;
        this.draws = [];
    }

    /** Every texture died with the context: forget them and load again (kept fused tiles come back from disk). */
    private readonly handleContextRestored = (): void => {
        this.forgetGpu();
        this.pipeline.dropFrames(this.prefix);
        this.events.contextLost = false;
        this.refresh();
    };

    private initializePrograms(gl: WebGL2RenderingContext): void {
        const link = (vertexSource: string, fragmentSource: string, attribs: string[]) =>
            linkGlProgram(gl, 'GOES composite', vertexSource, fragmentSource, attribs);
        if (!this.drawProgram) {
            this.drawProgram = link(GOES_VERTEX_SHADER, GOES_COMPOSITE_FRAGMENT_SHADER, ['a_pos', 'a_tc']);
            this.drawUniforms = {};
            for (const name of ['u_matrix', 'u_map', 'u_worldShift', 'u_tex', 'u_opacity']) this.drawUniforms[name] = gl.getUniformLocation(this.drawProgram, name);
        }
        if (!this.fuseProgram) {
            this.fuseProgram = link(GOES_FUSE_VERTEX_SHADER, goesFuseFragmentShader(this.composite), ['a_pos']);
            this.fuseUniforms = {};
            const names = ['u_scale', 'u_fill', 'u_sx', 'u_sy', 'u_sat', 'u_sun', ...this.bands.map((_, i) => `u_b${i}`)];
            for (const name of names) this.fuseUniforms[name] = gl.getUniformLocation(this.fuseProgram, name);
        }
        if (!this.quad) {
            this.quad = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, null);
        }
    }
}
