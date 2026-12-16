import { groundRangeAndBearing, type SiteLocation } from '@edgewarn/web-utils/nexrad';
import type { Sweep } from '@edgewarn/web-utils/nexrad';
import type { FieldScale } from './volumeColor';
import { linkProgram, setCommonUniforms, setupTexture, uploadRamp, type DrawParams } from './volumeRenderer';
import { POLAR_AZIMUTH_BINS, POLAR_GEO_SIZE, POLAR_MAX_SWEEPS, polarFragmentShader } from './volumeShader';

/** Edges of the 3D box in degrees. */
export interface PolarBox { west: number; south: number; east: number; north: number }

/** What the polar view draws: the station, the box, and the sweeps exactly as decoded. */
export interface PreparedPolar {
    site: SiteLocation;
    box: PolarBox;
    sizeKm: { x: number; y: number };
    field: ReadonlyArray<Sweep>;
    /** Reflectivity under a dual-pol field. Null when the field is reflectivity itself. */
    refl: ReadonlyArray<Sweep> | null;
}

const UNIFORMS = [
    'u_invViewProj', 'u_half', 'u_stretch', 'u_km', 'u_step', 'u_ref', 'u_cell', 'u_ramp', 'u_reflRamp', 'u_fieldRange', 'u_reflRange',
    'u_hide', 'u_look', 'u_dual', 'u_gate', 'u_bg', 'u_land', 'u_slices', 'u_shell', 'u_shellAlpha',
    'u_siteKm', 'u_geo',
    'u_n0', 'u_maxG0', 'u_geomA0', 'u_geomB0', 'u_data0', 'u_az0', 'u_n1', 'u_maxG1', 'u_geomA1', 'u_geomB1', 'u_data1', 'u_az1',
] as const;

const RAD = Math.PI / 180;
/** Steps along the longest ray through the box. The fragment cost is steps x pixels, so this is the main speed knob. */
const STEPS_ACROSS = 110;
const MIN_STEP_KM = 0.5;
/** Spacing the surface normals of the shell look are measured over, as a share of the longest side. */
const NORMAL_SPAN = 1 / 140;

/** One moment's textures: the gates of every elevation (one array layer each) and each elevation's azimuth table. */
interface MomentTextures {
    data: WebGLTexture;
    az: WebGLTexture;
    allocated: string;
    azAllocated: string;
}

/**
 * Draws a volume straight from the polar sweeps with one full-screen ray-march. Each sweep keeps its own gate
 * spacing and rows; the shader turns a point in the box into (range, bearing), picks the gate, and blends the
 * two elevations around the point's height. Nothing is gridded on the CPU.
 */
