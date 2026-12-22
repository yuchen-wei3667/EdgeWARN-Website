import type { Colormap } from '@/types';
import type { GoesBand } from '@edgewarn/web-utils/goes';
import type { GoesWireGrid } from '@/utils/goes/protocol';

const glNumber = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));

/** The colormap's thresholds as a balanced if-tree, interpolating between stops when the colormap asks to. */
export function goesColorFunction(colormap: Colormap | null): string {
    const stops = colormap?.thresholds ?? [];
    if (!stops.length) return 'vec4 goesColor(float v) { return vec4(vec3(clamp(v, 0.0, 1.0)), 1.0); }';
    const color = (i: number) => `vec4(${[...stops[i].rgb, stops[i].alpha ?? 255].map(glNumber).join(',')})`;
    const branch = (lo: number, hi: number): string => {
        if (lo === hi) {
            if (!colormap?.interpolate || lo === stops.length - 1) return `return ${color(lo)} / 255.0;`;
            const span = glNumber(stops[lo + 1].value - stops[lo].value || 1);
            return `return mix(${color(lo)}, ${color(lo + 1)}, clamp((v - ${glNumber(stops[lo].value)}) / ${span}, 0.0, 1.0)) / 255.0;`;
        }
        const mid = Math.ceil((lo + hi) / 2);
        return `if (v < ${glNumber(stops[mid].value)}) { ${branch(lo, mid - 1)} } else { ${branch(mid, hi)} }`;
    };
    return `vec4 goesColor(float v) { ${branch(0, stops.length - 1)} }`;
}

export const GOES_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
in vec2 a_tc;
uniform mat4 u_matrix;
uniform vec3 u_map; // texel-coordinate scale and offset onto the texture drawn (ancestor fallback)
uniform float u_worldShift; // whole worlds to move the mesh by, for a view across the antimeridian
out vec2 v_tc;
void main() {
    v_tc = a_tc * u_map.x + u_map.yz;
    gl_Position = u_matrix * vec4(a_pos.x + u_worldShift, a_pos.y, 0.0, 1.0);
}
`;

/**
 * Raw ABI codes in an R16UI texture, warped by the mesh, so the fragment shader only samples and
 * colours. Pixels are not interpolated: one `texelFetch` of the nearest texel, and fill is transparent.
 */
export function goesFragmentShader(colormap: Colormap | null): string {
    return `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D u_tex;
uniform float u_scale;
uniform float u_offset;
uniform uint u_fill;
uniform float u_opacity;
in vec2 v_tc;
out vec4 fragColor;
${goesColorFunction(colormap)}
uint fetchCode(ivec2 texel) {
    ivec2 size = textureSize(u_tex, 0);
    return texelFetch(u_tex, clamp(texel + 1, ivec2(0), size - 1), 0).r; // +1 skips the halo
}
void main() {
    // Nearest texel: each pixel shows exactly one code, never a blend of neighbours.
    uint code = fetchCode(ivec2(floor(v_tc + 0.5)));
    if (code == u_fill) discard;
    vec4 color = goesColor(float(code) * u_scale + u_offset);
    if (color.a <= 0.0) discard;
    fragColor = vec4(color.rgb, color.a * u_opacity);
}`;
}

/** Per-tile uniforms: the file's packing folded with the band's display transform. */
export function goesTileUniforms(band: GoesBand, grid: GoesWireGrid): { scale: number; offset: number; fill: number } {
    return {
        scale: grid.scale * band.transform.mul,
        offset: grid.offset * band.transform.mul + band.transform.add,
        fill: grid.fill,
    };
}
