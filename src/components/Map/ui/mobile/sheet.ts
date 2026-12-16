export type Detent = 'closed' | 'half' | 'full';

/** Share of the map the half detent covers. */
const HALF = 0.5;
/** A drag has to travel this far (px) before it moves the sheet, so a tap on a header button stays a tap. */
export const DRAG_SLOP = 10;

/**
 * The sheet's translateY at each detent, for a sheet `sheetHeight` tall inside a map `areaHeight` tall.
 * With reduced motion the sheet fades in place, so closed sits where half does.
 */
export function detentOffsets(sheetHeight: number, areaHeight: number, reducedMotion = false): Record<Detent, number> {
    const half = Math.max(0, sheetHeight - areaHeight * HALF);
    return { closed: reducedMotion ? half : sheetHeight, half, full: 0 };
}

/** The detent nearest where the sheet would come to rest (its position plus the projected flick). */
export function pickDetent(projected: number, offsets: Record<Detent, number>): Detent {
    return (Object.keys(offsets) as Detent[]).reduce((best, detent) =>
        Math.abs(offsets[detent] - projected) < Math.abs(offsets[best] - projected) ? detent : best, 'half');
}

/** How far the scrim is drawn: none at half (the map stays usable), all at full. */
export function scrimShare(offset: number, offsets: Record<Detent, number>): number {
    const span = offsets.half - offsets.full;
    if (span <= 0) return offset <= offsets.full ? 1 : 0;
    return Math.min(1, Math.max(0, (offsets.half - offset) / span));
}

/** A gesture claims an axis once it passes the slop: vertical only when it moved more down than across. */
export function lockAxis(dx: number, dy: number, slop = DRAG_SLOP): 'x' | 'y' | null {
    if (Math.hypot(dx, dy) < slop) return null;
    return Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
}
