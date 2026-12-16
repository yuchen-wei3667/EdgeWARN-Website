import type { GoesComposite } from '@edgewarn/web-utils/goes';
import { GOES_COMPOSITE_HELPERS } from '@edgewarn/web-utils/goes';

/** Fusion pass: a full-texture quad in clip space, texel coordinates from gl_FragCoord. */
export const GOES_FUSE_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

/**
 * Solar zenith cosine at a texel: scan angles are linear in the texel index (`u_sx`, `u_sy` hold offset
 * and step), then GOES-R PUG 5.1.2.8.1 gives lat/lon (km and radians keep float32 in range), then the
 * sub-solar point gives the zenith. Precision near the limb is coarse but ample for a terminator blend.
 */
const SOLAR_GLSL = `uniform vec2 u_sx;
uniform vec2 u_sy;
uniform vec4 u_sat; // satellite distance km, req km, rpol km, sub-satellite lon rad
uniform vec2 u_sun; // sub-solar lat, lon (rad)
float g_sunCos = 1.0;
float sunCos(vec2 texel) {
    float x = u_sx.x + u_sx.y * texel.x, y = u_sy.x + u_sy.y * texel.y;
    float H = u_sat.x, k = (u_sat.y * u_sat.y) / (u_sat.z * u_sat.z);
    float sx = sin(x), cx = cos(x), sy = sin(y), cy = cos(y);
    float a = sx * sx + cx * cx * (cy * cy + k * sy * sy);
    float b = -2.0 * H * cx * cy;
    float c = H * H - u_sat.y * u_sat.y;
    float disc = b * b - 4.0 * a * c;
    if (disc < 0.0) return -1.0;
    float rs = (-b - sqrt(disc)) / (2.0 * a);
    float px = rs * cx * cy, py = -rs * sx, pz = rs * cx * sy;
    float lat = atan(k * pz / sqrt((H - px) * (H - px) + py * py));
    float lon = u_sat.w - atan(py / (H - px));
    return sin(lat) * sin(u_sun.x) + cos(lat) * cos(u_sun.x) * cos(lon - u_sun.y);
}`;

/**
 * Reads each component's raw code at the same texel (halo included, so the fused tile keeps it),
 * converts to physical units and runs the recipe. Any missing component makes the texel transparent.
 */
export function goesFuseFragmentShader(composite: GoesComposite): string {
    const n = composite.bands.length;
    const idx = [...Array(n).keys()];
    const params = idx.map((i) => `float b${i}`).join(', ');
    return `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
${idx.map((i) => `uniform usampler2D u_b${i};`).join('\n')}
uniform vec2 u_scale[${n}];
uniform uint u_fill[${n}];
${composite.solar ? SOLAR_GLSL : ''}
out vec4 fragColor;
${GOES_COMPOSITE_HELPERS}
vec3 recipe(${params}) {${composite.glsl}
}
void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    ${idx.map((i) => `uint c${i} = texelFetch(u_b${i}, texel, 0).r;`).join('\n    ')}
    if (${idx.map((i) => `c${i} == u_fill[${i}]`).join(' || ')}) { fragColor = vec4(0.0); return; }
    ${composite.solar ? 'g_sunCos = sunCos(gl_FragCoord.xy - 0.5);' : ''}
    vec3 rgb = recipe(${idx.map((i) => `float(c${i}) * u_scale[${i}].x + u_scale[${i}].y`).join(', ')});
    fragColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;
}

/** Draw pass: the fused RGBA8 tile through the warp mesh, nearest texel like the band layer. */
export const GOES_COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_opacity;
in vec2 v_tc;
out vec4 fragColor;
void main() {
    ivec2 size = textureSize(u_tex, 0);
    vec4 color = texelFetch(u_tex, clamp(ivec2(floor(v_tc + 0.5)) + 1, ivec2(0), size - 1), 0); // +1 skips the halo
    if (color.a <= 0.0) discard;
    fragColor = vec4(color.rgb, color.a * u_opacity);
}`;
