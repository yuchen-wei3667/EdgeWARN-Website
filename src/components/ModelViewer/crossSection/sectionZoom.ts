import { clampToRange } from '@/utils/helpers/math';
import type { SectionGrid } from '@/utils/models/crossSection';
import type { PlotArea, SectionView } from './sectionDraw';

/**
 * Zooming the cross section. A window is the part of the section on screen as fractions of it: distance from A (0) to
 * B (1), and height from the bottom level (0) to the top one (1) on the plot's log-pressure axis, so a window means
 * the same place at any hour and for any field. All pure; `useSectionZoom` holds the gestures.
 */
export interface ZoomWindow { x0: number; x1: number; y0: number; y1: number }

export const FULL_WINDOW: ZoomWindow = { x0: 0, x1: 1, y0: 0, y1: 1 };
/** Closest zoom on each axis: near the ground, about 1000 to 750 hPa. */
export const MAX_ZOOM = 8;

export const isFull = (w: ZoomWindow): boolean => w.x1 - w.x0 >= 1 && w.y1 - w.y0 >= 1;
export const isClosest = (w: ZoomWindow): boolean => Math.max(w.x1 - w.x0, w.y1 - w.y0) <= 1 / MAX_ZOOM + 1e-9;

/** A span of `size` from `from`, moved inside 0 to 1. */
function within(from: number, size: number): [number, number] {
    const start = clampToRange(from, 0, 1 - size);
    return [start, start + size];
}

/** Zooms by a factor on each axis, keeping the point at (`ax`, `ay`) of the view (fractions from its bottom left) where it is. */
export function zoomAbout(w: ZoomWindow, factorX: number, factorY: number, ax: number, ay: number): ZoomWindow {
    const axis = (low: number, high: number, factor: number, at: number) => {
        const size = clampToRange((high - low) / factor, 1 / MAX_ZOOM, 1);
        return within(low + at * (high - low) - at * size, size);
    };
    const [x0, x1] = axis(w.x0, w.x1, factorX, ax), [y0, y1] = axis(w.y0, w.y1, factorY, ay);
    return { x0, x1, y0, y1 };
}

/** Moves the view by fractions of its own width and height, stopping at the section's edges. */
export function panBy(w: ZoomWindow, dx: number, dy: number): ZoomWindow {
    const [x0, x1] = within(w.x0 + dx * (w.x1 - w.x0), w.x1 - w.x0), [y0, y1] = within(w.y0 + dy * (w.y1 - w.y0), w.y1 - w.y0);
    return { x0, x1, y0, y1 };
}

export function between(from: ZoomWindow, to: ZoomWindow, f: number): ZoomWindow {
    const at = (a: number, b: number) => a + (b - a) * f;
    return { x0: at(from.x0, to.x0), x1: at(from.x1, to.x1), y0: at(from.y0, to.y0), y1: at(from.y1, to.y1) };
}

/** The distances and pressures a window covers. */
export function viewOf(w: ZoomWindow, grid: SectionGrid): SectionView {
    const km = grid.km[grid.km.length - 1] || 1, bottom = grid.levels[0], top = grid.levels[grid.levels.length - 1];
    const pressure = (f: number) => bottom * Math.pow(top / bottom, f);
    return { km0: w.x0 * km, km1: w.x1 * km, p0: pressure(w.y0), p1: pressure(w.y1) };
}

/** Which part of the canvas a point is over: the plot, the labels of one axis, or neither. */
export function zoneAt(x: number, y: number, area: PlotArea): 'plot' | 'pressure' | 'distance' | null {
    const isAcross = x >= area.x0 && x <= area.x1, isUp = y >= area.y0 && y <= area.y1;
    return isAcross && isUp ? 'plot' : isUp && x < area.x0 ? 'pressure' : isAcross && y > area.y1 ? 'distance' : null;
}

/** A wheel's lines and pages in pixels, and how fast each zooms: a trackpad pinch comes as small steps with Ctrl held. */
const LINE_PX = 16;
const WHEEL_RATE = 0.002;
const PINCH_RATE = 0.01;
/** The most one event may zoom, as an exponent, so a flung wheel never jumps. */
const WHEEL_LIMIT = 0.4;

export function wheelFactor(event: Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>, pagePx: number): number {
    const px = event.deltaY * (event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? pagePx : 1);
    return Math.exp(clampToRange(-px * (event.ctrlKey ? PINCH_RATE : WHEEL_RATE), -WHEEL_LIMIT, WHEEL_LIMIT));
}
