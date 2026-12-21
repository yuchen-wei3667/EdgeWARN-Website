'use client';

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import { MRMS_TILE_SIZE } from '@/config/mrms';
import type { MrmsProduct } from '@edgewarn/web-utils/mrms';
import type { TileKey } from '@/utils/mrms/protocol';
import type { Colormap } from '@/types';
import type { LatLng } from './engine';
import {
    geometryFromWire, levelForView, maxLevel, nominalGeometry, pixelCol, pixelRow, planDraws, rectMercator, tileTexelAt, viewportTiles,
} from '../layers/mrms/mrmsGeometry';
import type { Draw, GridGeometry, LonLatBounds } from '../layers/mrms/mrmsGeometry';
import { MrmsGpuTileStore } from '../layers/mrms/MrmsGpuTileStore';
import { MRMS_PRIORITY } from '../layers/mrms/MrmsTilePipeline';
import type { MrmsTilePipeline, PipelineTile, Subscription } from '../layers/mrms/MrmsTilePipeline';
import { tileUniforms, valueOfCode } from '../layers/mrms/mrmsVisibility';
import { MRMS_VERTEX_SHADER, mrmsFragmentShader } from './mrmsShader';
import { linkGlProgram } from './glProgram';
import { ringTiles } from '@/utils/helpers/tiles';
import { isBlankTile } from '@/utils/mrms/tiling/types';
import { MapLayerEvents } from '../layers/tiles/layerEvents';

interface MrmsRawSample {
    value: number;
    /** True when the texel pools several source pixels with `max` (the tooltip says "max in area"). */
    pooled: boolean;
    level: number;
}

interface MrmsMapLibreLayerOptions {
    product: MrmsProduct;
    timestamp: string;
    colormap: Colormap | null;
    pipeline: MrmsTilePipeline;
    opacity?: number;
    crisp?: boolean;
    /** Phones decode heavy products one level coarser. */
    coarseHeavy?: boolean;
    /** Playback frames to decode ahead (0 on phones for heavy products). */
    prefetchFrames?: number;
    onFirstContent?: () => void;
    /** A frame (shown or preloaded) has every requested tile drawable. */
    onFrameContent?: (timestamp: string) => void;
    /** The layer now draws this frame. */
    onFrameShown?: (timestamp: string) => void;
    onError?: (message: string, retryable: boolean) => void;
    /** Delay before a camera move starts new decodes, while cached tiles keep drawing. */
    settleMs?: number;
}

/**
 * MapLibre custom layer drawing MRMS packed-integer tiles. Tiles arrive from the shared pipeline,
 * upload as R8UI/R16UI/R32UI textures, and the fragment shader does the lat/lon to mercator
 * reprojection, bilinear filtering and colour mapping. A missing tile is covered by its nearest ready
 * ancestor or descendants, so zooming never shows holes.
 */
export class MrmsMapLibreLayer implements CustomLayerInterface {
    id: string;
    type = 'custom' as const;
    renderingMode = '2d' as const;

    private readonly product: MrmsProduct;
    private readonly pipeline: MrmsTilePipeline;
    private timestamp: string;
    /** The frame being drawn. It stays on screen until `timestamp` is fully drawable, then they swap. */
    private shownTimestamp: string;
    private colormap: Colormap | null;
    private opacity: number;
    private crisp: boolean;
    private playing = false;
    private prefetchTimestamps: string[] = [];
    private readonly options: MrmsMapLibreLayerOptions;

    private map: MapLibreMap | null = null;
    private program: WebGLProgram | null = null;
    private programDirty = false;
    private uniforms: Record<string, WebGLUniformLocation | null> = {};
    private attribPos = 0;
    private vbo: WebGLBuffer | null = null;
    private vertexData = new Float32Array(0);
    private vboDirty = false;

