/** Numeric helpers shared across the app. Imports nothing (see `format.ts`). */

/** True for a number that is neither NaN nor infinite (and false for anything that is not a number). */
export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * `value` held inside [low, high]. When the range is empty (high < low), low wins: a panel larger than
 * the viewport keeps its top-left corner on screen. Use `clamp` from `@edgewarn/web-utils/geo` when the
 * range is always valid.
 */
export const clampToRange = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high));

/** Median of the values (the mean of the middle two for an even count), or null when there are none. */
export function median(values: readonly number[]): number | null {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
