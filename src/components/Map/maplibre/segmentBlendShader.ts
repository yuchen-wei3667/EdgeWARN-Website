import type { Colormap } from '@/types';

const glFloat = (value: number) => (Number.isInteger(value) ? `${value}.0` : String(value));

/**
 * GLSL for a colormap with `segments`, which packs several ramps into one value range (precipitation
 * type, `value = type x span + amount`):
 * `float segmentBlend(vec4 values, vec4 near, vec4 blend, float total)` blends four bilinear taps so
 * the segment holding the most bilinear weight among the valid taps wins and only the offsets inside
 * each tap's own segment are blended. Intensity is smooth while the segment edge stays sharp.
 *
 * `near` is the bilinear weight of each tap times 1 for a tap with data and 0 for one without; it picks
 * the segment (a tap without data never votes). `blend` weighs the offsets and `total` is what they are divided by: `near` and its sum to
 * blend valid taps only, or the plain bilinear weights and 1 to count a tap without data as amount 0
 * (its value must then be 0), so the amount ramps to 0 across the edge. Empty string when the colormap
 * has no segments.
 */
export function segmentBlendFunctions(colormap: Colormap | null): string {
    const starts = (colormap?.segments ?? []).map((segment) => segment.value).sort((a, b) => b - a);
    if (starts.length === 0) return '';
    return `
float segmentStart(float v) { ${starts.map((s) => `if (v >= ${glFloat(s)}) return ${glFloat(s)};`).join(' ')} return ${glFloat(starts[starts.length - 1])}; }
float segmentBlend(vec4 values, vec4 near, vec4 blend, float total) {
    vec4 starts = vec4(segmentStart(values.x), segmentStart(values.y), segmentStart(values.z), segmentStart(values.w));
    // Each tap's vote is the weight of every valid tap in its segment, so the segment edge follows the smooth
    // half-weight contour between the types instead of the grid's staircase.
    vec4 votes = vec4(
        dot(near, vec4(equal(starts, vec4(starts.x)))), dot(near, vec4(equal(starts, vec4(starts.y)))),
        dot(near, vec4(equal(starts, vec4(starts.z)))), dot(near, vec4(equal(starts, vec4(starts.w)))));
    votes *= sign(near);
    float pick = max(max(votes.x, votes.y), max(votes.z, votes.w));
    float start = votes.x == pick ? starts.x : votes.y == pick ? starts.y : votes.z == pick ? starts.z : starts.w;
    return start + dot(blend, values - starts) / total;
}`;
}

/** A key that changes exactly when `segmentBlendFunctions` would, so a program can be rebuilt for it. */
export const segmentsKey = (colormap: Colormap | null): string =>
    (colormap?.segments ?? []).map((segment) => segment.value).join(',');
