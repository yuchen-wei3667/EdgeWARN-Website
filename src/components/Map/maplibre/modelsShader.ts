import { ROTATED_LATLON_GLSL, LATLON_GLSL, MERCATOR_GLSL, POLAR_STEREO_GLSL, LAMBERT_GLSL } from '@edgewarn/web-utils/models';
import type { Colormap } from '@/types';
import { scalarColorFunction } from './scalarColorShader';
import { segmentBlendFunctions } from './segmentBlendShader';

/** Finer tiles one coarser tile can leave out; beyond this the extra finer tiles simply overlap it. */
export const MODEL_MAX_SKIP_RECTS = 96;

/** What MapLibre hands a custom layer to compile against the projection in use (mercator or globe). */
export interface ModelProjectionShader { vertexShaderPrelude: string; define: string }

/** Mercator positions plus true latitude, so globe geometry includes the polar caps. */
export const modelVertexShader = ({ vertexShaderPrelude, define }: ModelProjectionShader) => `#version 300 es
${vertexShaderPrelude}
${define}
in vec3 a_merc;
/** Whole worlds to move the quad east in a flat map, so the copy past the antimeridian draws too. */
uniform float u_worldShift;
out vec2 v_merc;
out vec3 v_sphere;
void main() {
    v_merc = a_merc.xy;
    float lon = radians(a_merc.x * 360.0 - 180.0);
    float lat = radians(a_merc.z);
    float radius = abs(a_merc.z) >= 90.0 ? 0.0 : cos(lat);
    v_sphere = vec3(sin(lon) * radius, sin(lat), cos(lon) * radius);
#ifdef GLOBE
    gl_Position = interpolateProjection(a_merc.xy, v_sphere, 0.0);
#else
    gl_Position = projectTile(a_merc.xy + vec2(u_worldShift, 0.0));
#endif
}
`;

/** MapLibre's projection uniforms, set from the render call's `defaultProjectionData`. */
export const MODEL_PROJECTION_UNIFORMS = [
    'u_projection_matrix', 'u_projection_tile_mercator_coords', 'u_projection_clipping_plane',
    'u_projection_transition', 'u_projection_fallback_matrix', 'u_projection_clip_antimeridian',
] as const;

/**
 * Each tile is drawn as a subdivided bounding quad. Per pixel: map position -> lng/lat -> grid (i, j), by
 * Lambert conformal or by regular lat/lon as `u_projKind` says -> this tile's texel, so there is no lookup table and no warp mesh. Pixels outside the tile's
 * interior are discarded (a neighbour draws them). Values are float16 in stored units; the colormap
 * is a 1D texture over [u_range.x, u_range.y] in the same units, so unit settings never touch tiles.
 * Values below the field's no-data cut (u_cut) are discarded, so a field like composite
 * reflectivity leaves its negative dBZ unpainted instead of flooding the map with its lowest colour.
 *
 * A colormap with `segments` (a precipitation type packed with its rate) is drawn the way PTYPE radar
 * is: four taps blended only within the nearest tap's type (`segmentBlendShader.ts`), coloured by the
 * colormap's own thresholds compiled into the shader, with no cut, feather or bands. Hardware
 * filtering would blend across types, and a 1D texture is too coarse for the low rates.
 */
/** Half-width, in bilinear coverage (0-1), of the soft band along a packed field's edge. */
const MODEL_SEGMENT_EDGE = '0.2';

export function modelFragmentShader(colormap: Colormap | null): string {
    const segmentFunctions = segmentBlendFunctions(colormap);
    return segmentFunctions ? modelShaderSource(`${scalarColorFunction(colormap)}
${segmentFunctions}
float tap(ivec2 p, ivec2 size) { return texelFetch(u_tex, clamp(p, ivec2(0), size - 1), 0).r; }
// No data (float16 NaN), tested on the bits: some drivers fold isnan() away.
// Half-width, in bilinear coverage, of the soft band along a packed field's edge.
const float MODEL_SEGMENT_EDGE = ${MODEL_SEGMENT_EDGE};
float present(float v) { return (floatBitsToUint(v) & 0x7fffffffu) > 0x7f800000u ? 0.0 : 1.0; }`, SEGMENTED_SAMPLE) : modelShaderSource('', SMOOTH_SAMPLE);
}

