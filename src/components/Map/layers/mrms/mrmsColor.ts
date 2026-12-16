import type { Colormap } from '@/types';

type Rgba = [number, number, number, number];

/** CPU twin of `scalarColorFunction`: step or interpolated colour for a physical value. */
export function colormapColor(colormap: Colormap | null, value: number): Rgba {
    const t = colormap?.thresholds ?? [];
    if (t.length === 0) {
        const grey = Math.max(0, Math.min(255, Math.floor(value + 0.5)));
        return [grey, grey, grey, 255];
    }
    let lo = 0;
    for (let i = 1; i < t.length; i++) { if (value >= t[i].value) lo = i; else break; }
    const a = t[lo];
    const colour = (c: typeof a): Rgba => [c.rgb[0], c.rgb[1], c.rgb[2], c.alpha ?? 255];
    if (!colormap?.interpolate || lo === t.length - 1) return colour(a);
    const b = t[lo + 1];
    const f = Math.max(0, Math.min(1, (value - a.value) / (b.value - a.value || 1)));
    const ca = colour(a), cb = colour(b);
    return [0, 1, 2, 3].map((k) => Math.floor(ca[k] + (cb[k] - ca[k]) * f + 0.5)) as Rgba;
}
