import { BEAM_HALF_WIDTH_RAD as BEAM_HALF_WIDTH } from '@edgewarn/web-utils/nexrad';

/** Ray-marching shader for the 3D volume view (WebGL2). One full-screen triangle; every pixel marches a ray through the box. */

export const volumeVertexShader = `#version 300 es
out vec2 v_ndc;
void main() {
    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    v_ndc = p * 2.0 - 1.0;
    gl_Position = vec4(v_ndc, 0.0, 1.0);
}`;


export const LOOK_VOLUME = 0;
export const LOOK_SHELLS = 1;
export const LOOK_SLICES = 2;

/** Slice heights (km) and shell thresholds (dBZ). */
export const SLICE_HEIGHTS_KM = [1, 3, 6, 10] as const;
export const SHELL_DBZ = [20, 40, 55] as const;
export const SHELL_ALPHA = [0.12, 0.35, 0.85] as const;
const DUAL_SHELL_DBZ = 35;
const DUAL_SHELL_ALPHA = 0.5;

const fragmentTemplate = (sampling: string, extraUniforms: string) => `#version 300 es
precision highp float;
precision highp sampler3D;
precision highp int;

in vec2 v_ndc;
out vec4 outColor;

uniform mat4 u_invViewProj;
uniform vec3 u_half;        // half width, half depth (km) and the stretched height of the box
uniform float u_stretch;
uniform vec4 u_km;          // heights where the level spacing changes
uniform float u_step;       // march step (km)
uniform float u_ref;        // step the opacities are tuned for (km)
uniform vec3 u_cell;        // one cell: x km, y km, z (stretched)
uniform sampler2D u_ramp;
uniform sampler2D u_reflRamp;
${extraUniforms}
uniform vec2 u_fieldRange;
uniform vec2 u_reflRange;
uniform float u_hide;       // hide below (dBZ)
uniform int u_look;
uniform bool u_dual;
uniform float u_gate;       // dual-pol is drawn only where reflectivity is at least this
uniform vec3 u_bg;
uniform vec3 u_land;
uniform float u_slices[4];
uniform vec3 u_shell;       // shell thresholds (dBZ)
uniform vec3 u_shellAlpha;

const int MAX_STEPS = 360;
const float MIN_COVER = 0.15;

${sampling}

vec3 rampColor(sampler2D ramp, float v01) {
    return texture(ramp, vec2((v01 * 255.0 + 0.5) / 256.0, 0.5)).rgb;
}

float reflDbz(vec3 p) {
    vec2 r = reflAt(p);
    return r.y < MIN_COVER ? -999.0 : mix(u_reflRange.x, u_reflRange.y, r.x);
}

// Colour and opacity of the field at a point (volume and slices).
vec4 shade(vec3 p, float dt, bool opaque) {
    vec2 f = fieldAt(p);
    if (f.y < MIN_COVER) return vec4(0.0);
    float cover = smoothstep(MIN_COVER, 0.6, f.y);
    float value = mix(u_fieldRange.x, u_fieldRange.y, f.x);
    float a;
    if (!u_dual) {
        if (value < u_hide) return vec4(0.0);
        a = clamp((value - u_hide) / 45.0 + 0.05, 0.05, 0.6);
    } else {
        vec2 r = reflAt(p);
        if (r.y < MIN_COVER || mix(u_reflRange.x, u_reflRange.y, r.x) < u_gate) return vec4(0.0);
        a = 0.32 * smoothstep(MIN_COVER, 0.6, r.y);
    }
    a *= cover;
    vec3 rgb = rampColor(u_ramp, f.x);
    if (opaque) return vec4(rgb, a > 0.0 ? 0.9 * cover : 0.0);
    return vec4(rgb, 1.0 - pow(1.0 - a, dt / u_ref));
}

vec3 surfaceNormal(vec3 p) {
    vec3 e = u_cell;
    vec3 g = vec3(
        reflDbz(p + vec3(e.x, 0.0, 0.0)) - reflDbz(p - vec3(e.x, 0.0, 0.0)),
        reflDbz(p + vec3(0.0, e.y, 0.0)) - reflDbz(p - vec3(0.0, e.y, 0.0)),
        reflDbz(p + vec3(0.0, 0.0, e.z)) - reflDbz(p - vec3(0.0, 0.0, e.z)));
    float l = length(g);
    return l < 1e-3 ? vec3(0.0, 0.0, 1.0) : -g / l;
}

void blend(inout vec3 c, inout float a, vec3 rgb, float k) {
    c += (1.0 - a) * k * rgb;
    a += (1.0 - a) * k;
}

void main() {
    vec4 pn = u_invViewProj * vec4(v_ndc, -1.0, 1.0);
    vec4 pf = u_invViewProj * vec4(v_ndc, 1.0, 1.0);
    vec3 ro = pn.xyz / pn.w;
    vec3 rd = normalize(pf.xyz / pf.w - ro);

    vec3 bmin = vec3(-u_half.xy, 0.0);
    vec3 bmax = vec3(u_half.xy, u_half.z);
    vec3 inv = 1.0 / rd;
    vec3 t0 = (bmin - ro) * inv;
    vec3 t1 = (bmax - ro) * inv;
    vec3 tmin = min(t0, t1);
    vec3 tmax = max(t0, t1);
    float tn = max(max(tmin.x, tmin.y), max(tmin.z, 0.0));
    float tf = min(min(tmax.x, tmax.y), tmax.z);
    if (tf <= tn) { outColor = vec4(u_bg, 1.0); return; }

    vec3 c = vec3(0.0);
    float a = 0.0;
    float kmLow = u_km.x, kmHigh = u_km.w;

    if (u_look == 2) {
        for (int q = 0; q < 4; q++) {
            if (abs(rd.z) < 1e-5) break;
            float z = (rd.z < 0.0 ? u_slices[3 - q] : u_slices[q]) * u_stretch;
            float t = (z - ro.z) / rd.z;
            if (t < tn || t > tf) continue;
            vec4 s = shade(ro + rd * t, u_ref, true);
            blend(c, a, s.rgb, s.a);
        }
    } else {
        float len = tf - tn;
        int steps = int(clamp(len / u_step, 8.0, float(MAX_STEPS)));
        float dt = len / float(steps);
        float prev = -999.0;
        for (int i = 0; i < MAX_STEPS; i++) {
            if (i >= steps || a > 0.97) break;
            vec3 p = ro + rd * (tn + (float(i) + 0.5) * dt);
            float km = p.z / u_stretch;
            if (km < kmLow || km > kmHigh) { prev = -999.0; continue; }
            if (u_look == 0) {
                vec4 s = shade(p, dt, false);
                blend(c, a, s.rgb, s.a);
            } else {
                float cur = reflDbz(p);
                if (i > 0 && prev > -900.0) {
                    for (int q = 0; q < 3; q++) {
                        if (u_dual && q > 0) break;
                        float th = max(u_dual ? ${DUAL_SHELL_DBZ.toFixed(1)} : u_shell[q], u_hide);
                        if (prev < th && cur >= th) {
                            vec3 n = surfaceNormal(p);
                            float lit = 0.4 + 0.6 * max(dot(n, normalize(vec3(0.35, 0.25, 0.9))), 0.0);
                            float alpha = u_dual ? ${DUAL_SHELL_ALPHA.toFixed(2)} : u_shellAlpha[q];
                            vec3 rgb;
                            if (u_dual) rgb = rampColor(u_ramp, fieldAt(p).x);
                            else rgb = rampColor(u_reflRamp, clamp((th - u_reflRange.x) / (u_reflRange.y - u_reflRange.x), 0.0, 1.0));
                            blend(c, a, rgb * lit, alpha);
                        }
                    }
                }
                prev = cur;
            }
        }
    }

    // Floor: the ray left through the bottom of the box. A dim column maximum shows where the storm is.
    vec3 base = u_bg;
    bool floorHit = rd.z < 0.0 && tmax.z <= min(tmax.x, tmax.y) + 1e-4;
    if (floorHit) {
        vec3 fp = ro + rd * tf;
        vec2 m = compositeAt(fp.xy);
        base = u_land;
        float dbz = mix(u_reflRange.x, u_reflRange.y, m.g > 0.5 ? m.r / m.g : 0.0);
        if (m.g > 0.5 && dbz >= 15.0) base = mix(base, rampColor(u_reflRamp, m.r / m.g), 0.35);
    }
    outColor = vec4(c + (1.0 - a) * base, 1.0);
}`;


