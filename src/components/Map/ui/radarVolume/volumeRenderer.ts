import { RAMP_SIZE, type FieldScale } from './volumeColor';
import type { Mat4 } from './volumeCamera';
import type { LevelModel, PreparedVolume } from './volumeData';
import {
    LOOK_SHELLS, LOOK_SLICES, LOOK_VOLUME, SHELL_ALPHA, SHELL_DBZ, SLICE_HEIGHTS_KM, volumeFragmentShader, volumeVertexShader,
} from './volumeShader';
import { linkGlProgram } from '../../maplibre/glProgram';

export type RenderLook = 'volume' | 'shells' | 'slices';

export interface DrawParams {
    invViewProj: Mat4;
    look: RenderLook;
    hideBelow: number;
    stretch: number;
    dual: boolean;
    gate: number;
    model: LevelModel;
    bg: [number, number, number];
    land: [number, number, number];
}

const UNIFORMS = [
    'u_invViewProj', 'u_half', 'u_stretch', 'u_km', 'u_idx', 'u_levels', 'u_step', 'u_ref', 'u_cell', 'u_field', 'u_refl',
    'u_ramp', 'u_reflRamp', 'u_comp', 'u_fieldRange', 'u_reflRange', 'u_hide', 'u_look', 'u_dual', 'u_gate', 'u_bg', 'u_land',
    'u_slices', 'u_shell', 'u_shellAlpha',
] as const;

/** Step the opacities are tuned for (km); sampling follows the cell size. */
const REFERENCE_STEP_KM = 0.6;
const STEP_PER_CELL = 0.6;

/** Links the full-screen vertex shader with a fragment shader. */
export function linkProgram(gl: WebGL2RenderingContext, fragmentSource: string): WebGLProgram {
    return linkGlProgram(gl, 'Volume renderer', volumeVertexShader, fragmentSource);
}