const SMOOTH_SAMPLE = `
    vec4 s = texture(u_tex, uv);
    float v = u_vector > 0.5 ? length(s.rg) : s.r;
    if (isnan(v)) discard;
    // Fade in over u_feather above the cut, so the edge of a masked area is a soft ramp, not the stair-step of the grid.
    float edge = clamp((v - u_cut) / u_feather, 0.0, 1.0);
    if (edge <= 0.0) discard;
    // Filled contours: every value in a band takes the colour of the band's middle.
    if (u_band > 0.0) v = (floor((v + u_bandOffset) / u_band) + 0.5) * u_band - u_bandOffset;
    float t = clamp((v - u_range.x) / max(u_range.y - u_range.x, 1e-6), 0.0, 1.0);
    vec4 color = texture(u_cmap, vec2(t, 0.5));
    if (color.a <= 0.0) discard;
    fragColor = vec4(color.rgb, color.a * u_opacity * edge);`;

const SEGMENTED_SAMPLE = `
    // Texture pixel coordinates with centres on integers (the halo is u_level.y texels wide).
    vec2 c = texel + u_level.y;
    ivec2 size = textureSize(u_tex, 0);
    ivec2 base = ivec2(floor(c));
    vec2 f = c - vec2(base);
    vec4 values = vec4(tap(base, size), tap(base + ivec2(1, 0), size), tap(base + ivec2(0, 1), size), tap(base + ivec2(1, 1), size));
    vec4 valid = vec4(present(values.x), present(values.y), present(values.z), present(values.w));
    // A NaN times a zero weight would still be NaN: empty taps hold 0 before they are weighed.
    values = vec4(valid.x > 0.5 ? values.x : 0.0, valid.y > 0.5 ? values.y : 0.0, valid.z > 0.5 ? values.z : 0.0, valid.w > 0.5 ? values.w : 0.0);
    vec4 weights = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
    vec4 near = weights * valid;
    float coverage = dot(weights, valid);
    // The edge is the smooth half-coverage contour of the bilinear mask, through the cell midpoints, softened a
    // little either side: not the squares of the grid, and with no pale halo of amounts pulled toward 0.
    float edge = smoothstep(0.5 - MODEL_SEGMENT_EDGE, 0.5 + MODEL_SEGMENT_EDGE, coverage);
    if (edge <= 0.0) discard;
    vec4 color = scalarColor(segmentBlend(values, near, near, coverage));
    color.a *= edge;
    if (color.a <= 0.0) discard;
    fragColor = vec4(color.rgb, color.a * u_opacity);`;

const modelShaderSource = (functions: string, sample: string) => `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_cmap;
uniform vec2 u_range;
uniform float u_opacity;
uniform float u_globe;
/** factor (cells per texel), halo, interior width, interior height */
uniform vec4 u_level;
/** tile's first interior texel column/row, texture width/height */
uniform vec4 u_tile;
/** grid nx, ny */
uniform vec2 u_gridSize;
/** 1: vector field (draw |uv|); 0: scalar */
uniform float u_vector;
uniform float u_cut;
/** Stored units above u_cut over which the field fades in (always positive). */
uniform float u_feather;
/** Filled contours: the band width in display units (stored plus u_bandOffset), or 0 for a smooth fill. */
uniform float u_band;
uniform float u_bandOffset;
/** 0: Lambert conformal, 1: regular lat/lon, 2: polar stereographic, 3: Mercator, 4: rotated lat/lon (the projection's own constants are in u_projA and u_projB) */
uniform float u_projKind;
uniform vec4 u_projA;
uniform vec4 u_projB;
/** Whole-cell rectangles [i0, i1) x [j0, j1), as (i0, j0, i1, j1), of finer tiles that already draw here: this tile leaves them out, so a translucent field never blends twice. */
uniform vec4 u_skip[${MODEL_MAX_SKIP_RECTS}];
uniform int u_skipCount;
in vec2 v_merc;
in vec3 v_sphere;
out vec4 fragColor;
${LAMBERT_GLSL}
${LATLON_GLSL}
${ROTATED_LATLON_GLSL}
${POLAR_STEREO_GLSL}
${MERCATOR_GLSL}
vec2 gridForward(vec2 lngLatDeg) {
    if (u_projKind > 3.5) return rllForward(lngLatDeg);
    if (u_projKind > 2.5) return mcForward(lngLatDeg);
    if (u_projKind > 1.5) return psForward(lngLatDeg);
    return u_projKind > 0.5 ? llForward(lngLatDeg) : lccForward(lngLatDeg);
}
${functions}
void main() {
    const float PI = 3.14159265358979;
    float lng = v_merc.x * 360.0 - 180.0;
    float lat = degrees(atan(sinh(PI * (1.0 - 2.0 * v_merc.y))));
    // Interpolate on the sphere, rather than Mercator, which cannot represent a pole.
    if (u_globe > 0.999) {
        vec3 sphere = normalize(v_sphere);
        lng = degrees(atan(sphere.x, sphere.z));
        lat = degrees(atan(sphere.y, length(sphere.xz)));
    }
    vec2 ij = gridForward(vec2(lng, lat));
    if (ij.x < -0.5 || ij.y < -0.5 || ij.x > u_gridSize.x - 0.5 || ij.y > u_gridSize.y - 0.5) discard;
    vec2 cell = floor(ij + 0.5);
    for (int k = 0; k < ${MODEL_MAX_SKIP_RECTS}; k++) {
        if (k >= u_skipCount) break;
        vec4 r = u_skip[k];
        if (cell.x >= r.x && cell.y >= r.y && cell.x < r.z && cell.y < r.w) discard;
    }
    // Which texel owns this pixel is decided on whole numbers from the same ij in every tile, so a shared edge is drawn once: not twice (a line of double blend) and not never (a gap).
    vec2 owner = floor(cell / u_level.x) - u_tile.xy;
    if (owner.x < 0.0 || owner.y < 0.0 || owner.x >= u_level.z || owner.y >= u_level.w) discard;
    // Continuous texel index at this level (texel centres on integers), relative to the tile.
    vec2 texel = (ij - (u_level.x - 1.0) * 0.5) / u_level.x - u_tile.xy;
    vec2 uv = (texel + u_level.y + 0.5) / u_tile.zw;
${sample}
}
`;

