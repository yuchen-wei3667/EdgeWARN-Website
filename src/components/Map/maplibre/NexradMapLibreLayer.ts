'use client';

import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap } from '@/types';
import { createColormapTextureData } from '@edgewarn/web-utils/colormap';
import type { CutField, SiteLocation } from '@edgewarn/web-utils/nexrad';
import { NexradGpuFrameStore } from '../layers/nexrad/NexradGpuFrameStore';
import { motionAlongBeam } from '@/utils/nexrad/velocity';
import { beamHeightMeters, locateGate, maxRangeMeters, mercatorY, radarQuad, codeToValue } from '@edgewarn/web-utils/nexrad';
import { NEXRAD_FRAGMENT_SHADER, NEXRAD_LUT_SIDE, NEXRAD_VERTEX_SHADER } from './nexradShader';
import { linkGlProgram } from './glProgram';
import { MapLayerEvents } from '../layers/tiles/layerEvents';

const COLORMAP_SIZE = 256;
const RAD = Math.PI / 180;
/** Below any value a product can take. */
const NO_FLOOR = -1e9;

interface Handle { tex: WebGLTexture; lut: WebGLTexture }

interface NexradFrameInfo { key: string; revision: number; provisional: boolean; elevationId: number }

interface NexradReadout {
    value: number;
    code: number;
    slantMeters: number;
    groundMeters: number;
    beamHeightMeters: number;
    elevation: number;
    scanTimeMs: number;
    key: string;
    provisional: boolean;
}

interface NexradMapLibreLayerOptions {
    site: SiteLocation;
    budgetBytes: number;
    colormap: Colormap | null;
    valueRange: [number, number];
    /** Colour for range-folded gates (velocity), or null to hide them. */
    foldColor?: readonly [number, number, number] | null;
    /** The product has values on both sides of zero, so what is below its scale is drawn in the lowest colour. */
    signed?: boolean;
    opacity?: number;
    /** A frame (or a newer revision of it) is on the GPU and drawable. */
    onFrameContent?: (info: NexradFrameInfo) => void;
    /** The layer now draws this frame revision. */
    onFrameShown?: (info: NexradFrameInfo) => void;
    /** Evicted from the GPU budget. */
    onEvict?: (keys: string[]) => void;
    /** A retained frame reached its six-hour expiry and may need reloading. */
    onExpire?: () => void;
    /** The GL context was lost and came back: all frames are gone. */
    onReset?: () => void;
}

interface Pending { key: string; elevationId: number; revision: number; provisional: boolean; field: CutField }

/**
 * MapLibre custom layer drawing NEXRAD polar cuts. Each frame is the file's raw codes in an integer texture plus a
 * 60x60 azimuth table; one quad covers the radar's range and the fragment shader maps every pixel to (row, gate).
 * The frame on screen stays until the target frame is drawable, and an S to D revision swaps in one step.
 */
export class NexradMapLibreLayer implements CustomLayerInterface {
    id = 'nexrad-native';
    type = 'custom' as const;
    renderingMode = '2d' as const;

    private readonly options: NexradMapLibreLayerOptions;
    private map: MapLibreMap | null = null;
    private gl: WebGL2RenderingContext | null = null;
    private program: WebGLProgram | null = null;
    private uniforms: Record<string, WebGLUniformLocation | null> = {};
    private vao: WebGLVertexArrayObject | null = null;
    private vbo: WebGLBuffer | null = null;
    private ibo: WebGLBuffer | null = null;
    private cmap: WebGLTexture | null = null;
    /** For reading single gates back (`readCode`). */
    private readFramebuffer: WebGLFramebuffer | null = null;
    private cmapDirty = true;
    private colormap: Colormap | null;
    private valueRange: [number, number];
    private foldColor: readonly [number, number, number] | null;
    private signed: boolean;
    /** Storm motion toward the east and north (m/s) taken off the velocity; null for every product but storm-relative. */
    private motion: readonly [number, number] | null = null;
    private opacity: number;
    private readonly store: NexradGpuFrameStore<Handle>;
    private pending: Pending[] = [];
    /** The cut being received, drawn over the previous frame while it arrives (partial sweep). */
    private pendingPartial: { key: string; field: CutField } | null = null;
    private partial: { key: string; handle: Handle; field: Omit<CutField, 'data' | 'azimuths' | 'azimuthLut'> } | null = null;
    private targetKey: string | null = null;
    private shownKey: string | null = null;
    private shownRevision = -1;
    private quadKey = '';
    private readonly events = new MapLayerEvents({ onContextRestored: () => this.handleContextRestored() });
    private disposed = false;

