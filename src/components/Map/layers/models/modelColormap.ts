import type { Colormap } from '../../../../types/index.ts';
import type { ModelFieldDef } from '@edgewarn/web-utils/models';
import type { EnsembleProduct } from '@edgewarn/web-utils/models';
import type { ValueTransform } from '@edgewarn/web-utils/grib2';
import { convertMetersPerSecond, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { COMPARE_RANGE_FRACTION } from '../../../../config/models.ts';
import { createColormapTextureData, findColormapByKey } from '@edgewarn/web-utils/colormap';

export const MODEL_COLORMAP_TEXTURE_SIZE = 256;

interface ModelUnitSettings {
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
}

export interface ModelResolvedColormap {
    product?: EnsembleProduct;
    /** Overrides an absolute field's no-data floor for statistics such as spread. */
    floor?: number;
    /** Thresholds in stored units: what the shader's colormap texture spans. */
    stored: Colormap;
    /** Legend thresholds: physical display units, or normalized 0–1 for spread. */
    display: Colormap;
    /** RGBA8 bytes of the 1D colormap texture across `stored.range`. */
    texture: Uint8Array;
    /** Whether the bundled colormap was missing and a grey ramp stands in. */
    fallback: boolean;
}

const affine = (t: ValueTransform | undefined) => (v: number) => v * (t?.scale ?? 1) + (t?.offset ?? 0);

function mapColormap(colormap: Colormap, f: (v: number) => number, units: string): Colormap {
    const range: [number, number] = [f(colormap.range[0]), f(colormap.range[1])];
    if (range[0] > range[1]) range.reverse();
    return {
        ...colormap, units, range,
        thresholds: colormap.thresholds.map((t) => ({ ...t, value: f(t.value) })),
        ...(colormap.segments ? { segments: colormap.segments.map((s) => ({ ...s, value: f(s.value) })) } : {}),
    };
}

/** Stored -> display value. Spread converts differences, so absolute-value offsets do not apply. */
export function modelDisplayValue(def: ModelFieldDef, units: ModelUnitSettings, product: EnsembleProduct = 'mean'): (stored: number) => number {
    if (product === 'nsprd' || product === 'exceed') return (v) => v;
    if (product === 'sprd') {
        const scale = Math.abs(def.display?.scale ?? 1);
        if (def.quantity === 'temperature' && units.tempUnit === 'F') return (v) => v * scale * 9 / 5;
        if (def.quantity === 'speed') return (v) => convertMetersPerSecond(v * scale, units.windSpeedUnit);
        return (v) => v * scale;
    }
    const base = affine(def.display);
    // A difference of absolute values is a difference of degrees: it scales like spread and never takes the +32.
    if (def.derived?.valueKind === 'delta') {
        if (def.quantity === 'temperature' && units.tempUnit === 'F') return (v) => v * 9 / 5;
        if (def.quantity === 'speed') return (v) => convertMetersPerSecond(v, units.windSpeedUnit);
        return (v) => v;
    }
    if (def.quantity === 'temperature' && units.tempUnit === 'F') return (v) => base(v) * 9 / 5 + 32;
    if (def.quantity === 'speed') return (v) => convertMetersPerSecond(base(v), units.windSpeedUnit);
    return base;
}

export function modelDisplayUnits(def: ModelFieldDef, units: ModelUnitSettings, product: EnsembleProduct = 'mean'): string {
    if (product === 'nsprd') return '× climatological mean spread';
    if (product === 'exceed') return '%';
    if (def.quantity === 'temperature') return `°${units.tempUnit}`;
    if (def.quantity === 'speed') return units.windSpeedUnit;
    return def.units;
}

/**
 * The field's bundled colormap moved into stored units (and stretched onto a per-field range when
 * the catalog asks), plus a display copy for the legend and the shader's colormap texture.
 */
export function resolveModelColormap(def: ModelFieldDef, colormaps: readonly Colormap[], units: ModelUnitSettings, product: EnsembleProduct = 'mean'): ModelResolvedColormap {
    const base = findColormapByKey([...colormaps], def.colormap.name);
    const spreadRamp = product === 'sprd' || product === 'nsprd'
        ? findColormapByKey([...colormaps], 'Model_Ensemble_Spread')
        : null;
    const probabilityRamp = product === 'exceed' ? findColormapByKey([...colormaps], 'MRMS_Probability') : null;
    let stored: Colormap;
    if (base) {
        stored = mapColormap(base, affine(def.colormap.toStored), def.units);
        const target = def.colormap.range;
        if (target) {
            const [a, b] = stored.range;
            const span = b - a || 1;
            stored = mapColormap(stored, (v) => target[0] + (v - a) / span * (target[1] - target[0]), def.units);
        }
    } else {
        stored = {
            name: def.label, description: `${def.label} (grey fallback)`, type: 'model_grayscale', units: def.units, interpolate: true,
            range: [0, 1], thresholds: [{ value: 0, rgb: [32, 32, 32] }, { value: 1, rgb: [240, 240, 240] }],
        };
    }
    if (product === 'sprd' || product === 'nsprd') {
        // Raw spread retains physical units; normalized spread is a ratio to the trailing climatology.
        const high = product === 'nsprd' ? 2
            : def.quantity === 'temperature' ? 10
                : def.quantity === 'speed' ? 15
                    : (stored.range[1] - stored.range[0]) / 4 || 1;
        const sequential = spreadRamp ?? { ...stored, range: [0, 1] as [number, number], thresholds: [
            { value: 0, rgb: [32, 32, 32] as [number, number, number] },
            { value: 1, rgb: [240, 240, 240] as [number, number, number] },
        ] };
        stored = mapColormap(sequential, (v) => v * high, product === 'nsprd' ? 'ratio' : def.units);
    }
    if (product === 'exceed') {
        stored = probabilityRamp ?? { ...stored, units: '%', range: [0, 100], thresholds: [
            { value: 0, rgb: [32, 32, 32] }, { value: 100, rgb: [240, 240, 240] },
        ] };
    }
    const diverging = def.derived?.valueKind === 'delta' || def.derived?.valueKind === 'percent';
    if (def.derived && diverging) {
        // The bundled difference ramp spans -1..1; its half range is a share of the operand's own span unless the person set one.
        const own = findColormapByKey([...colormaps], def.derived.source.name);
        const span = def.derived.span ?? (own ? (own.range[1] - own.range[0]) * def.derived.sourceScale : 1);
        const half = def.derived.half ?? COMPARE_RANGE_FRACTION * span;
        stored = mapColormap(stored, (v) => v * half, def.units);
    }
    const toDisplay = modelDisplayValue(def, units, product);
    const display = {
        ...mapColormap(stored, toDisplay, modelDisplayUnits(def, units, product)),
        name: product === 'nsprd' ? `${def.label} · Normalized spread` : product === 'sprd' ? `${def.label} · Spread (sd)` : def.label,
        ...(product === 'nsprd' ? { description: 'Current ensemble standard deviation divided by the average spread from the previous 30 runs at the same lead. 1 equals the recent average.' } : {}),
    };
    return {
        product,
        // Zero spread is valid data; do not fade it out with the absolute field's no-data mask.
        ...(product === 'sprd' || product === 'nsprd' || product === 'exceed' || diverging ? { floor: -Infinity } : {}),
        stored,
        display,
        texture: createColormapTextureData(stored, stored.range, MODEL_COLORMAP_TEXTURE_SIZE),
        fallback: product === 'exceed' ? !probabilityRamp : product === 'sprd' || product === 'nsprd' ? !spreadRamp : !base,
    };
}
