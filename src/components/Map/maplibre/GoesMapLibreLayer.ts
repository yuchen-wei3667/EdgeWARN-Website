'use client';

import { ExpiringMap } from '../../../utils/helpers/expiringMap.ts';

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap } from '@/types';
import { getGoesSector, topLevel, pyramidFromWire } from '@edgewarn/web-utils/goes';
import type { GoesBand, GoesSectorId, LonLat, PyramidGrid } from '@edgewarn/web-utils/goes';
import type { GoesSatellite } from '@/config/goes';
import type { GoesTileKey } from '@/utils/goes/protocol';
import { gridFootprint, levelForView, planDraws, viewportTiles } from '@edgewarn/web-utils/goes/feed';
import type { GoesDraw, LonLatBounds } from '@edgewarn/web-utils/goes/feed';
import { GoesGpuTileStore } from '../layers/goes/GoesGpuTileStore';
import { GOES_PRIORITY } from '../layers/goes/GoesTilePipeline';
import type { GoesPipelineTile, GoesSubscription, GoesTilePipeline } from '../layers/goes/GoesTilePipeline';
import { goesLoadStore } from '../layers/goes/goesLoadStore';
import type { GoesFootprint } from '../layers/goes/goesSectorStore';
import { goesViewKey } from '../layers/goes/goesView';
import { nominalGoesGrid } from '../layers/goes/goesNominalGrid';
import { worldShifts } from '../layers/goes/goesWorldCopies';
import { getGoesFrame, sourceForLevel } from '../layers/goes/goesSource';
import { GOES_VERTEX_SHADER, goesFragmentShader, goesTileUniforms } from './goesShader';
import { linkGlProgram } from './glProgram';
import { ringTiles } from '@/utils/helpers/tiles';
import { GoesMeshCache } from './goesMeshCache';
import { MapLayerEvents } from '../layers/tiles/layerEvents';

interface GoesMapLibreLayerOptions {
    band: GoesBand;
    satellite: GoesSatellite;
    sector: GoesSectorId;
    timestamp: string;
    colormap: Colormap | null;
    pipeline: GoesTilePipeline;
    opacity?: number;
    crisp?: boolean;
    /** Playback frames to decode ahead, one level coarser. */
    prefetchFrames?: number;
    onFirstContent?: () => void;
    /** A frame (shown or preloaded) has every requested tile drawable. */
    onFrameContent?: (timestamp: string, frameKey: string) => void;
    /** The layer now draws this frame. */
    onFrameShown?: (timestamp: string, frameKey: string) => void;
    onError?: (message: string, retryable: boolean) => void;
    /** The drawn frame's outline (lon/lat ring), whenever it changes. */
    onFootprint?: (footprint: GoesFootprint) => void;
    /** Delay before a camera move starts new decodes, while resident tiles keep drawing. */
    settleMs?: number;
}

const MAX_GRIDS = 32;

/**
 * MapLibre custom layer drawing GOES ABI bands decoded in the browser. Tiles hold the file's raw
 * codes on the satellite's own fixed grid (R16UI); each is drawn through a warp mesh projected on the
 * CPU in float64, so the shader only filters and colours. A missing tile is covered by its nearest
 * ready ancestor or by its ready descendants, so zooming never shows holes.
 */
export class GoesMapLibreLayer implements CustomLayerInterface {
    id: string;
    type = 'custom' as const;
    renderingMode = '2d' as const;

    private readonly band: GoesBand;
    private readonly pipeline: GoesTilePipeline;
    private readonly options: GoesMapLibreLayerOptions;
    private satellite: GoesSatellite;
    private sector: GoesSectorId;
    private timestamp: string;
    /** The frame being drawn. It stays on screen until the target frame is fully drawable, then they swap. */
    private shownFrame: string;
    private colormap: Colormap | null;
    private opacity: number;
    private crisp: boolean;
    private playing = false;
    private prefetchTimestamps: string[] = [];

    private map: MapLibreMap | null = null;
    private program: WebGLProgram | null = null;
    private programDirty = false;
    private vao: WebGLVertexArrayObject | null = null;
    private uniforms: Record<string, WebGLUniformLocation | null> = {};
    private attribPos = 0;
    private attribTc = 1;