    constructor(options: NexradMapLibreLayerOptions) {
        this.options = options;
        this.colormap = options.colormap;
        this.valueRange = options.valueRange;
        this.foldColor = options.foldColor ?? null;
        this.signed = options.signed ?? false;
        this.opacity = options.opacity ?? 0.75;
        this.store = new NexradGpuFrameStore<Handle>({
            budgetBytes: options.budgetBytes,
            onExpire: key => {
                if (this.shownKey === key) this.shownKey = null;
                this.options.onEvict?.([key]);
                this.options.onExpire?.();
                this.map?.triggerRepaint();
            },
            uploader: { upload: (field) => this.uploadField(field), release: (handle) => this.releaseHandle(handle) },
        });
    }

    // --- MapLibre lifecycle ------------------------------------------------------------------

    onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
        this.map = map;
        this.gl = gl;
        this.disposed = false;
        this.events.contextLost = false;
        this.initializeProgram(gl);
        this.events.attach(map);
    }

    onRemove(map: MapLibreMap, gl: WebGL2RenderingContext): void {
        this.events.detach(map);
        this.disposed = true;
        if (!this.events.contextLost) {
            this.store.clear();
            this.dropPartial();
            if (this.program) gl.deleteProgram(this.program);
            if (this.vao) gl.deleteVertexArray(this.vao);
            if (this.vbo) gl.deleteBuffer(this.vbo);
            if (this.ibo) gl.deleteBuffer(this.ibo);
            if (this.cmap) gl.deleteTexture(this.cmap);
            if (this.readFramebuffer) gl.deleteFramebuffer(this.readFramebuffer);
        }
        this.pending = [];
        this.program = this.vao = this.vbo = this.ibo = this.cmap = this.readFramebuffer = null;
        this.shownKey = null;
        this.gl = null;
        this.map = null;
    }

    private handleContextRestored = () => {
        // Every texture died with the context. Drop the bookkeeping without releasing, and ask for the frames again.
        this.store.clear();
        this.partial = null;
        this.pendingPartial = null;
        this.program = this.vao = this.vbo = this.ibo = this.cmap = this.readFramebuffer = null;
        this.pending = [];
        this.shownKey = null;
        this.shownRevision = -1;
        this.quadKey = '';
        this.cmapDirty = true;
        this.events.contextLost = false;
        this.options.onReset?.();
        this.map?.triggerRepaint();
    };

    render(gl: WebGL2RenderingContext, input: CustomRenderMethodInput): void {
        if (this.disposed || this.events.contextLost) return;
        if (!this.program) this.initializeProgram(gl);
        if (!this.program) return;
        this.flushPending(gl);
        this.swapIfReady();
        const frame = this.shownKey ? this.store.peek(this.shownKey) : undefined;
        const overlay = this.partial && this.partial.key === this.targetKey && this.partial.key !== this.shownKey ? this.partial : null;
        if (!frame && !overlay) return;

        this.vao ??= gl.createVertexArray();
        gl.bindVertexArray(this.vao);
        this.ensureColormapTexture(gl);
        gl.useProgram(this.program);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniformMatrix4fv(this.uniforms.u_matrix, false, input.defaultProjectionData.mainMatrix as unknown as Float32List);
        gl.uniform2f(this.uniforms.u_siteRad, this.options.site.lon * RAD, this.options.site.lat * RAD);
        gl.uniform1f(this.uniforms.u_siteMercY, mercatorY(this.options.site.lat));
        gl.uniform2f(this.uniforms.u_range, this.valueRange[0], this.valueRange[1]);
        gl.uniform1f(this.uniforms.u_floor, this.signed ? NO_FLOOR : this.valueRange[0]);
        gl.uniform2f(this.uniforms.u_motion, this.motion?.[0] ?? 0, this.motion?.[1] ?? 0);
        const fold = this.foldColor;
        gl.uniform4f(this.uniforms.u_fold, fold?.[0] ?? 0, fold?.[1] ?? 0, fold?.[2] ?? 0, fold ? 1 : 0);
        gl.uniform1f(this.uniforms.u_opacity, this.opacity);
        if (frame) this.drawField(gl, frame.handle, frame.field, -1);
        // The previous frame stays under the new cut; the sweep edge marks where the radar is now.
        if (overlay) this.drawField(gl, overlay.handle, overlay.field, overlay.field.sweepAzimuth);

        gl.bindVertexArray(null);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    private drawField(gl: WebGL2RenderingContext, handle: Handle, f: Omit<CutField, 'data' | 'azimuths' | 'azimuthLut'>, edge: number) {
        this.ensureQuad(gl, f);
        gl.uniform1f(this.uniforms.u_elev, f.elevation * RAD);
        gl.uniform3f(this.uniforms.u_gates, f.firstGateMeters, f.gateSpacingMeters, f.gates);
        gl.uniform2f(this.uniforms.u_scaleOffset, f.scale, f.offset);
        gl.uniform1f(this.uniforms.u_edge, edge);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, handle.tex);
        gl.uniform1i(this.uniforms.u_tex, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, handle.lut);
        gl.uniform1i(this.uniforms.u_lut, 1);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.cmap);
        gl.uniform1i(this.uniforms.u_cmap, 2);
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }

    // --- public controls ----------------------------------------------------------------------

    /** A decoded revision from the pipeline. Uploaded on the next render. */
    receive(key: string, elevationId: number, revision: number, provisional: boolean, field: CutField): void {
        if (this.disposed) return;
        this.pending.push({ key, elevationId, revision, provisional, field });
        this.map?.triggerRepaint();
    }

    /** What has arrived of the cut being received for `key`. Drawn over the previous frame until the frame itself lands. */
    receivePartial(key: string, field: CutField): void {
        if (this.disposed) return;
        this.pendingPartial = { key, field };
        this.map?.triggerRepaint();
    }

    /** The frame the timeline wants. The previous frame stays on screen until this one is drawable. */
    setTarget(key: string | null): this {
        if (key === this.targetKey) return this;
        this.targetKey = key;
        if (this.partial && this.partial.key !== key) this.dropPartial();
        if (this.pendingPartial && this.pendingPartial.key !== key) this.pendingPartial = null;
        this.store.holdCpu(key ? [key] : []);
        this.map?.triggerRepaint();
        return this;
    }

    /** Frames that must not be evicted (shown, next to show). */
    pin(keys: Iterable<string>): this {
        const set = new Set(keys);
        if (this.shownKey) set.add(this.shownKey);
        this.store.pin(set);
        return this;
    }

    has(key: string): NexradFrameInfo | null {
        const frame = this.store.peek(key);
        return frame ? { key, revision: frame.revision, provisional: frame.provisional, elevationId: frame.elevationId } : null;
    }

    get gpuBytes(): number {
        return this.store.bytes;
    }
    get frameKeys(): string[] {
        return this.store.keys();
    }
    get shown(): string | null {
        return this.shownKey;
    }

    /** Take the frame off the map (its product is no longer the chosen one). It stays in the GPU cache, so going back is instant. */
    hideFrame(): this {
        this.pending = [];
        this.pendingPartial = null;
        this.dropPartial();
        this.shownKey = null;
        this.shownRevision = -1;
        this.targetKey = null;
        this.store.setShown(null);
        this.map?.triggerRepaint();
        return this;
    }

    /**
     * Another product or tilt was chosen. Its frames still in the cache are announced again, and marked as used so the
     * byte budget drops the frames of the one left behind first.
     */
    reuseFrames(isWanted: (key: string) => boolean): this {
        for (const key of this.store.keys().filter(isWanted)) {
            this.store.get(key);
            const info = this.has(key);
            if (info) this.options.onFrameContent?.(info);
        }
        return this;
    }

    /** The storm motion to take off the velocity, or null to draw it as it is. Only a uniform changes: no frame is read again. */
    setMotion(motion: readonly [number, number] | null): this {
        if (motion?.[0] === this.motion?.[0] && motion?.[1] === this.motion?.[1]) return this;
        this.motion = motion;
        this.map?.triggerRepaint();
        return this;
    }

    setOpacity(opacity: number): this {
        if (opacity !== this.opacity) { this.opacity = opacity; this.map?.triggerRepaint(); }
        return this;
    }

    setColormap(colormap: Colormap | null, valueRange: [number, number], foldColor: readonly [number, number, number] | null, signed = false): this {
        this.colormap = colormap;
        this.valueRange = valueRange;
        this.foldColor = foldColor;
        this.signed = signed;
        this.cmapDirty = true;
        this.map?.triggerRepaint();
        return this;
    }

    /** Geometry and timing of the frame on screen. */
    shownMeta(): { key: string; elevation: number; scanTimeMs: number; provisional: boolean; revision: number; elevationId: number } | null {
        const frame = this.shownKey ? this.store.peek(this.shownKey) : undefined;
        return frame
            ? { key: frame.key, elevation: frame.field.elevation, scanTimeMs: frame.field.scanTimeMs, provisional: frame.provisional, revision: frame.revision, elevationId: frame.elevationId }
            : null;
    }

    /** Value under a point of the frame on screen, from its CPU copy or, for a frame that has none any more, its texture. */
    getValueAt(lat: number, lon: number): NexradReadout | null {
        const frame = this.shownKey ? this.store.peek(this.shownKey) : undefined;
        if (!frame) return null;
        const f = frame.field;
        const hit = locateGate({ ...f, azimuthLut: frame.radials.azimuthLut }, this.options.site, lat, lon);
        if (!hit) return null;
        const code = frame.cpu ? frame.cpu.data[hit.row * f.gates + hit.gate] : this.readCode(frame.handle.tex, hit.gate, hit.row);
        if (code === null) return null;
        const measured = codeToValue(code, f.scale, f.offset);
        if (measured === null) return null;
        const value = this.motion ? measured - motionAlongBeam(this.motion, frame.radials.azimuths[hit.row], f.elevation) : measured;
        if (!this.signed && value <= this.valueRange[0]) return null;
        return {
            value, code, slantMeters: hit.slantMeters, groundMeters: hit.groundMeters,
            beamHeightMeters: beamHeightMeters(hit.slantMeters, f.elevation, this.options.site.elevationMeters ?? 0),
            elevation: f.elevation, scanTimeMs: f.scanTimeMs, key: frame.key, provisional: frame.provisional,
        };
    }

    // --- internals ------------------------------------------------------------------------------

    /** One gate's code read back from a frame's texture. */
    private readCode(tex: WebGLTexture, gate: number, row: number): number | null {
        const gl = this.gl;
        if (!gl || this.events.contextLost) return null;
        const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        this.readFramebuffer ??= gl.createFramebuffer();
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.readFramebuffer);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        const pixel = new Uint32Array(4);
        const readable = gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        if (readable) gl.readPixels(gate, row, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_INT, pixel);
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
        return readable ? pixel[0] : null;
    }

    private flushPending(gl: WebGL2RenderingContext) {
        if (!this.pending.length) { this.flushPartial(gl); return; }
        const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        const batch = this.pending;
        this.pending = [];
        const evicted: string[] = [];
        for (const p of batch) {
            const result = this.store.put(p.key, p.elevationId, p.revision, p.provisional, p.field);
            if (!result.accepted) continue;
            // The cut itself has landed: the partial overlay for it is no longer needed.
            if (this.partial?.key === p.key) this.dropPartial();
            if (this.pendingPartial?.key === p.key) this.pendingPartial = null;
            evicted.push(...result.evicted);
            // The shown frame's own revision (S to D) is replaced in place by `put`; announce it now.
            if (p.key === this.shownKey) this.announceShown(p.key);
            this.options.onFrameContent?.({ key: p.key, revision: p.revision, provisional: p.provisional, elevationId: p.elevationId });
        }
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        this.flushPartial(gl);
        if (evicted.length) {
            if (this.shownKey && evicted.includes(this.shownKey)) this.shownKey = null;
            this.options.onEvict?.(evicted);
        }
    }

    private flushPartial(gl: WebGL2RenderingContext) {
        const next = this.pendingPartial;
        if (!next) return;
        this.pendingPartial = null;
        if (next.key !== this.targetKey || this.store.peek(next.key)) return;
        const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        const handle = this.uploadField(next.field);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        this.dropPartial();
        const { data, azimuths, azimuthLut, ...meta } = next.field;
        void data; void azimuths; void azimuthLut;
        this.partial = { key: next.key, handle, field: meta };
    }

    private dropPartial() {
        if (this.partial) this.releaseHandle(this.partial.handle);
        this.partial = null;
    }

    private swapIfReady() {
        if (this.targetKey && this.targetKey !== this.shownKey && this.store.peek(this.targetKey)) {
            this.shownKey = this.targetKey;
            this.store.setShown(this.shownKey);
            this.announceShown(this.shownKey);
            this.map?.triggerRepaint();
        } else if (!this.shownKey && this.targetKey) {
            // nothing drawable yet
        }
    }

    private announceShown(key: string) {
        const frame = this.store.peek(key);
        if (!frame) return;
        this.shownRevision = frame.revision;
        this.options.onFrameShown?.({ key, revision: frame.revision, provisional: frame.provisional, elevationId: frame.elevationId });
    }

    private uploadField(field: CutField): Handle {
        const gl = this.gl!;
        const make = (internal: number, format: number, type: number, width: number, height: number, data: ArrayBufferView) => {
            const tex = gl.createTexture()!;
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
            return tex;
        };
        const wide = field.wordSize === 16;
        const tex = make(wide ? gl.R16UI : gl.R8UI, gl.RED_INTEGER, wide ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, field.gates, field.rows, field.data);
        // The azimuth table has 3600 entries; pad to a 60 x 60 square so it fits any max texture size.
        const padded = new Uint16Array(NEXRAD_LUT_SIDE * NEXRAD_LUT_SIDE);
        padded.set(field.azimuthLut);
        const lut = make(gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, NEXRAD_LUT_SIDE, NEXRAD_LUT_SIDE, padded);
        gl.bindTexture(gl.TEXTURE_2D, null);
        return { tex, lut };
    }

    private releaseHandle(handle: Handle) {
        if (this.events.contextLost || !this.gl) return;
        this.gl.deleteTexture(handle.tex);
        this.gl.deleteTexture(handle.lut);
    }

    private ensureQuad(gl: WebGL2RenderingContext, field: Pick<CutField, 'gates' | 'firstGateMeters' | 'gateSpacingMeters'>) {
        const range = maxRangeMeters(field);
        const key = `${Math.round(range)}`;
        if (!this.vbo) {
            this.vbo = gl.createBuffer();
            this.ibo = gl.createBuffer();
            this.quadKey = '';
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
        if (key !== this.quadKey) {
            const quad = radarQuad(this.options.site, range);
            gl.bufferData(gl.ARRAY_BUFFER, quad.vertices, gl.DYNAMIC_DRAW);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quad.indices, gl.STATIC_DRAW);
            this.quadKey = key;
        }
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    }

    private ensureColormapTexture(gl: WebGL2RenderingContext) {
        if (!this.cmap) { this.cmap = gl.createTexture(); this.cmapDirty = true; }
        if (!this.cmapDirty) return;
        const data = this.colormap
            ? createColormapTextureData(this.colormap, this.valueRange, COLORMAP_SIZE)
            : new Uint8Array(COLORMAP_SIZE * 4).map((_, i) => (i % 4 === 3 ? 255 : Math.round((Math.floor(i / 4) / (COLORMAP_SIZE - 1)) * 255)));
        gl.bindTexture(gl.TEXTURE_2D, this.cmap);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, COLORMAP_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
        this.cmapDirty = false;
    }

    private initializeProgram(gl: WebGL2RenderingContext): void {
        const program = linkGlProgram(gl, 'NEXRAD layer', NEXRAD_VERTEX_SHADER, NEXRAD_FRAGMENT_SHADER, ['a_pos', 'a_local']);
        this.program = program;
        this.uniforms = {};
        for (const name of ['u_matrix', 'u_tex', 'u_lut', 'u_cmap', 'u_siteRad', 'u_siteMercY', 'u_elev', 'u_gates', 'u_scaleOffset', 'u_range', 'u_floor', 'u_motion','u_fold', 'u_opacity', 'u_edge']) {
            this.uniforms[name] = gl.getUniformLocation(program, name);
        }
    }
}