/** Linear (or nearest) filtering and clamped edges for a texture of any target. */
export function setupTexture(gl: WebGL2RenderingContext, target: number, tex: WebGLTexture, filter: number = gl.LINEAR): void {
    gl.bindTexture(target, tex);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (target === gl.TEXTURE_3D || target === gl.TEXTURE_2D_ARRAY) gl.texParameteri(target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
}

/** A field's 256-entry colour ramp as a 1-pixel-high texture. */
export function uploadRamp(gl: WebGL2RenderingContext, tex: WebGLTexture, scale: FieldScale): void {
    setupTexture(gl, gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, RAMP_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(scale.ramp.buffer, scale.ramp.byteOffset, scale.ramp.byteLength));
}

/** Uniforms both renderers set the same way: camera, box, look, scales and colours. */
export function setCommonUniforms(
    gl: WebGL2RenderingContext, u: Record<string, WebGLUniformLocation | null>, params: DrawParams,
    box: { sizeKm: { x: number; y: number }; stepKm: number; cellKm: { x: number; y: number } }, fieldScale: FieldScale, reflScale: FieldScale,
): void {
    const { model } = params;
    const top = (model.km[3] + 0.5) * params.stretch;
    gl.uniformMatrix4fv(u.u_invViewProj, false, params.invViewProj);
    gl.uniform3f(u.u_half, box.sizeKm.x / 2, box.sizeKm.y / 2, top);
    gl.uniform1f(u.u_stretch, params.stretch);
    gl.uniform4f(u.u_km, ...model.km);
    gl.uniform4f(u.u_idx, ...model.index);
    gl.uniform1f(u.u_levels, model.count);
    gl.uniform1f(u.u_step, box.stepKm);
    gl.uniform1f(u.u_ref, REFERENCE_STEP_KM);
    gl.uniform3f(u.u_cell, box.cellKm.x, box.cellKm.y, 0.5 * params.stretch);
    gl.uniform2f(u.u_fieldRange, fieldScale.min, fieldScale.max);
    gl.uniform2f(u.u_reflRange, reflScale.min, reflScale.max);
    gl.uniform1f(u.u_hide, params.hideBelow);
    gl.uniform1i(u.u_look, params.look === 'volume' ? LOOK_VOLUME : params.look === 'shells' ? LOOK_SHELLS : LOOK_SLICES);
    gl.uniform1i(u.u_dual, params.dual ? 1 : 0);
    gl.uniform1f(u.u_gate, params.gate);
    gl.uniform3f(u.u_bg, ...params.bg);
    gl.uniform3f(u.u_land, ...params.land);
    gl.uniform1fv(u.u_slices, Float32Array.from(SLICE_HEIGHTS_KM));
    gl.uniform3f(u.u_shell, ...SHELL_DBZ);
    gl.uniform3f(u.u_shellAlpha, ...SHELL_ALPHA);
}

/** Draws a prepared volume with one full-screen pass. Owns its WebGL context's resources only. */
export class VolumeRenderer {
    readonly gl: WebGL2RenderingContext;
    private program: WebGLProgram;
    private uniforms = {} as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
    private field: WebGLTexture;
    private refl: WebGLTexture;
    private comp: WebGLTexture;
    private ramp: WebGLTexture;
    private reflRamp: WebGLTexture;
    private vao: WebGLVertexArrayObject;
    private current: PreparedVolume | null = null;
    private sharedRefl = false;
    /** Size each 3D texture was allocated with, so an update of the same size can reuse the storage. */
    private allocated = { field: '', refl: '' };
    private fieldScale: FieldScale | null = null;
    private reflScale: FieldScale | null = null;

    private canvas: HTMLCanvasElement;

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
        if (!gl) throw new Error('WebGL 2 is not available');
        this.gl = gl;
        const program = linkProgram(gl, volumeFragmentShader);
        this.program = program;
        for (const name of UNIFORMS) this.uniforms[name] = gl.getUniformLocation(program, name);
        this.vao = gl.createVertexArray()!;
        this.field = this.texture();
        this.refl = this.texture();
        this.comp = this.texture();
        this.ramp = this.texture();
        this.reflRamp = this.texture();
    }

    private texture(): WebGLTexture {
        const gl = this.gl;
        const tex = gl.createTexture()!;
        return tex;
    }

    private setup(target: number, tex: WebGLTexture): void {
        setupTexture(this.gl, target, tex);
    }

    /** Uploads the volume and the two colour ramps. */
    upload(volume: PreparedVolume, fieldScale: FieldScale, reflScale: FieldScale): void {
        const gl = this.gl;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        this.sharedRefl = volume.refl === volume.field;
        const dims = `${volume.nx}x${volume.ny}x${volume.nl}`;
        const put3d = (tex: WebGLTexture, data: Uint8Array, slot: 'field' | 'refl') => {
            this.setup(gl.TEXTURE_3D, tex);
            if (this.allocated[slot] !== dims) {
                gl.texImage3D(gl.TEXTURE_3D, 0, gl.RG8, volume.nx, volume.ny, volume.nl, 0, gl.RG, gl.UNSIGNED_BYTE, data);
                this.allocated[slot] = dims;
            } else {
                gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, volume.nx, volume.ny, volume.nl, gl.RG, gl.UNSIGNED_BYTE, data);
            }
        };
        put3d(this.field, volume.field, 'field');
        if (!this.sharedRefl) put3d(this.refl, volume.refl, 'refl');
        this.setup(gl.TEXTURE_2D, this.comp);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, volume.nx, volume.ny, 0, gl.RG, gl.UNSIGNED_BYTE, volume.comp);
        this.putRamp(this.ramp, fieldScale);
        this.putRamp(this.reflRamp, reflScale);
        this.current = volume;
        this.fieldScale = fieldScale;
        this.reflScale = reflScale;
    }

    private putRamp(tex: WebGLTexture, scale: FieldScale): void {
        uploadRamp(this.gl, tex, scale);
    }

    get hasData(): boolean { return this.current !== null; }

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
        bind(0, gl.TEXTURE_3D, this.field, 'u_field');
        bind(1, gl.TEXTURE_3D, this.sharedRefl ? this.field : this.refl, 'u_refl');
        bind(2, gl.TEXTURE_2D, this.ramp, 'u_ramp');
        bind(3, gl.TEXTURE_2D, this.reflRamp, 'u_reflRamp');
        bind(4, gl.TEXTURE_2D, this.comp, 'u_comp');
        const cellX = volume.sizeKm.x / volume.nx, cellY = volume.sizeKm.y / volume.ny;
        setCommonUniforms(gl, u, params, { sizeKm: volume.sizeKm, stepKm: Math.min(cellX, cellY) * STEP_PER_CELL, cellKm: { x: cellX, y: cellY } }, this.fieldScale, this.reflScale);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    /** Frees the GPU objects and gives the context back to the browser. */
    dispose(): void {
        const gl = this.gl;
        if (!gl.isContextLost()) {
            for (const tex of [this.field, this.refl, this.comp, this.ramp, this.reflRamp]) gl.deleteTexture(tex);
            gl.deleteVertexArray(this.vao);
            gl.deleteProgram(this.program);
        }
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        this.current = null;
    }
}