const GRID_UNIFORMS = `uniform vec4 u_idx;         // level index at those heights
uniform float u_levels;
uniform sampler3D u_field;
uniform sampler3D u_refl;
uniform sampler2D u_comp;`;

const GRID_SAMPLING = `float levelIndex(float km) {
    if (km <= u_km.y) return mix(u_idx.x, u_idx.y, (km - u_km.x) / (u_km.y - u_km.x));
    if (km <= u_km.z) return mix(u_idx.y, u_idx.z, (km - u_km.y) / (u_km.z - u_km.y));
    return mix(u_idx.z, u_idx.w, (km - u_km.z) / (u_km.w - u_km.z));
}

vec3 texCoord(vec3 p) {
    return vec3(p.x / (2.0 * u_half.x) + 0.5, 0.5 - p.y / (2.0 * u_half.y), (levelIndex(p.z / u_stretch) + 0.5) / u_levels);
}

// Normalised interpolation: value / coverage, so cells without data do not pull the colour toward the scale's low end.
vec2 sampleField(sampler3D tex, vec3 tc) {
    vec2 s = texture(tex, tc).rg;
    return vec2(s.g > 0.002 ? clamp(s.r / s.g, 0.0, 1.0) : 0.0, s.g);
}

vec2 fieldAt(vec3 p) { return sampleField(u_field, texCoord(p)); }
vec2 reflAt(vec3 p) { return sampleField(u_refl, texCoord(p)); }
vec2 compositeAt(vec2 xy) { return texture(u_comp, vec2(xy.x / (2.0 * u_half.x) + 0.5, 0.5 - xy.y / (2.0 * u_half.y))).rg; }`;

