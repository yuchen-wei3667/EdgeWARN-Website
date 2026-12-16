import type { PointerEvent as ReactPointerEvent } from 'react';

/** A pointer position in the user units of an SVG, whatever the size it is drawn at. Null when the SVG has no screen matrix. */
export function svgPoint(svg: SVGSVGElement, event: Pick<ReactPointerEvent, 'clientX' | 'clientY'>): { x: number; y: number } | null {
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(matrix.inverse());
    return { x: local.x, y: local.y };
}