export class PolarVolumeRenderer {
    readonly gl: WebGL2RenderingContext;
    private program: WebGLProgram;
    private uniforms = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
    private moments: [MomentTextures, MomentTextures];
    private geo: WebGLTexture;
    private geoKey = '';
    private ramp: WebGLTexture;
    private reflRamp: WebGLTexture;
    private vao: WebGLVertexArrayObject;
    private current: PreparedPolar | null = null;
    private fieldScale: FieldScale | null = null;
    private reflScale: FieldScale | null = null;
    private canvas: HTMLCanvasElement;

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
        if (!gl) throw new Error('WebGL 2 is not available');
        this.gl = gl;
        this.program = linkProgram(gl, polarFragmentShader);
        for (const name of UNIFORMS) this.uniforms[name] = gl.getUniformLocation(this.program, name);
        this.vao = gl.createVertexArray()!;
        const moment = (): MomentTextures => ({ data: gl.createTexture()!, az: gl.createTexture()!, allocated: '', azAllocated: '' });
        this.moments = [moment(), moment()];
        this.geo = gl.createTexture()!;
        this.ramp = gl.createTexture()!;
        this.reflRamp = gl.createTexture()!;
    }

    get hasData(): boolean { return this.current !== null; }

    /** Uploads the sweeps and the two colour ramps. */
    upload(volume: PreparedPolar, fieldScale: FieldScale, reflScale: FieldScale): void {
        const gl = this.gl;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        this.putMoment(this.moments[0], volume.field);
        if (volume.refl) this.putMoment(this.moments[1], volume.refl);
        this.putGeo(volume);
        uploadRamp(gl, this.ramp, fieldScale);
        uploadRamp(gl, this.reflRamp, reflScale);
        this.current = volume;
        this.fieldScale = fieldScale;
        this.reflScale = reflScale;
    }

    /**
     * Ground range and bearing from the station to each cell of the box floor, in double precision. Geometry only: no
     * radar value is gridded. It saves the shader its trigonometry at every step of every ray, and is rebuilt only when
     * the box or station changes.
     */
    private putGeo(volume: PreparedPolar): void {
        const { site, box } = volume;
        const key = `${site.lat},${site.lon},${box.west},${box.south},${box.east},${box.north}`;
        if (key === this.geoKey) return;
        const gl = this.gl;
        const n = POLAR_GEO_SIZE;
        const table = new Float32Array(n * n * 2);
        for (let j = 0; j < n; j++) {
            const lat = box.south + ((j + 0.5) / n) * (box.north - box.south);
            for (let i = 0; i < n; i++) {
                const { groundMeters, bearing } = groundRangeAndBearing(site, lat, box.west + ((i + 0.5) / n) * (box.east - box.west));
                table[(j * n + i) * 2] = groundMeters;
                table[(j * n + i) * 2 + 1] = bearing;
            }
        }
        setupTexture(gl, gl.TEXTURE_2D, this.geo, gl.NEAREST);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, n, n, 0, gl.RG, gl.FLOAT, table);
        this.geoKey = key;
    }

    private putMoment(target: MomentTextures, sweeps: ReadonlyArray<Sweep>): void {
        const gl = this.gl;
        const count = Math.min(sweeps.length, POLAR_MAX_SWEEPS);
        if (count === 0) return;
        let width = 1, height = 1, wide = false;
        for (let s = 0; s < count; s++) {
            const f = sweeps[s].field;
            width = Math.max(width, f.gates);
            height = Math.max(height, f.rows);
            if (f.wordSize === 16) wide = true;
        }
        const dims = `${width}x${height}x${count}x${wide ? 16 : 8}`;
        setupTexture(gl, gl.TEXTURE_2D_ARRAY, target.data, gl.NEAREST);
        if (target.allocated !== dims) {
            gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, wide ? gl.R16UI : gl.R8UI, width, height, count, 0, gl.RED_INTEGER, wide ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, null);
            target.allocated = dims;
        }
        for (let s = 0; s < count; s++) {
            const f = sweeps[s].field;
            // Codes keep their values; an 8-bit moment among 16-bit ones is only widened.
            const codes = wide ? (f.data instanceof Uint16Array ? f.data : Uint16Array.from(f.data)) : f.data;
            if (f.gates === 0) continue;
            gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, s, f.gates, f.rows, 1, gl.RED_INTEGER, wide ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, codes);
        }
        const table = new Uint16Array(POLAR_AZIMUTH_BINS * count);
        for (let s = 0; s < count; s++) table.set(sweeps[s].field.azimuthLut.subarray(0, POLAR_AZIMUTH_BINS), s * POLAR_AZIMUTH_BINS);
        setupTexture(gl, gl.TEXTURE_2D, target.az, gl.NEAREST);
        if (target.azAllocated !== `${count}`) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, POLAR_AZIMUTH_BINS, count, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, table);
            target.azAllocated = `${count}`;
        } else {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, POLAR_AZIMUTH_BINS, count, gl.RED_INTEGER, gl.UNSIGNED_SHORT, table);
        }
    }

    private setMomentUniforms(index: 0 | 1, sweeps: ReadonlyArray<Sweep>): void {
        const gl = this.gl;
        const count = Math.min(sweeps.length, POLAR_MAX_SWEEPS);
        const a = new Float32Array(POLAR_MAX_SWEEPS * 4), b = new Float32Array(POLAR_MAX_SWEEPS * 4);
        for (let s = 0; s < count; s++) {
            const f = sweeps[s].field;
            const e = f.elevation * RAD;
            a.set([Math.sin(e), Math.cos(e), f.firstGateMeters, f.gateSpacingMeters], s * 4);
            b.set([f.gates, f.scale, f.offset, 0], s * 4);
        }
        gl.uniform1i(this.uniforms[index === 0 ? 'u_n0' : 'u_n1'], count);
        // The farthest ground distance any kept gate reaches, so rays past it cost one comparison.
        let reach = 0;
        for (let s = 0; s < count; s++) {
            const f = sweeps[s].field;
            if (f.gates > 0) reach = Math.max(reach, f.firstGateMeters + f.gates * f.gateSpacingMeters);
        }
        gl.uniform1f(this.uniforms[index === 0 ? 'u_maxG0' : 'u_maxG1'], reach);
        gl.uniform4fv(this.uniforms[index === 0 ? 'u_geomA0' : 'u_geomA1'], a);
        gl.uniform4fv(this.uniforms[index === 0 ? 'u_geomB0' : 'u_geomB1'], b);
    }

    /** Draws at the canvas's current pixel size. */
    draw(params: DrawParams): void {
        const gl = this.gl;
        const volume = this.current;
        if (!volume || !this.fieldScale || !this.reflScale || gl.isContextLost()) return;
        const u = this.uniforms;
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.useProgram(this.program);
        gl.bindVertexArray(this.vao);
        const bind = (unit: number, target: number, tex: WebGLTexture, name: keyof typeof this.uniforms) => {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(target, tex);
            gl.uniform1i(u[name], unit);
        };
        // A reflectivity field is its own mask: the second moment reads the first one's textures.
        const refl = volume.refl ? this.moments[1] : this.moments[0];
        bind(0, gl.TEXTURE_2D_ARRAY, this.moments[0].data, 'u_data0');
        bind(1, gl.TEXTURE_2D, this.moments[0].az, 'u_az0');
        bind(2, gl.TEXTURE_2D_ARRAY, refl.data, 'u_data1');
        bind(3, gl.TEXTURE_2D, refl.az, 'u_az1');
        bind(4, gl.TEXTURE_2D, this.ramp, 'u_ramp');
        bind(5, gl.TEXTURE_2D, this.reflRamp, 'u_reflRamp');
        bind(6, gl.TEXTURE_2D, this.geo, 'u_geo');
        this.setMomentUniforms(0, volume.field);
        this.setMomentUniforms(1, volume.refl ?? volume.field);

        gl.uniform1f(u.u_siteKm, (volume.site.elevationMeters ?? 0) / 1000);

        const span = Math.hypot(volume.sizeKm.x, volume.sizeKm.y);
        const cell = span * NORMAL_SPAN;
        setCommonUniforms(gl, u, params, { sizeKm: volume.sizeKm, stepKm: Math.max(MIN_STEP_KM, span / STEPS_ACROSS), cellKm: { x: cell, y: cell } }, this.fieldScale, this.reflScale);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    /** Frees the GPU objects and gives the context back to the browser. */
    dispose(): void {
        const gl = this.gl;
        if (!gl.isContextLost()) {
            for (const m of this.moments) { gl.deleteTexture(m.data); gl.deleteTexture(m.az); }
            gl.deleteTexture(this.geo);
            gl.deleteTexture(this.ramp);
            gl.deleteTexture(this.reflRamp);
            gl.deleteVertexArray(this.vao);
            gl.deleteProgram(this.program);
        }
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        this.current = null;
    }
}
