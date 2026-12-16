import type { Colormap } from '@/types';
import { scalarColorFunction } from './scalarColorShader';
import { segmentBlendFunctions } from './segmentBlendShader';

export const MRMS_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
uniform mat4 u_matrix;
out vec2 v_merc;
void main() {
    v_merc = a_pos;
    gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * Fragment shader for packed-integer MRMS tiles (R8UI / R16UI / R32UI codes).
 *
 * Reprojection happens per pixel: normalised mercator y -> latitude -> source row, so latitude stays
 * exact at any zoom. Integer textures cannot be filtered in hardware, so the bilinear branch does four
 * `texelFetch` taps and weights only the taps that hold data; categorical products take one nearest tap.
 *
 * A colormap with `segments` packs several ramps into one value range (precipitation type). There the
 * nearest valid tap picks the segment and only the offsets inside each tap's own segment are blended,
 * so intensity is smooth while the segment edge stays sharp (`segmentBlendShader.ts`).
 */
export function mrmsFragmentShader(colormap: Colormap | null, options: { interpolate: boolean }): string {
    const segmentFunctions = segmentBlendFunctions(colormap);
    const blend = segmentFunctions
        ? `
    float value = segmentBlend(values, weights * valid, weights * valid, coverage);`
        : `
    // Normalise over valid taps only, so empty neighbours cannot pull the field toward zero.
    float value = dot(weights * valid, values) / coverage;`;
    const sample = options.interpolate
        ? `
    ivec2 base = ivec2(floor(tc));
    vec2 f = tc - vec2(base);
    uint ca = fetchCode(base);
    uint cb = fetchCode(base + ivec2(1, 0));
    uint cc = fetchCode(base + ivec2(0, 1));
    uint cd = fetchCode(base + ivec2(1, 1));
    vec4 weights = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
    vec4 valid = vec4(shown(ca) ? 1.0 : 0.0, shown(cb) ? 1.0 : 0.0, shown(cc) ? 1.0 : 0.0, shown(cd) ? 1.0 : 0.0);
    float coverage = dot(weights, valid);
    if (coverage <= 0.0) discard;
    vec4 values = vec4(valueOf(ca), valueOf(cb), valueOf(cc), valueOf(cd));${blend}
    vec4 color = scalarColor(value);
    color.a *= coverage;`
        : `
    uint code = fetchCode(ivec2(floor(tc + 0.5)));
    if (!shown(code)) discard;
    vec4 color = scalarColor(valueOf(code));`;
    return `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D u_tex;
uniform float u_opacity;
uniform vec4 u_grid;   // lon1 (deg, -180..180), di, lat1 (deg), dj
uniform vec3 u_tile;   // pixel column and row of the tile origin, texel size in source pixels
uniform float u_scale;
uniform float u_offset;
uniform float u_base;
uniform uint u_minCode;
uniform uvec4 u_hide;
in vec2 v_merc;
out vec4 fragColor;
${scalarColorFunction(colormap)}
${segmentFunctions}
const float PI = 3.14159265358979;
uint fetchCode(ivec2 texel) {
    ivec2 size = textureSize(u_tex, 0);
    return texelFetch(u_tex, clamp(texel + 1, ivec2(0), size - 1), 0).r; // +1 skips the halo
}
bool shown(uint c) {
    return c >= u_minCode && c != u_hide.x && c != u_hide.y && c != u_hide.z && c != u_hide.w;
}
float valueOf(uint c) {
    float v = u_offset + u_scale * (float(c) - 2.0 + u_base);
    return floor(v * 10000.0 + 0.5) / 10000.0; // snap float noise so values on a colour break land on it
}
void main() {
    float lon = v_merc.x * 360.0 - 180.0;
    float lat = degrees(atan(sinh(PI * (1.0 - 2.0 * v_merc.y))));
    vec2 px = vec2((lon - u_grid.x) / u_grid.y, (u_grid.z - lat) / u_grid.w);
    vec2 tc = (px - u_tile.xy - (u_tile.z - 1.0) * 0.5) / u_tile.z; // texel i has its centre at tc = i
${sample}
    if (color.a <= 0.0) discard;
    fragColor = vec4(color.rgb, color.a * u_opacity);
}`;
}