export const volumeFragmentShader = fragmentTemplate(GRID_SAMPLING, GRID_UNIFORMS);

/** Most elevations the polar shader reads for one moment. */
export const POLAR_MAX_SWEEPS = 24;
/** Azimuth bins per sweep in the lookup (tenths of a degree). */
export const POLAR_AZIMUTH_BINS = 3600;
const EARTH_RADIUS_M = 6371008.8;

/**
 * Gate lookup for one moment. The sweeps stay on their polar grids: a sample point is turned into (ground range,
 * bearing) from the station, each elevation's beam height there is worked out with the 4/3 Earth model, and the two
 * elevations around the point's height are read gate by gate and blended by height.
 */
const polarMoment = (m: 0 | 1) => `
uniform int u_n${m};
uniform float u_maxG${m};                          // ground range (m) of the farthest gate kept
uniform vec4 u_geomA${m}[${POLAR_MAX_SWEEPS}];   // sin(elevation), cos(elevation), first gate (m), gate spacing (m)
uniform vec4 u_geomB${m}[${POLAR_MAX_SWEEPS}];   // gates, scale, offset
uniform highp usampler2DArray u_data${m};
uniform highp usampler2D u_az${m};

// Value (x) and whether there is one (y) at a slant range along a bearing (degrees) of sweep s.
vec2 gateValue${m}(int s, float slant, float bearingDeg) {
    vec4 a = u_geomA${m}[s];
    vec4 b = u_geomB${m}[s];
    float gate = floor((slant - a.z) / a.w + 0.5);
    if (gate < 0.0 || gate >= b.x) return vec2(0.0);
    uint row = texelFetch(u_az${m}, ivec2(int(floor(bearingDeg * 10.0 + 0.5)) % ${POLAR_AZIMUTH_BINS}, s), 0).r;
    if (row == 65535u) return vec2(0.0);
    uint code = texelFetch(u_data${m}, ivec3(int(gate), int(row), s), 0).r;
    if (code < 2u) return vec2(0.0);
    return vec2((float(code) - b.z) / b.y, 1.0);
}

float slantOf${m}(int s, float sinPhi, float cosPhi) {
    vec4 a = u_geomA${m}[s];
    return R_EFF * sinPhi / (a.y * cosPhi - a.x * sinPhi);
}

float beamKm${m}(int s, float slant) {
    float sinE = u_geomA${m}[s].x;
    return (sqrt(slant * slant + 2.0 * R_EFF * slant * sinE + R_EFF * R_EFF) - R_EFF) / 1000.0 + u_siteKm;
}

// Value at height zKm above a ground range and bearing: the polar twin of polarValueAt in @edgewarn/web-utils/nexrad.
vec2 polarValue${m}(float ground, float bearingDeg, float zKm) {
    if (u_n${m} == 0 || ground > u_maxG${m}) return vec2(0.0);
    float phi = ground / R_EFF;
    float sp = sin(phi), cp = cos(phi);
    // Above the highest beam there is nothing: one elevation settles it without walking the rest.
    int top = u_n${m} - 1;
    float topSlant = slantOf${m}(top, sp, cp);
    if (zKm > beamKm${m}(top, topSlant) + topSlant * ${BEAM_HALF_WIDTH.toFixed(6)} / 1000.0) return vec2(0.0);
    int lo = -1;
    float hLo = 0.0, slantLo = 0.0;
    for (int s = 0; s < ${POLAR_MAX_SWEEPS}; s++) {
        if (s >= u_n${m}) break;
        float slant = slantOf${m}(s, sp, cp);
        float h = beamKm${m}(s, slant);
        if (h > zKm) {
            if (lo < 0) {
                if (zKm < h - slant * ${BEAM_HALF_WIDTH.toFixed(6)} / 1000.0) return vec2(0.0);
                return gateValue${m}(s, slant, bearingDeg);
            }
            vec2 a = gateValue${m}(lo, slantLo, bearingDeg);
            vec2 b = gateValue${m}(s, slant, bearingDeg);
            float t = (zKm - hLo) / (h - hLo);
            if (a.y > 0.5 && b.y > 0.5) return vec2(mix(a.x, b.x, t), 1.0);
            if (a.y > 0.5 && t < 0.5) return a;
            if (b.y > 0.5 && t >= 0.5) return b;
            return vec2(0.0);
        }
        lo = s; hLo = h; slantLo = slant;
    }
    if (lo < 0) return vec2(0.0);
    if (zKm > hLo + slantLo * ${BEAM_HALF_WIDTH.toFixed(6)} / 1000.0) return vec2(0.0);
    return gateValue${m}(lo, slantLo, bearingDeg);
}`;

