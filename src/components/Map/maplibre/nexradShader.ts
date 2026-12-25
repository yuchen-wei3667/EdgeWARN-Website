import { EARTH_RADIUS_M, EFFECTIVE_RADIUS_M, MERCATOR_RADIUS_M } from '@edgewarn/web-utils/nexrad';

export const NEXRAD_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;   // mercator unit coordinates of the quad corner
in vec2 a_local; // the same corner as mercator metres east/north of the site
uniform mat4 u_matrix;
out vec2 v_local;
void main() {
    v_local = a_local;
    gl_Position = u_matrix * vec4(a_pos, 0.0, 1.0);
}
`;

/** Half the angular width of the sweep-edge line. */
const NEXRAD_EDGE_HALF_WIDTH_DEG = 0.4;

/** Side length of the square azimuth lookup texture (3600 bins, 0.1 degree each). */
export const NEXRAD_LUT_SIDE = 60;

/**
 * One fragment = one map pixel: work out its (bearing, slant range) from the site, look up the radial row in the
 * azimuth table and the gate along it, and colour the raw code. The maths is `shaderGeometryFloat32` in
 * `@edgewarn/web-utils/nexrad`, which a test holds to the float64 reference.
 */
export const NEXRAD_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D u_tex;
uniform usampler2D u_lut;
uniform sampler2D u_cmap;
uniform vec2 u_siteRad;      // longitude, latitude (radians)
uniform float u_siteMercY;   // site mercator y (metres)
uniform float u_elev;        // radians
uniform vec3 u_gates;        // first gate (m), spacing (m), gate count
uniform vec2 u_scaleOffset;  // value = (code - offset) / scale
uniform vec2 u_range;        // colormap domain
uniform float u_floor;       // values at or below this are not drawn
uniform vec2 u_motion;       // storm motion (m/s toward east, north) taken off the velocity; zero for every other product
uniform vec4 u_fold;         // range-folded colour, w = 1 when drawn
uniform float u_opacity;
uniform float u_edge;        // sweep azimuth (degrees) to mark with a thin line while a cut is arriving; negative for none
in vec2 v_local;
out vec4 fragColor;
const float RM = ${MERCATOR_RADIUS_M.toFixed(1)};
const float RE = ${EARTH_RADIUS_M.toFixed(1)};
const float RE_EFF = ${EFFECTIVE_RADIUS_M.toFixed(1)};
const float PI = 3.14159265358979;
void main() {
    float lat = 2.0 * atan(exp((u_siteMercY + v_local.y) / RM)) - 0.5 * PI;
    float dLon = v_local.x / RM;
    float sLat = sin(0.5 * (lat - u_siteRad.y));
    float sLon = sin(0.5 * dLon);
    float cLat = cos(lat);
    float a = sLat * sLat + cos(u_siteRad.y) * cLat * sLon * sLon;
    float ground = 2.0 * RE * asin(min(1.0, sqrt(a)));
    float bearing = degrees(atan(sin(dLon) * cLat, cos(u_siteRad.y) * sin(lat) - sin(u_siteRad.y) * cLat * cos(dLon)));
    if (bearing < 0.0) bearing += 360.0;
    float phi = ground / RE_EFF;
    float slant = RE_EFF * sin(phi) / cos(u_elev + phi);
    float gate = floor((slant - u_gates.x) / u_gates.y + 0.5);
    if (gate < 0.0 || gate >= u_gates.z) discard;
    if (u_edge >= 0.0 && abs(mod(bearing - u_edge + 540.0, 360.0) - 180.0) < ${NEXRAD_EDGE_HALF_WIDTH_DEG.toFixed(2)}) {
        fragColor = vec4(1.0, 1.0, 1.0, 0.7 * u_opacity);
        return;
    }
    int bin = int(bearing * 10.0 + 0.5) % 3600;
    uint row = texelFetch(u_lut, ivec2(bin % ${NEXRAD_LUT_SIDE}, bin / ${NEXRAD_LUT_SIDE}), 0).r;
    if (row == 65535u) discard;
    uint code = texelFetch(u_tex, ivec2(int(gate), int(row)), 0).r;
    if (code == 0u) discard;
    if (code == 1u) {
        if (u_fold.w < 0.5) discard;
        fragColor = vec4(u_fold.rgb, u_opacity);
        return;
    }
    float value = (float(code) - u_scaleOffset.y) / u_scaleOffset.x;
    float azimuth = radians(bearing);
    value -= dot(u_motion, vec2(sin(azimuth), cos(azimuth))) * cos(u_elev);
    if (value <= u_floor) discard;
    float t = clamp((value - u_range.x) / (u_range.y - u_range.x), 0.0, 1.0);
    vec4 color = texture(u_cmap, vec2(t, 0.5));
    if (color.a <= 0.0) discard;
    fragColor = vec4(color.rgb, color.a * u_opacity);
}`;
