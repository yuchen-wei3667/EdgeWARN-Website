import type { Colormap } from '@/types';
import { fieldInfo, fieldProduct, type VolumeField } from '@edgewarn/web-utils/mrms';

export const RAMP_SIZE = 256;

/** A field's colours over its colormap range: 256 RGBA entries, from `min` to `max`. */
export interface FieldScale {
    field: VolumeField;
    min: number;
    max: number;
    units: string;
    decimals: number;
    /** RGBA, `RAMP_SIZE` entries. */
    ramp: Uint8ClampedArray;
    /** CSS gradient of the ramp, for the colour bar. */
    gradient: string;
    /** Values below this are hidden (the catalog's display rule). */
    hideBelow: number | null;
    hideValues: readonly number[];
}

const FALLBACK_RANGE: Record<VolumeField, [number, number]> = { reflectivity: [0, 85], zdr: [-7.9, 7.9], rhohv: [0.2, 1.05] };

/** Colour at `value` the way the map shaders do it: thresholds, optionally blended, held past both ends. */
export function colorAtValue(colormap: Colormap, value: number): [number, number, number, number] {
    const t = colormap.thresholds;
    if (t.length === 0) return [128, 128, 128, 255];
    let i = 0;
    while (i < t.length - 1 && value >= t[i + 1].value) i++;
    const a = t[i];
    if (!colormap.interpolate || i === t.length - 1) return [...a.rgb, a.alpha ?? 255];
    const b = t[i + 1];
    const f = Math.min(Math.max((value - a.value) / (b.value - a.value || 1), 0), 1);
    return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f),
        Math.round((a.alpha ?? 255) + ((b.alpha ?? 255) - (a.alpha ?? 255)) * f),
    ];
}

export function buildFieldScale(field: VolumeField, colormaps: readonly Colormap[]): FieldScale {
    const info = fieldInfo(field);
    const product = fieldProduct(field);
    const colormap = colormaps.find((c) => c.type === info.colormapType) ?? null;
    const [min, max] = colormap?.range ?? FALLBACK_RANGE[field];
    const ramp = new Uint8ClampedArray(RAMP_SIZE * 4);
    const stops: string[] = [];
    for (let i = 0; i < RAMP_SIZE; i++) {
        const value = min + (i / (RAMP_SIZE - 1)) * (max - min);
        const [r, g, b, a] = colormap ? colorAtValue(colormap, value) : [i, i, i, 255];
        ramp.set([r, g, b, a], i * 4);
        if (i % 16 === 0 || i === RAMP_SIZE - 1) stops.push(`rgb(${r} ${g} ${b}) ${((i / (RAMP_SIZE - 1)) * 100).toFixed(1)}%`);
    }
    return {
        field, min, max, units: info.units, decimals: info.decimals, ramp,
        gradient: `linear-gradient(90deg, ${stops.join(', ')})`,
        hideBelow: product.hideBelow ?? null,
        hideValues: product.hideValues ?? [],
    };
}

/** Index into the ramp for a value (clamped). */
export const rampIndex = (scale: FieldScale, value: number): number =>
    Math.min(RAMP_SIZE - 1, Math.max(0, Math.round(((value - scale.min) / (scale.max - scale.min)) * (RAMP_SIZE - 1))));

/** True when the catalog's display rule hides the value (reflectivity of 0 dBZ or less, for example). */
export const isHidden = (scale: FieldScale, value: number): boolean =>
    Number.isNaN(value) || (scale.hideBelow !== null && value < scale.hideBelow) || scale.hideValues.includes(value);

export function formatValue(scale: FieldScale, value: number): string {
    if (Number.isNaN(value) || isHidden(scale, value)) return 'no echo';
    return `${value.toFixed(scale.decimals)}${scale.units ? ` ${scale.units}` : ''}`;
}