export const MODEL_UNIFORMS = ['u_tex', 'u_cmap', 'u_range', 'u_opacity', 'u_globe', 'u_level', 'u_tile', 'u_gridSize', 'u_vector', 'u_cut', 'u_feather', 'u_band', 'u_bandOffset', 'u_projKind', 'u_projA', 'u_projB', 'u_skip', 'u_skipCount', 'u_worldShift'] as const;

const RELIEF_TILE_UNIFORMS = `
uniform sampler2D u_tex;
uniform vec2 u_range;
/** factor (cells per texel), halo, interior width, interior height */
uniform vec4 u_level;
/** tile's first interior texel column/row, texture width/height */
uniform vec4 u_tile;
uniform float u_vector;
uniform float u_cut;
/** Stored units above u_cut over which the field fades in (always positive). */
uniform float u_feather;
uniform float u_band;
uniform float u_bandOffset;
/** Height of the top of the colour scale, in web-mercator units. */
uniform float u_height;`;

/**
 * The 3D height view. Each vertex sits on the model grid (its i, j ride along with its mercator position). The field
 * is read as a smooth surface through the texel values (Catmull-Rom over 4 x 4 texels, kept within the nearest four
 * so it never overshoots), not as steps, and the vertex rises by that value's place on the colour scale times
 * \`u_height\`. The fragment shader gets the value itself and the slope of the height, so colour and light come from the
 * very surface the mesh draws. On the globe the same height is laid along the radius, in the sphere's units, so the
 * relief matches the flat map's as the projection blends from one to the other.
 */
const reliefVertexHead = ({ vertexShaderPrelude, define }: ModelProjectionShader) => `#version 300 es
${vertexShaderPrelude}
${define}
in vec3 a_merc;
in vec2 a_ij;
${RELIEF_TILE_UNIFORMS}
uniform float u_worldShift;
out vec2 v_merc;
out vec2 v_ij;
/** The field's value here, in stored units. */
out float v_value;
/** How much of the four nearest texels have data, 0 to 1. */
out float v_cover;
/** Slope of the lift (0 to 1 up the colour scale) per grid cell, along i and j. */
out vec2 v_slope;
/** Below 0 on the side of the globe that faces away. */
out float v_front;
`;

