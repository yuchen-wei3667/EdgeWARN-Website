import { clampToRange } from '../../../../utils/helpers/math';
/** Window placement maths for the floating panels. Every length is in rem, measured from the map's top-left corner. */

export type FloatingWindowId = 'layers' | 'models' | 'alerts' | 'connection' | 'volume' | 'cell' | 'compare' | 'runs' | 'help' | 'point' | 'ensemble'
    | 'location' | 'parcels' | 'export' | 'source' | 'profile';

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** The map area and the limits read from the `--ew-float-*` tokens. */
export interface FloatMetrics {
    boundsW: number;
    boundsH: number;
    barH: number;
    inset: number;
    gap: number;
    minW: number;
    minH: number;
    maxW: number;
    maxH: number;
    /** Keyboard resize increment, read from the floating-panel token block. */
    resizeStep: number;
    /** Width kept clear at the right edge for the map tools rail (windows that open at the bottom right). */
    toolClear?: number;
    sizes: Record<FloatingWindowId, { w: number; h: number }>;
}

/** Keeps the size inside the limits and the title bar inside the map. The body may hang off the bottom. */
export function clampRect(rect: Rect, m: FloatMetrics): Rect {
    const w = clampToRange(rect.w, Math.min(m.minW, m.boundsW), Math.min(m.maxW, m.boundsW));
    const h = clampToRange(rect.h, Math.min(m.minH, m.boundsH), Math.min(m.maxH, m.boundsH));
    return {
        x: clampToRange(rect.x, 0, m.boundsW - w),
        y: clampToRange(rect.y, 0, m.boundsH - m.barH),
        w,
        h,
    };
}

/**
 * Where a window opens before it has been moved: Layers top left, Models to its right, Alerts and the
 * split view's Right map layers top right, Connection top right below Alerts, Radar volume and Storm
 * cell bottom right beside the map tools.
 */
export function defaultRect(id: FloatingWindowId, m: FloatMetrics): Rect {
    const { w, h } = m.sizes[id];
    if (id === 'volume' || id === 'cell') {
        const height = Math.min(h, Math.max(m.minH, m.boundsH - 2 * m.inset));
        return clampRect({ x: m.boundsW - m.inset - (m.toolClear ?? 0) - w, y: m.boundsH - m.inset - height, w, h: height }, m);
    }
    const right = m.boundsW - m.inset - w;
    const below = m.inset + m.sizes.alerts.h + m.gap;
    const y = id === 'connection' ? below : m.inset;
    const fit = Math.max(m.minH, m.boundsH - y - m.inset);
    const x = id === 'layers' ? m.inset : id === 'models' ? m.inset + m.sizes.layers.w + m.gap : right;
    const rect = { x, y, w, h: Math.min(h, fit) };
    return clampRect(rect, m);
}

/** Position for a dragged window of width `w`. */
export function clampPosition(x: number, y: number, w: number, m: FloatMetrics): { x: number; y: number } {
    return { x: clampToRange(x, 0, m.boundsW - w), y: clampToRange(y, 0, m.boundsH - m.barH) };
}

const sameLength = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;

export const sameRect = (a: Rect, b: Rect): boolean => sameLength(a.x, b.x) && sameLength(a.y, b.y) && sameLength(a.w, b.w) && sameLength(a.h, b.h);
