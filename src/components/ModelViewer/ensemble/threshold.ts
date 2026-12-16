import type { Colormap } from '../../../types/index.ts';
import type { ModelFieldDef } from '@edgewarn/web-utils/models';
import type { ExceedThreshold } from '@edgewarn/web-utils/models';
import { convertMetersPerSecond, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { modelDisplayValue } from '../../Map/layers/models/modelColormap.ts';

export interface ThresholdUnits {
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
}

/** Round to three significant figures so a colormap stop reads as a number a person would type. */
const tidy = (value: number): number => Number(value.toPrecision(3));

/** Display value to stored value. Display is affine in stored (offset, scale, unit conversion), so two points fix it. */
export function storedFromDisplay(def: ModelFieldDef, units: ThresholdUnits, display: number): number {
    const toDisplay = modelDisplayValue(def, units);
    const zero = toDisplay(0);
    const slope = toDisplay(1) - zero;
    return slope === 0 ? display : (display - zero) / slope;
}

/** Stored value to the number a person sees, tidied for an input box. */
export const displayFromStored = (def: ModelFieldDef, units: ThresholdUnits, stored: number): number =>
    tidy(modelDisplayValue(def, units)(stored));

/** A few thresholds worth one click, in the units the person reads. */
export function thresholdPresets(def: ModelFieldDef, units: ThresholdUnits, display: Colormap): number[] {
    if (def.quantity === 'temperature') return units.tempUnit === 'F' ? [32, 70, 95] : [0, 20, 35];
    if (def.quantity === 'speed') return [10, 20, 30].map((ms) => tidy(convertMetersPerSecond(ms, units.windSpeedUnit)));
    const stops = [...new Set(display.thresholds.map((t) => tidy(t.value)))].sort((a, b) => a - b);
    if (stops.length <= 3) return stops;
    return [0.4, 0.6, 0.8].map((at) => stops[Math.round(at * (stops.length - 1))]);
}

/** Whether a typed value lies inside what the field's colormap spans, so the answer is not always 0% or 100%. */
export function thresholdInRange(display: Colormap, value: number): boolean {
    const [lo, hi] = display.range;
    return Number.isFinite(value) && value >= Math.min(lo, hi) && value <= Math.max(lo, hi);
}

/** "Chance that 2 m Temperature is above 35 °C" */
export function thresholdSentence(label: string, op: ExceedThreshold['op'], display: number, unit: string): string {
    return `Chance that ${label} is ${op === '>' ? 'above' : 'below'} ${display}${unit ? ` ${unit}` : ''}`;
}
