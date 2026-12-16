import { clampToRange } from '../../../../utils/helpers/math';
/** Where the tour card sits next to the thing it explains. All lengths are viewport pixels. */

export interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
}

interface CardPlacement {
    x: number;
    y: number;
    /** The card sits left of the target, so its arrow is on the right edge. */
    flip: boolean;
    /** Where the arrow points, measured down from the card's top edge. */
    arrowY: number;
}

export const sameBox = (a: Box | null, b: Box | null): boolean => (a === b) || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/**
 * Prefers the right of the window that holds the target (the right of the target itself on the rail),
 * so the card never covers the window being explained. With no room there it goes to the left, and
 * with no room on either side it stays inside the viewport and overlaps.
 */
export function placeCard(input: { target: Box; host: Box | null; view: { w: number; h: number }; card: { w: number; h: number }; gap: number; edge: number }): CardPlacement {
    const { target, host, view, card, gap, edge } = input;
    const around = host ?? target;
    const right = around.x + around.w + gap;
    const left = around.x - gap - card.w;
    const fitsRight = right + card.w <= view.w - edge;
    const flip = !fitsRight && left >= edge;
    const x = clampToRange(fitsRight ? right : flip ? left : right, edge, view.w - edge - card.w);
    const y = clampToRange(target.y - gap / 3, edge, view.h - edge - card.h);
    const arrowY = clampToRange(target.y + target.h / 2 - y, gap, card.h - gap);
    return { x, y, flip, arrowY };
}