    private readonly store = new MrmsGpuTileStore<WebGLTexture>();
    private level: number | null = null;
    private wanted: TileKey[] = [];
    private truthGrid: GridGeometry | null = null;
    private draws: Draw[] = [];
    private subs: Subscription[] = [];
    private readonly prefetchSubs = new Map<string, Subscription>();
    /** Level and tiles each prefetch was requested with, so an unchanged view does not re-request it. */
    private readonly prefetchSigs = new Map<string, string>();
    private preloading = false;
    /** Preloaded frames whose requests settled, with the tiles not yet drawable. Reported once none are left. */
    private readonly awaitingGpu = new Map<string, TileKey[]>();
    private unsubscribeEvict: (() => void) | null = null;
    private announcedContent = false;
    private readonly events = new MapLayerEvents({
        onSettled: () => this.refresh(),
        settleMs: () => this.options.settleMs ?? 150,
        onMove: () => this.rebuildDraws(),
        onContextRestored: () => this.handleContextRestored(),
    });
    private disposed = false;

    constructor(options: MrmsMapLibreLayerOptions) {
        this.options = options;
        this.product = options.product;
        this.timestamp = options.timestamp;
        this.shownTimestamp = options.timestamp;
        this.colormap = options.colormap;
        this.opacity = options.opacity ?? 0.85;
        this.crisp = options.crisp ?? false;
        this.pipeline = options.pipeline;
        this.id = `mrms-${options.product.id}`;
    }

    // --- MapLibre lifecycle -----------------------------------------------------------------

    onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
        this.map = map;
        this.disposed = false;
        this.events.contextLost = false;
        this.initializeProgram(gl);
        this.pipeline.setPinned(this.product.id, this.timestamp, true);
        this.unsubscribeEvict = this.pipeline.onEvict((tile) => {
            if (tile.product === this.product.id) {
                this.store.evict(tile); this.draws = []; this.vboDirty = true; this.map?.triggerRepaint();
                if (tile.pinned && !this.disposed && !this.events.contextLost) this.events.handleMove();
            }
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
            if (this.program) gl.deleteProgram(this.program);
            if (this.vbo) gl.deleteBuffer(this.vbo);
        }
        this.store.clear();
        this.pipeline.dropProduct(this.product.id);
        this.program = null;
        this.vbo = null;
        this.map = null;
    }

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
        if (this.disposed || this.events.contextLost) return;
        if (this.programDirty || !this.program) this.initializeProgram(gl);
        if (!this.program) return;

        for (const texture of this.store.takeDeletes()) gl.deleteTexture(texture);
        const uploaded = this.uploadPending(gl);
        if (uploaded) this.rebuildDraws();
        if (this.awaitingGpu.size > 0) this.reportDrawable();
        if (this.draws.length === 0 || !this.truthGrid) return;

        if (!this.vbo) { this.vbo = gl.createBuffer(); this.vboDirty = true; }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        if (this.vboDirty) { gl.bufferData(gl.ARRAY_BUFFER, this.vertexData, gl.DYNAMIC_DRAW); this.vboDirty = false; }

        const g = this.truthGrid;
        gl.useProgram(this.program);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enableVertexAttribArray(this.attribPos);
        gl.vertexAttribPointer(this.attribPos, 2, gl.FLOAT, false, 8, 0);
        gl.uniformMatrix4fv(this.uniforms.u_matrix, false, options.defaultProjectionData.mainMatrix as unknown as Float32List);
        gl.uniform1i(this.uniforms.u_tex, 0);
        gl.uniform1f(this.uniforms.u_opacity, this.opacity);
        gl.uniform4f(this.uniforms.u_grid, g.lon1, g.di, g.lat1, g.dj);
        gl.activeTexture(gl.TEXTURE0);