/** The field as a smooth surface: read by the vertex shader for the height, and by the fragment shader for where the field is and its colour, so the two never disagree. */
const RELIEF_FIELD = `
/** No data (float16 NaN), tested on the bits: some drivers fold isnan() away. */
float reliefMissing(float v) { return (floatBitsToUint(v) & 0x7fffffffu) > 0x7f800000u ? 1.0 : 0.0; }
/** One texel of this tile (stored units; |uv| for a vector). */
float reliefTap(ivec2 p, ivec2 size) {
    vec4 s = texelFetch(u_tex, clamp(p, ivec2(0), size - 1), 0);
    return u_vector > 0.5 ? length(s.rg) : s.r;
}
/** Catmull-Rom weights of the four taps round a position \`f\` (0-1) past the second, and their slopes. */
vec4 reliefCubic(float f) {
    float f2 = f * f, f3 = f2 * f;
    return 0.5 * vec4(-f3 + 2.0 * f2 - f, 3.0 * f3 - 5.0 * f2 + 2.0, -3.0 * f3 + 4.0 * f2 + f, f3 - f2);
}
vec4 reliefCubicSlope(float f) {
    float f2 = f * f;
    return 0.5 * vec4(-3.0 * f2 + 4.0 * f - 1.0, 9.0 * f2 - 10.0 * f, -9.0 * f2 + 8.0 * f + 1.0, 3.0 * f2 - 2.0 * f);
}
/** (value, cover, slope along i, slope along j) at a grid position; the slopes are per texel. Cover is 0 with no data near. */
vec4 reliefField(vec2 ij) {
    vec2 c = (ij - (u_level.x - 1.0) * 0.5) / u_level.x - u_tile.xy + u_level.y;
    ivec2 size = textureSize(u_tex, 0);
    ivec2 base = ivec2(floor(c)) - 1;
    vec2 f = c - floor(c);
    float taps[16];
    float valid[16];
    for (int k = 0; k < 16; k++) {
        float v = reliefTap(base + ivec2(k & 3, k >> 2), size);
        valid[k] = 1.0 - reliefMissing(v);
        taps[k] = valid[k] > 0.5 ? v : 0.0;
    }
    // An empty tap is filled with the mean of the taps that have data, and the surface is kept within their range, so
    // a gap does not drag the curve down or overshoot it.
    float count = 0.0, sum = 0.0, lo = 1e30, hi = -1e30;
    for (int k = 0; k < 16; k++) {
        if (valid[k] < 0.5) continue;
        count += 1.0;
        sum += taps[k];
        lo = min(lo, taps[k]);
        hi = max(hi, taps[k]);
    }
    if (count < 0.5) return vec4(0.0);
    for (int k = 0; k < 16; k++) {
        if (valid[k] < 0.5) taps[k] = sum / count;
    }
    vec4 wx = reliefCubic(f.x), dx = reliefCubicSlope(f.x), wy = reliefCubic(f.y), dy = reliefCubicSlope(f.y);
    vec4 rows = vec4(0.0), rowSlopes = vec4(0.0), rowCover = vec4(0.0);
    for (int y = 0; y < 4; y++) {
        vec4 row = vec4(taps[y * 4], taps[y * 4 + 1], taps[y * 4 + 2], taps[y * 4 + 3]);
        rows[y] = dot(wx, row);
        rowSlopes[y] = dot(dx, row);
        rowCover[y] = dot(wx, vec4(valid[y * 4], valid[y * 4 + 1], valid[y * 4 + 2], valid[y * 4 + 3]));
    }
    // Smooth over all sixteen texels, so one missing texel inside the field leaves it whole and only where the data
    // really ends does the surface stop (at the half-way contour), in a curve and not in the diamond a single gap makes.
    float cover = clamp(dot(wy, rowCover), 0.0, 1.0);
    float value = dot(wy, rows);
    float kept = clamp(value, lo, hi);
    float follows = kept == value ? 1.0 : 0.0;
    return vec4(kept, cover, dot(wy, rowSlopes) * follows, dot(dy, rows) * follows);
}`;

const RELIEF_VERTEX_MAIN = `
void main() {
    vec4 s = reliefField(a_ij);
    float span = max(u_range.y - u_range.x, 1e-6);
    float shown = u_band > 0.0 ? (floor((s.x + u_bandOffset) / u_band) + 0.5) * u_band - u_bandOffset : s.x;
    // Ramps in over the feather above the cut, as the colour does, and down to the ground where the data ends.
    float fade = clamp((s.x - u_cut) / u_feather, 0.0, 1.0) * smoothstep(0.5, 1.0, s.y);
    float lift = clamp((shown - u_range.x) / span, 0.0, 1.0) * fade;
    float climbs = u_band > 0.0 || s.x <= u_range.x || s.x >= u_range.y ? 0.0 : 1.0;
    v_value = s.x;
    v_cover = s.y;
    v_slope = s.zw / u_level.x * (climbs / span) * fade;
    v_merc = a_merc.xy;
    v_ij = a_ij;
    lift *= u_height;
#ifdef GLOBE
    float lon = radians(a_merc.x * 360.0 - 180.0);
    float lat = radians(a_merc.z);
    float radius = abs(a_merc.z) >= 90.0 ? 0.0 : cos(lat);
    vec3 sphere = vec3(sin(lon) * radius, sin(lat), cos(lon) * radius);
    // A world (1 in mercator) is 2 pi cos(lat) round the unit sphere at this latitude.
    vec3 raised = sphere * (1.0 + lift * 2.0 * PI * radius);
    vec4 globe = u_projection_matrix * vec4(raised, 1.0);
    v_front = dot(raised, u_projection_clipping_plane.xyz) + u_projection_clipping_plane.w;
    if (u_projection_transition > 0.999) gl_Position = globe;
    else gl_Position = mix(u_projection_fallback_matrix * vec4(a_merc.xy, lift, 1.0), globe, u_projection_transition);
#else
    gl_Position = u_projection_matrix * vec4(a_merc.xy + vec2(u_worldShift, 0.0), lift, 1.0);
    v_front = 1.0;
#endif
}
`;

