'use client';

import type { Map as MapLibreMap } from 'maplibre-gl';
import { toRad } from '@edgewarn/web-utils/geo';

export const TVS_ICON_ID = 'nexrad-tvs-icon';
export const ETVS_ICON_ID = 'nexrad-etvs-icon';

const ICON_PIXEL_RATIO = 2;
/** Canvas size in device pixels: 24 CSS pixels at the pixel ratio above. */
const ICON_SIZE = 48;
const ARC_RADIUS = 14;
const ARC_START_DEG = 215;
const ARC_END_DEG = 325;
const STROKE_WIDTH = 5;
const OUTLINE_WIDTH = 9;
const ARROWHEAD_LENGTH = 11;
const ARROWHEAD_HALF_WIDTH = 8;
const OUTLINE_COLOR = '#0b1220';

/** One half-turn arrow: an arc swept clockwise with its head at the end. */
function drawArrow(context: CanvasRenderingContext2D, centre: number, color: string, headGrow: number): void {
    const end = toRad(ARC_END_DEG);
    context.beginPath();
    context.arc(centre, centre, ARC_RADIUS, toRad(ARC_START_DEG), end);
    context.stroke();
    // The head points along the clockwise tangent at the arc's end.
    const tip = {
        x: centre + ARC_RADIUS * Math.cos(end) - Math.sin(end) * (ARROWHEAD_LENGTH + headGrow),
        y: centre + ARC_RADIUS * Math.sin(end) + Math.cos(end) * (ARROWHEAD_LENGTH + headGrow),
    };
    const half = ARROWHEAD_HALF_WIDTH + headGrow;
    const normal = { x: Math.cos(end), y: Math.sin(end) };
    const base = { x: centre + ARC_RADIUS * Math.cos(end), y: centre + ARC_RADIUS * Math.sin(end) };
    context.beginPath();
    context.moveTo(base.x + normal.x * half, base.y + normal.y * half);
    context.lineTo(tip.x, tip.y);
    context.lineTo(base.x - normal.x * half, base.y - normal.y * half);
    context.closePath();
    context.fillStyle = color;
    context.fill();
}

/** Two semicircular arrows, one the other turned half a revolution, so the pair reads as rotating. */
function drawRotation(context: CanvasRenderingContext2D, color: string): void {
    const centre = ICON_SIZE / 2;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    for (const [stroke, width, grow] of [[OUTLINE_COLOR, OUTLINE_WIDTH, 2], [color, STROKE_WIDTH, 0]] as const) {
        context.strokeStyle = stroke;
        context.lineWidth = width;
        for (const turn of [0, Math.PI]) {
            context.save();
            context.translate(centre, centre);
            context.rotate(turn);
            context.translate(-centre, -centre);
            drawArrow(context, centre, stroke, grow);
            context.restore();
        }
    }
}

function ensureIcon(map: MapLibreMap, id: string, color: string): void {
    if (map.hasImage(id)) return;
    try {
        const canvas = document.createElement('canvas');
        canvas.width = ICON_SIZE;
        canvas.height = ICON_SIZE;
        const context = canvas.getContext('2d');
        if (!context) return;
        drawRotation(context, color);
        map.addImage(id, context.getImageData(0, 0, ICON_SIZE, ICON_SIZE), { pixelRatio: ICON_PIXEL_RATIO });
    } catch {
        // Image may have been added concurrently, or the style is mid-reload.
    }
}

/** Register the TVS and ETVS marker images; safe to call again after a style reload. */
export function ensureTvsIcons(map: MapLibreMap, tvsColor: string, etvsColor: string): void {
    ensureIcon(map, TVS_ICON_ID, tvsColor);
    ensureIcon(map, ETVS_ICON_ID, etvsColor);
}