    private readonly store = new GoesGpuTileStore<WebGLTexture>();
    private readonly meshes = new GoesMeshCache();
    private readonly grids = new ExpiringMap<string, PyramidGrid>();
    private readonly gridLoads = new Set<string>();
    private level: number | null = null;
    private wanted: GoesTileKey[] = [];
    private draws: GoesDraw[] = [];
    private footprint: LonLat[] = [];
    private subs: GoesSubscription[] = [];
    private readonly prefetchSubs = new Map<string, GoesSubscription>();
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

    constructor(options: GoesMapLibreLayerOptions) {
        this.options = options;
        this.band = options.band;
        this.satellite = options.satellite;
        this.sector = options.sector;
        this.timestamp = options.timestamp;
        this.shownFrame = this.frameOf(options.timestamp);
        this.colormap = options.colormap;
        this.opacity = options.opacity ?? 0.75;
        this.crisp = options.crisp ?? false;
        this.pipeline = options.pipeline;
        this.id = `goes-${options.band.id}`;
    }

    private get frameKey(): string { return goesViewKey(this.band.id, this.satellite, this.sector); }
    private frameOf(timestamp: string): string { return `${this.frameKey}|${timestamp}`; }
    private get frame(): string { return this.frameOf(this.timestamp); }

    // --- MapLibre lifecycle -----------------------------------------------------------------

    onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
        this.map = map;
        this.disposed = false;
        this.events.contextLost = false;
        this.initializeProgram(gl);
        this.pipeline.setPinned(this.frame, true);
        this.unsubscribeEvict = this.pipeline.onEvict((tile) => {
            if (!tile.frame.startsWith(`${this.band.id}@`)) return;
            this.store.evict(tile);
            if (tile.pinned && !this.disposed && !this.events.contextLost) this.events.handleMove();
            this.rebuildDraws();
            this.map?.triggerRepaint();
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
            this.meshes.deleteAll(gl);
            if (this.program) gl.deleteProgram(this.program);
            if (this.vao) gl.deleteVertexArray(this.vao);
        }
        this.meshes.clear();
        this.store.clear();
        // The textures are gone, so the pipeline's copies of them must go too.
        this.pipeline.dropFrames(`${this.band.id}@`);
        this.program = null;
        this.vao = null;
        this.map = null;
    }

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
        if (this.disposed || this.events.contextLost) return;
        if (this.programDirty || !this.program) this.initializeProgram(gl);
        if (!this.program) return;

        for (const texture of this.store.takeDeletes()) gl.deleteTexture(texture);
        if (this.uploadPending(gl)) { this.rebuildDraws(); this.publishStatus(); }
        if (this.awaitingGpu.size > 0) this.reportDrawable();
        const grid = this.grids.get(this.shownFrame);
        if (this.draws.length === 0 || !grid) return;

        this.vao ??= gl.createVertexArray();
        gl.bindVertexArray(this.vao);
        gl.useProgram(this.program);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enableVertexAttribArray(this.attribPos);
        gl.enableVertexAttribArray(this.attribTc);
        gl.uniformMatrix4fv(this.uniforms.u_matrix, false, options.defaultProjectionData.mainMatrix as unknown as Float32List);
        gl.uniform1i(this.uniforms.u_tex, 0);
        gl.uniform1f(this.uniforms.u_opacity, this.opacity);
        gl.activeTexture(gl.TEXTURE0);

        const shifts = this.map ? worldShifts(grid.lon0, this.viewBounds(this.map)) : [0];
        for (const draw of this.draws) {
            const record = this.store.get(this.shownFrame, draw.tile);
            if (!record) continue;
            const mesh = this.meshes.get(gl, grid, draw.slot);
            if (!mesh || mesh.count === 0) continue;
            const u = goesTileUniforms(this.band, record.tile.grid);
            gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
            gl.vertexAttribPointer(this.attribPos, 2, gl.FLOAT, false, 16, 0);
            gl.vertexAttribPointer(this.attribTc, 2, gl.FLOAT, false, 16, 8);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
            gl.bindTexture(gl.TEXTURE_2D, record.texture);
            gl.uniform1f(this.uniforms.u_scale, u.scale);
            gl.uniform1f(this.uniforms.u_offset, u.offset);
            gl.uniform1ui(this.uniforms.u_fill, u.fill);
            gl.uniform3f(this.uniforms.u_map, draw.map.scale, draw.map.ox, draw.map.oy);
            for (const shift of shifts) {
                gl.uniform1f(this.uniforms.u_worldShift, shift);
                gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
            }
        }

        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    // --- public controls --------------------------------------------------------------------

