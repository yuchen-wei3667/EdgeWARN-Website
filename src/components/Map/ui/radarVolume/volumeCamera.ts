/** Orbit camera and the small matrix library the 3D view needs. World axes: x east, y north, z up (z already stretched). */

export type Mat4 = Float32Array;
export type Vec3 = [number, number, number];

export interface OrbitCamera { yaw: number; pitch: number; zoom: number }
export const DEFAULT_CAMERA: OrbitCamera = { yaw: -0.65, pitch: 0.62, zoom: 1 };
const PITCH_RANGE: [number, number] = [(3 * Math.PI) / 180, (86 * Math.PI) / 180];
const ZOOM_RANGE: [number, number] = [0.5, 3];
const FOV_Y = (35 * Math.PI) / 180;

export const clampCamera = (c: OrbitCamera): OrbitCamera => ({
    yaw: c.yaw,
    pitch: Math.min(PITCH_RANGE[1], Math.max(PITCH_RANGE[0], c.pitch)),
    zoom: Math.min(ZOOM_RANGE[1], Math.max(ZOOM_RANGE[0], c.zoom)),
});

export function multiply(a: Mat4, b: Mat4): Mat4 {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
            let sum = 0;
            for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
            out[c * 4 + r] = sum;
        }
    }
    return out;
}

function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
    const f = 1 / Math.tan(fovY / 2);
    const out = new Float32Array(16);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) / (near - far);
    out[11] = -1;
    out[14] = (2 * far * near) / (near - far);
    return out;
}

function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    const zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    const out = new Float32Array(16);
    out[0] = xx; out[1] = yx; out[2] = zx;
    out[4] = xy; out[5] = yy; out[6] = zy;
    out[8] = xz; out[9] = yz; out[10] = zz;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
}

export function invert(m: Mat4): Mat4 {
    const a = m;
    const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4], b02 = a[0] * a[7] - a[3] * a[4];
    const b03 = a[1] * a[6] - a[2] * a[5], b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6];
    const b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12], b08 = a[8] * a[15] - a[11] * a[12];
    const b09 = a[9] * a[14] - a[10] * a[13], b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) return new Float32Array(16);
    det = 1 / det;
    const out = new Float32Array(16);
    out[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * det;
    out[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * det;
    out[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * det;
    out[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * det;
    out[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * det;
    out[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * det;
    out[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * det;
    out[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * det;
    out[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * det;
    out[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * det;
    out[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * det;
    out[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * det;
    out[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * det;
    out[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * det;
    out[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * det;
    out[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * det;
    return out;
}

/** The box the camera frames: half-width and half-depth in km, and the stretched height. */
export interface SceneBox { halfX: number; halfY: number; height: number }

export interface CameraMatrices { view: Mat4; proj: Mat4; viewProj: Mat4; invViewProj: Mat4; eye: Vec3 }

export function cameraMatrices(camera: OrbitCamera, scene: SceneBox, aspect: number): CameraMatrices {
    const radius = Math.hypot(scene.halfX, scene.halfY, scene.height / 2);
    const distance = radius / Math.sin(FOV_Y / 2) / camera.zoom;
    const target: Vec3 = [0, 0, scene.height / 2];
    const eye: Vec3 = [
        target[0] + distance * Math.cos(camera.pitch) * Math.sin(camera.yaw),
        target[1] - distance * Math.cos(camera.pitch) * Math.cos(camera.yaw),
        target[2] + distance * Math.sin(camera.pitch),
    ];
    const view = lookAt(eye, target, [0, 0, 1]);
    const proj = perspective(FOV_Y, aspect, Math.max(distance - radius * 1.5, radius * 0.05), distance + radius * 1.5);
    const viewProj = multiply(proj, view);
    return { view, proj, viewProj, invViewProj: invert(viewProj), eye };
}

/** CSS pixels (origin top left) and normalised depth of a world point. */
export function projectPoint(viewProj: Mat4, p: Vec3, width: number, height: number): [number, number, number] {
    const x = viewProj[0] * p[0] + viewProj[4] * p[1] + viewProj[8] * p[2] + viewProj[12];
    const y = viewProj[1] * p[0] + viewProj[5] * p[1] + viewProj[9] * p[2] + viewProj[13];
    const z = viewProj[2] * p[0] + viewProj[6] * p[1] + viewProj[10] * p[2] + viewProj[14];
    const w = viewProj[3] * p[0] + viewProj[7] * p[1] + viewProj[11] * p[2] + viewProj[15];
    return [((x / w) * 0.5 + 0.5) * width, (1 - ((y / w) * 0.5 + 0.5)) * height, z / w];
}