export const modelReliefVertexShader = (shader: ModelProjectionShader) => reliefVertexHead(shader) + RELIEF_FIELD + RELIEF_VERTEX_MAIN;

/**
 * Colours the surface the way the flat view does (same owner and skip tests, cut, feather, bands and colour scale).
 * Where the field stands and its colour are read per pixel from the same smooth surface the vertices lift, not from
 * values interpolated across the mesh's triangles, so the outline and the colour are the field's own at any zoom and
 * any level of detail. It is shaded like a hillshade lit from the north-west so the slopes read, with the slope
 * interpolated from the vertices, so the light is smooth across the triangles.
 */
export const modelReliefFragmentShader = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_vector;
uniform vec2 u_range;
uniform vec4 u_level;
uniform vec4 u_tile;
uniform float u_cut;
uniform float u_feather;
uniform float u_band;
uniform float u_bandOffset;
uniform float u_height;
uniform sampler2D u_cmap;
uniform float u_opacity;
uniform vec2 u_gridSize;
uniform vec4 u_skip[${MODEL_MAX_SKIP_RECTS}];
uniform int u_skipCount;
in vec2 v_merc;
in vec2 v_ij;
in vec2 v_slope;
in float v_front;
out vec4 fragColor;
${RELIEF_FIELD}
// Towards the light: north-west (mercator y grows southward) and well above the horizon.
const vec3 LIGHT = vec3(-0.45, -0.55, 0.70);
void main() {
    // The far side of the globe: the depth buffer holds only this surface, so nothing else hides it.
    if (v_front < 0.0) discard;
    vec2 ij = v_ij;
    if (ij.x < -0.5 || ij.y < -0.5 || ij.x > u_gridSize.x - 0.5 || ij.y > u_gridSize.y - 0.5) discard;
    vec2 cell = floor(ij + 0.5);
    for (int k = 0; k < ${MODEL_MAX_SKIP_RECTS}; k++) {
        if (k >= u_skipCount) break;
        vec4 r = u_skip[k];
        if (cell.x >= r.x && cell.y >= r.y && cell.x < r.z && cell.y < r.w) discard;
    }
    vec2 owner = floor(cell / u_level.x) - u_tile.xy;
    if (owner.x < 0.0 || owner.y < 0.0 || owner.x >= u_level.z || owner.y >= u_level.w) discard;
    vec4 field = reliefField(ij);
    if (field.y < 0.5) discard;
    float v = field.x;
    float edge = clamp((v - u_cut) / u_feather, 0.0, 1.0);
    if (edge <= 0.0) discard;
    float shown = u_band > 0.0 ? (floor((v + u_bandOffset) / u_band) + 0.5) * u_band - u_bandOffset : v;
    float t = clamp((shown - u_range.x) / max(u_range.y - u_range.x, 1e-6), 0.0, 1.0);
    vec4 color = texture(u_cmap, vec2(t, 0.5));
    if (color.a <= 0.0) discard;
    // The surface's tangents on screen: position from the mesh, height from the interpolated slope.
    vec3 px = vec3(dFdx(v_merc), dot(v_slope, dFdx(v_ij)) * u_height);
    vec3 py = vec3(dFdy(v_merc), dot(v_slope, dFdy(v_ij)) * u_height);
    vec3 n = cross(px, py);
    float len = length(n);
    n = len > 0.0 ? n / len : vec3(0.0, 0.0, 1.0);
    if (n.z < 0.0) n = -n;
    float light = max(dot(n, normalize(LIGHT)), 0.0);
    // A flat surface keeps its colour (light ~0.70); slopes facing the light brighten, slopes away darken.
    float shade = 0.55 + 0.62 * light;
    fragColor = vec4(min(color.rgb * shade, vec3(1.0)), color.a * u_opacity * edge);
}
`;

export const MODEL_RELIEF_UNIFORMS = [
    'u_tex', 'u_cmap', 'u_range', 'u_opacity', 'u_level', 'u_tile', 'u_gridSize', 'u_vector', 'u_cut', 'u_feather', 'u_band', 'u_bandOffset',
    'u_height', 'u_skip', 'u_skipCount', 'u_worldShift',
] as const;