/** Cells along each side of the range and bearing table covering the box. */
export const POLAR_GEO_SIZE = 192;

const POLAR_UNIFORMS = `uniform float u_siteKm;    // station height above sea level (km)
uniform highp sampler2D u_geo;  // ground range (m) and bearing (degrees) from the station to each cell of the box floor
const float R_EFF = ${(EARTH_RADIUS_M * (4 / 3)).toFixed(1)};
${polarMoment(0)}
${polarMoment(1)}`;

const POLAR_SAMPLING = `// Ground range (m) and bearing (degrees, clockwise from north) from the station to a scene point.
// The table is worked out once per box in double precision, so a sample costs one fetch.
void groundOf(vec2 xy, out float ground, out float bearingDeg) {
    vec2 t = clamp(xy / (2.0 * u_half.xy) + 0.5, 0.0, 0.9999);
    vec2 g = texelFetch(u_geo, ivec2(t * float(${POLAR_GEO_SIZE})), 0).rg;
    ground = g.x;
    bearingDeg = g.y;
}

vec2 scaled(vec2 v, vec2 range) {
    return v.y > 0.5 ? vec2(clamp((v.x - range.x) / (range.y - range.x), 0.0, 1.0), 1.0) : vec2(0.0);
}

vec2 fieldAt(vec3 p) {
    float g, b;
    groundOf(p.xy, g, b);
    return scaled(polarValue0(g, b, p.z / u_stretch), u_fieldRange);
}

vec2 reflAt(vec3 p) {
    float g, b;
    groundOf(p.xy, g, b);
    return scaled(polarValue1(g, b, p.z / u_stretch), u_reflRange);
}

// Strongest echo any elevation has above the point: the dim column maximum on the floor.
vec2 compositeAt(vec2 xy) {
    float g, b;
    groundOf(xy, g, b);
    if (g > u_maxG1) return vec2(0.0);
    float phi = g / R_EFF;
    float sp = sin(phi), cp = cos(phi);
    float best = -1.0e9;
    bool found = false;
    for (int s = 0; s < ${POLAR_MAX_SWEEPS}; s++) {
        if (s >= u_n1) break;
        vec2 v = gateValue1(s, slantOf1(s, sp, cp), b);
        if (v.y > 0.5 && v.x > best) { best = v.x; found = true; }
    }
    return found ? scaled(vec2(best, 1.0), u_reflRange) : vec2(0.0);
}`;

export const polarFragmentShader = fragmentTemplate(POLAR_SAMPLING, POLAR_UNIFORMS);