        this.draws.forEach((draw, index) => {
            const record = this.store.get(this.product.id, this.shownTimestamp, draw.tile);
            if (!record || isBlankTile(record.tile)) return;
            const u = tileUniforms(this.product, record.tile.grid, record.tile.base);
            const span = 2 ** draw.tile.level;
            gl.bindTexture(gl.TEXTURE_2D, record.texture);
            gl.uniform3f(this.uniforms.u_tile, draw.tile.tx * MRMS_TILE_SIZE * span, draw.tile.ty * MRMS_TILE_SIZE * span, span);
            gl.uniform1f(this.uniforms.u_scale, u.scale);
            gl.uniform1f(this.uniforms.u_offset, u.offset);
            gl.uniform1f(this.uniforms.u_base, u.base);
            gl.uniform1ui(this.uniforms.u_minCode, u.minCode);
            gl.uniform4ui(this.uniforms.u_hide, u.hide[0], u.hide[1], u.hide[2], u.hide[3]);
            gl.drawArrays(gl.TRIANGLE_STRIP, index * 4, 4);
        });

        gl.disableVertexAttribArray(this.attribPos);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    // --- public controls --------------------------------------------------------------------

    setSource(timestamp: string): this {
        if (timestamp === this.timestamp) return this;
        // The drawn frame stays pinned until the new one replaces it on screen.
        if (this.timestamp !== this.shownTimestamp) this.pipeline.setPinned(this.product.id, this.timestamp, false);
        this.timestamp = timestamp;
        this.pipeline.setPinned(this.product.id, timestamp, true);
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

    /** While playing, frames decode one level coarser so thirty frames fit the budget. */
    setPlaying(playing: boolean): this {
        if (playing !== this.playing) { this.playing = playing; this.refresh(); }
        return this;
    }

    /** Upcoming playback timestamps to decode at low priority (not for heavy products). */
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

    refresh(): void {
        const map = this.map;
        if (!map || this.disposed) return;
        const geometry = this.geometry();
        if (!geometry) return;
        const bounds = this.viewBounds(map);
        const bias = (this.playing ? 1 : 0) + (this.options.coarseHeavy && this.product.heavy ? 1 : 0);
        const level = levelForView(map.getZoom(), geometry, { devicePixelRatio: window.devicePixelRatio, crisp: this.crisp, previous: this.level, bias });
        this.level = level;
        // Playback asks only for tiles in view, the same set preloading loaded; the ring around them is for panning.
        const visible = viewportTiles(bounds, level, geometry, 0);
        this.wanted = this.playing ? visible : viewportTiles(bounds, level, geometry, 1);

        // Tiles the pipeline already holds (a re-entered frame) may need a texture in this layer.
        for (const key of this.wanted) {
            const tile = this.pipeline.get(this.product.id, this.timestamp, key);
            if (tile?.data && !this.store.has(this.product.id, this.timestamp, key)) this.store.enqueue(tile);
        }

        // New request first, then cancel the old one, so shared tiles never lose their consumer.
        const previous = this.subs;
        const request = (tiles: TileKey[], priority: number) => this.pipeline.request({
            product: this.product.id, timestamp: this.timestamp, tiles, pool: this.product.pool, sentinels: this.product.sentinels, priority,
        }, { onTile: this.handleTile, onError: (_keys, message, retryable) => this.options.onError?.(message, retryable) });
        const inView = request(visible, MRMS_PRIORITY.visible);
        this.subs = [inView, request(ringTiles(this.wanted, visible), MRMS_PRIORITY.ring)];
        for (const sub of previous) sub.cancel();
        // The frame is shown once the view is covered; the ring arrives behind it.
        this.watchVisible(this.timestamp, visible, [inView]);
        this.requestPrefetch();
        this.rebuildDraws();
        map.triggerRepaint();
    }

    /** Value under the cursor from the CPU copy of the current frame. Never starts a decode. */
    getRawValueAt(latlng: LatLng): MrmsRawSample | null {
        const g = this.truthGrid ?? this.geometry();
        if (!g) return null;
        const lon = latlng.lng;
        const col = pixelCol(lon, g), row = pixelRow(latlng.lat, g);
        if (col < -0.5 || col >= g.ni - 0.5 || row < -0.5 || row >= g.nj - 0.5) return null;
        const top = maxLevel(g);
        const order = [this.level ?? 0, ...Array.from({ length: top + 1 }, (_, l) => l)];
        for (const level of order) {
            const span = MRMS_TILE_SIZE * 2 ** level;
            const key: TileKey = { level, tx: Math.floor((col + 0.5) / span), ty: Math.floor((row + 0.5) / span) };
            const tile = this.pipeline.get(this.product.id, this.shownTimestamp, key);
            if (!tile?.data) continue;
            const { i, j, inside } = tileTexelAt(key, g, lon, latlng.lat);
            if (!inside) continue;
            if (isBlankTile(tile)) return null;
            const index = (j + 1) * tile.width + (i + 1);
            const codes = tile.codeBits === 8 ? new Uint8Array(tile.data) : tile.codeBits === 16 ? new Uint16Array(tile.data) : new Uint32Array(tile.data);
            const value = valueOfCode(codes[index], tile.grid, tile.base, this.product.displayScale);
            return value === null ? null : { value, pooled: level > 0 && this.product.pool === 'max', level };
        }
        return null;
    }

    dispose(): void {
        this.disposed = true;
        this.cancelRequests();
        this.unsubscribeEvict?.();
        this.pipeline.dropProduct(this.product.id);
        this.store.clear();
        this.map = null;
    }

    // --- internals --------------------------------------------------------------------------

    private geometry(): GridGeometry | null {
        if (this.truthGrid) return this.truthGrid;
        const nominal = this.product.grid;
        return nominal ? nominalGeometry(nominal.ni, nominal.nj, nominal.di) : null;
    }

    private gridFromResident(): GridGeometry | null {
        for (const key of this.wanted) {
            const tile = this.pipeline.get(this.product.id, this.timestamp, key);
            if (tile) return geometryFromWire(tile.grid);
        }
        return null;
    }

    private viewBounds(map: MapLibreMap): LonLatBounds {
        const b = map.getBounds();
        return { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
    }

    private readonly handleTile = (tile: PipelineTile): void => {
        if (this.disposed) return;
        // The file's own grid is the truth; the catalog's is only used to choose tiles before it arrives.
        if (tile.timestamp === this.shownTimestamp) this.truthGrid = geometryFromWire(tile.grid);
        this.store.enqueue(tile);
        this.map?.triggerRepaint();
    };

    private requestPrefetch(): void {
        if (!this.map || this.level === null || this.product.heavy) return;
        const geometry = this.geometry();
        if (!geometry) return;
        const wantedStamps = new Set(this.preloading
            ? this.prefetchTimestamps
            : this.prefetchTimestamps.slice(0, Math.max(0, this.options.prefetchFrames ?? 0)));
        for (const [timestamp, sub] of [...this.prefetchSubs]) {
            if (!wantedStamps.has(timestamp)) { sub.cancel(); this.prefetchSubs.delete(timestamp); this.prefetchSigs.delete(timestamp); }
        }
        // Upcoming frames render one level coarser; a preload uses the level playback draws.
        const level = this.preloading ? this.level : Math.min(maxLevel(geometry), this.level + 1);
        const tiles = viewportTiles(this.viewBounds(this.map), level, geometry, 0);
        const sig = `${level}|${JSON.stringify(tiles)}`;
        for (const timestamp of wantedStamps) {
            if (timestamp === this.timestamp) continue;
            if (this.prefetchSigs.get(timestamp) === sig && this.prefetchSubs.has(timestamp)) continue;
            this.prefetchSubs.get(timestamp)?.cancel();
            const sub = this.pipeline.request({
                product: this.product.id, timestamp, tiles, pool: this.product.pool, sentinels: this.product.sentinels, priority: MRMS_PRIORITY.prefetch,
            }, { onTile: (tile) => { this.store.enqueue(tile); this.map?.triggerRepaint(); } });
            this.prefetchSubs.set(timestamp, sub);
            this.prefetchSigs.set(timestamp, sig);
            this.awaitingGpu.delete(timestamp);
            // A replaced or cancelled request is no longer in the map, so it never reports.
            void sub.settled.then(() => {
                if (this.disposed || !this.preloading || this.prefetchSubs.get(timestamp) !== sub) return;
                this.awaitingGpu.set(timestamp, tiles);
                this.reportDrawable();
                this.map?.triggerRepaint();
            });
        }
    }



    /** Report the shown frame once every tile it asked for is drawable, so playback can step on. */
    private watchVisible(timestamp: string, keys: readonly TileKey[], subs: readonly Subscription[]): void {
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
            const left = keys.filter((key) => !this.store.has(this.product.id, timestamp, key) && Boolean(this.pipeline.get(this.product.id, timestamp, key)?.data));
            if (left.length > 0) { this.awaitingGpu.set(timestamp, left); continue; }
            this.awaitingGpu.delete(timestamp);
            if (this.disposed) continue;
            if (timestamp === this.timestamp) { this.showTarget(); this.options.onFrameShown?.(timestamp); }
            this.options.onFrameContent?.(timestamp);
        }
    }

    /** Swap the drawn frame for the target, now that every tile it asked for is drawable. */
    private showTarget(): void {
        if (this.shownTimestamp === this.timestamp) return;
        this.pipeline.setPinned(this.product.id, this.shownTimestamp, false);
        this.shownTimestamp = this.timestamp;
        this.truthGrid = this.gridFromResident() ?? this.truthGrid;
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
        const g = this.truthGrid ?? this.geometry();
        if (!g) return;
        this.draws = planDraws(this.wanted, (key) => this.store.has(this.product.id, this.shownTimestamp, key), g);
        const data = new Float32Array(this.draws.length * 8);
        this.draws.forEach((draw, index) => data.set(rectMercator(draw.rect, g), index * 8));
        this.vertexData = data;
        this.vboDirty = true;
    }

    /** Every texture died with the context: forget them and decode again (files come from GzCache). */
    private readonly handleContextRestored = (): void => {
        const lost = this.store.resetAfterContextLoss();
        for (const frame of new Set(lost.map((t) => t.timestamp))) this.pipeline.dropFrame(this.product.id, frame);
        this.program = null;
        this.vbo = null;
        this.programDirty = true;
        this.draws = [];
        this.events.contextLost = false;
        this.refresh();
    };

    private initializeProgram(gl: WebGL2RenderingContext): void {
        if (this.program) gl.deleteProgram(this.program);
        const program = linkGlProgram(gl, 'MRMS layer', MRMS_VERTEX_SHADER, mrmsFragmentShader(this.colormap, { interpolate: this.product.interpolate }));
        this.program = program;
        this.attribPos = gl.getAttribLocation(program, 'a_pos');
        this.uniforms = {};
        for (const name of ['u_matrix', 'u_tex', 'u_opacity', 'u_grid', 'u_tile', 'u_scale', 'u_offset', 'u_base', 'u_minCode', 'u_hide']) {
            this.uniforms[name] = gl.getUniformLocation(program, name);
        }
        this.programDirty = false;
    }

    /** Create textures for tiles that arrived since the last frame. Returns true if any were uploaded. */
    private uploadPending(gl: WebGL2RenderingContext): boolean {
        const tiles = this.store.drainUploads();
        if (tiles.length === 0) return false;
        const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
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
            const [internal, type, view] = tile.codeBits === 8
                ? [gl.R8UI, gl.UNSIGNED_BYTE, new Uint8Array(tile.data)] as const
                : tile.codeBits === 16
                    ? [gl.R16UI, gl.UNSIGNED_SHORT, new Uint16Array(tile.data)] as const
                    : [gl.R32UI, gl.UNSIGNED_INT, new Uint32Array(tile.data)] as const;
            gl.texImage2D(gl.TEXTURE_2D, 0, internal, tile.width, tile.height, 0, gl.RED_INTEGER, type, view);
            this.store.uploaded(tile, texture);
            this.pipeline.markUploaded(tile);
            uploaded = true;
            if (!this.announcedContent && tile.timestamp === this.timestamp) {
                this.announcedContent = true;
                this.options.onFirstContent?.();
            }
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        return uploaded;
    }
}