    setSource(timestamp: string): this {
        if (timestamp === this.timestamp) return this;
        // The drawn frame stays pinned until the new one replaces it on screen.
        if (this.frame !== this.shownFrame) this.pipeline.setPinned(this.frame, false);
        this.timestamp = timestamp;
        this.pipeline.setPinned(this.frame, true);
        this.publishFootprint();
        this.refresh();
        return this;
    }

    /**
     * Switch satellite or sector: cancel the old one's work, forget its tiles first, and keep band, opacity and
     * the timeline position (the caller passes the new one's frame for the cursor).
     */
    setView(satellite: GoesSatellite, sector: GoesSectorId, timestamp: string): this {
        if (satellite === this.satellite && sector === this.sector) return this.setSource(timestamp);
        this.cancelRequests();
        const oldPrefix = `${this.frameKey}|`;
        this.pipeline.setPinned(this.frame, false);
        this.pipeline.setPinned(this.shownFrame, false);
        this.store.evictFrames(oldPrefix);
        this.pipeline.dropFrames(oldPrefix);
        this.satellite = satellite;
        this.sector = sector;
        this.timestamp = timestamp;
        this.level = null;
        this.wanted = [];
        this.draws = [];
        // The old sector's tiles are gone, so there is nothing to keep on screen.
        this.shownFrame = this.frame;
        this.pipeline.setPinned(this.frame, true);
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

    setColormap(colormap: Colormap | null): this {
        if (colormap !== this.colormap) { this.colormap = colormap; this.programDirty = true; this.map?.triggerRepaint(); }
        return this;
    }

    /** While playing, frames decode one level coarser. */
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

    /** The drawn frame's outline as a lon/lat ring (empty until its grid is known). */
    getSectorFootprint(): LonLat[] {
        return this.footprint;
    }

    /** GOES values are not sampled under the cursor yet (the tooltip skips GOES). */
    getRawValueAt(): null {
        return null;
    }

    refresh(): void {
        const map = this.map;
        if (!map || this.disposed) return;
        const record = getGoesFrame(this.frameKey, this.timestamp);
        const grid = record ? this.gridFor(this.frame) : null;
        if (!record || !grid) {
            this.rebuildDraws();
            this.publishStatus();
            map.triggerRepaint();
            return;
        }
        const bounds = this.viewBounds(map);
        const level = levelForView(map.getZoom(), bounds, grid, topLevel(this.band), {
            devicePixelRatio: window.devicePixelRatio, crisp: this.crisp, previous: this.level, bias: this.playing ? 1 : 0,
        });
        this.level = level;
        // A view that sees none of the sector requests nothing.
        // Playback asks only for tiles in view, the same set preloading loaded; the ring around them is for panning.
        const visible = level === null ? [] : viewportTiles(bounds, level, grid, 0);
        this.wanted = level === null || this.playing ? visible : viewportTiles(bounds, level, grid, 1);
        const sector = getGoesSector(this.sector);
        const previous = this.subs;
        const request = (tiles: GoesTileKey[], priority: number) => this.pipeline.request({
            frame: this.frame,
            source: (l) => sourceForLevel(this.band, sector, record, l),
            tiles,
            priority,
        }, { onTile: this.handleTile, onError: (_keys, message, retryable) => {
            this.lastError = message;
            this.publishStatus();
            this.options.onError?.(message, retryable);
        } });
        // The rows in view download first, and the frame is shown once they cover it; the ring arrives behind it.
        const inView = request(visible, GOES_PRIORITY.visible);
        this.subs = [inView, request(ringTiles(this.wanted, visible), GOES_PRIORITY.ring)];
        // New requests first, then cancel the old ones, so shared tiles never lose their consumer.
        for (const sub of previous) sub.cancel();
        this.watchVisible(this.timestamp, visible, [inView]);
        this.requestPrefetch();
        this.rebuildDraws();
        this.publishStatus();
        map.triggerRepaint();
    }

    dispose(): void {
        this.disposed = true;
        this.cancelRequests();
        this.unsubscribeEvict?.();
        this.pipeline.dropFrames(`${this.band.id}@`);
        this.store.clear();
        this.meshes.clear();
        goesLoadStore.clear(this.band.id);
        this.map = null;
    }

    /** Visible tiles on the GPU out of those wanted, for the panel's status line. */
    private publishStatus(): void {
        if (this.disposed || !getGoesFrame(this.frameKey, this.timestamp)) return;
        const id = this.band.id;
        if (!this.grids.has(this.frame)) {
            goesLoadStore.set(id, this.lastError
                ? { phase: 'error', message: this.lastError, timestamp: this.timestamp }
                : { phase: 'metadata', done: 0, total: 0, pendingBands: [], timestamp: this.timestamp, message: null });
            return;
        }
        const total = this.wanted.length;
        const done = this.wanted.filter((key) => this.store.has(this.frame, key)).length;
        const phase = done >= total ? 'ready' : this.lastError ? 'error' : 'decoding';
        if (phase === 'ready') this.lastError = null;
        goesLoadStore.set(id, { phase, done, total, pendingBands: [], timestamp: this.timestamp, message: phase === 'error' ? this.lastError : null });
    }

    // --- internals --------------------------------------------------------------------------

    /** A frame's pyramid grid: the sector's fixed one, or for a moving sector a metadata query (refreshes when it lands). */
    private gridFor(frame: string): PyramidGrid | null {
        const known = this.grids.get(frame);
        if (known) return known;
        const nominal = nominalGoesGrid(this.satellite, this.sector, this.band.nativeKm);
        if (nominal) {
            this.rememberGrid(frame, nominal);
            if (frame === this.frame) this.publishFootprint();
            return nominal;
        }
        if (this.gridLoads.has(frame)) return null;
        const timestamp = frame.slice(frame.indexOf('|') + 1);
        const record = getGoesFrame(this.frameKey, timestamp);
        if (!record) return null;
        const source = sourceForLevel(this.band, getGoesSector(this.sector), record, this.level ?? topLevel(this.band));
        this.gridLoads.add(frame);
        this.pipeline.meta(source).then((wire) => {
            this.gridLoads.delete(frame);
            this.rememberGrid(frame, pyramidFromWire(wire, source.shift));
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
        // An empty ring until the grid is known, so a switched sector never shows the old box.
        this.footprint = grid ? gridFootprint(grid) : [];
        this.options.onFootprint?.({ satellite: this.satellite, sector: this.sector, ring: this.footprint });
    }

    private viewBounds(map: MapLibreMap): LonLatBounds {
        const b = map.getBounds();
        return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    }

    private readonly handleTile = (tile: GoesPipelineTile): void => {
        if (this.disposed) return;
        this.learnGrid(tile.frame, pyramidFromWire(tile.grid, tile.shift));
        this.store.enqueue(tile);
        this.map?.triggerRepaint();
    };

    private requestPrefetch(): void {
        const map = this.map;
        if (!map || this.level === null) return;
        const grid = this.grids.get(this.frame);
        if (!grid) return;
        const wantedStamps = new Set(this.preloading
            ? this.prefetchTimestamps
            : this.prefetchTimestamps.slice(0, Math.max(0, this.options.prefetchFrames ?? 0)));
        for (const [timestamp, sub] of [...this.prefetchSubs]) {
            if (!wantedStamps.has(timestamp)) { sub.cancel(); this.prefetchSubs.delete(timestamp); this.prefetchSigs.delete(timestamp); }
        }
        // Other frames load one level coarser. Tiles are chosen on the current grid: right for CONUS,
        // and for a mesoscale box that moved it only costs a wasted prefetch.
        // A preload uses the level playback draws.
        const level = this.preloading ? this.level : Math.min(topLevel(this.band), this.level + 1);
        const tiles = viewportTiles(this.viewBounds(map), level, grid, 0);
        const sector = getGoesSector(this.sector);
        const sig = `${this.frameKey}|${level}|${JSON.stringify(tiles)}`;
        const frameKey = this.frameKey;
        for (const timestamp of wantedStamps) {
            if (timestamp === this.timestamp) continue;
            if (this.prefetchSigs.get(timestamp) === sig && this.prefetchSubs.has(timestamp)) continue;
            const record = getGoesFrame(frameKey, timestamp);
            if (!record) continue;
            this.prefetchSubs.get(timestamp)?.cancel();
            const sub = this.pipeline.request({
                frame: this.frameOf(timestamp), source: (l) => sourceForLevel(this.band, sector, record, l), tiles, priority: GOES_PRIORITY.prefetch,
            }, { onTile: this.handleTile });
            this.prefetchSubs.set(timestamp, sub);
            this.prefetchSigs.set(timestamp, sig);
            this.awaitingGpu.delete(timestamp);
            // A replaced or cancelled request is no longer in the map, so it never reports.
            void sub.settled.then(() => {
                if (this.disposed || !this.preloading || this.prefetchSubs.get(timestamp) !== sub || this.frameKey !== frameKey) return;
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
            const left = keys.filter((key) => !this.store.has(this.frameOf(timestamp), key) && Boolean(this.pipeline.get(this.frameOf(timestamp), key)?.data));
            if (left.length > 0) { this.awaitingGpu.set(timestamp, left); continue; }
            this.awaitingGpu.delete(timestamp);
            if (this.disposed) continue;
            if (timestamp === this.timestamp) { this.showTarget(); this.options.onFrameShown?.(timestamp, this.frameKey); }
            this.options.onFrameContent?.(timestamp, this.frameKey);
        }
    }

    /** Swap the drawn frame for the target, now that every tile it asked for is drawable. */
    private showTarget(): void {
        if (this.shownFrame === this.frame) return;
        this.pipeline.setPinned(this.shownFrame, false);
        this.shownFrame = this.frame;
        this.rebuildDraws();
        this.map?.triggerRepaint();
    }

    private cancelRequests(): void {
        for (const sub of this.subs) sub.cancel();
        this.subs = [];
        for (const sub of this.prefetchSubs.values()) sub.cancel();
        this.prefetchSubs.clear();
        this.prefetchSigs.clear();
        this.awaitingGpu.clear();
        this.events.cancelSettle();
    }

    private rebuildDraws(): void {
        const grid = this.grids.get(this.shownFrame);
        this.draws = grid ? planDraws(this.wanted, (key) => this.store.has(this.shownFrame, key), grid, topLevel(this.band)) : [];
    }

    /** Every texture and buffer died with the context: forget them and decode again (bytes come from the band cache). */
    private readonly handleContextRestored = (): void => {
        this.store.resetAfterContextLoss();
        this.pipeline.dropFrames(`${this.band.id}@`);
        this.meshes.clear();
        this.program = null;
        this.vao = null;
        this.programDirty = true;
        this.draws = [];
        this.events.contextLost = false;
        this.refresh();
    };

    private initializeProgram(gl: WebGL2RenderingContext): void {
        if (this.program) gl.deleteProgram(this.program);
        const program = linkGlProgram(gl, 'GOES layer', GOES_VERTEX_SHADER, goesFragmentShader(this.colormap), ['a_pos', 'a_tc']);
        this.program = program;
        this.attribPos = 0;
        this.attribTc = 1;
        this.uniforms = {};
        for (const name of ['u_matrix', 'u_map', 'u_worldShift', 'u_tex', 'u_scale', 'u_offset', 'u_fill', 'u_opacity']) {
            this.uniforms[name] = gl.getUniformLocation(program, name);
        }
        this.programDirty = false;
    }

    /** Create textures for tiles that arrived since the last frame. Returns true if any were uploaded. */
    private uploadPending(gl: WebGL2RenderingContext): boolean {
        const tiles = this.store.drainUploads();
        if (tiles.length === 0) return false;
        const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        let uploaded = false;
        for (const tile of tiles) {
            if (!tile.data) continue;
            const texture = gl.createTexture();
            if (!texture) continue;
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); // integer textures cannot filter
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, tile.width, tile.height, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array(tile.data));
            this.store.uploaded(tile, texture);
            this.pipeline.markUploaded(tile);
            uploaded = true;
            if (!this.announcedContent && tile.frame === this.frame) {
                this.announcedContent = true;
                this.options.onFirstContent?.();
            }
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        return uploaded;
    }
}
