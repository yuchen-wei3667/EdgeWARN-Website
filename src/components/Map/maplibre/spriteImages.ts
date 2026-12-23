'use client';

import type { Map as MapLibreMap } from 'maplibre-gl';
import { drawBolt } from '@/utils/lightning/bolt';

function drawToImageData(size: number, draw: (context: CanvasRenderingContext2D, size: number) => void): ImageData | null {
    try {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.clearRect(0, 0, size, size);
        draw(context, size);
        return context.getImageData(0, 0, size, size);
    } catch {
        return null;
    }
}

function ensureImage(
    map: MapLibreMap,
    id: string,
    size: number,
    draw: (context: CanvasRenderingContext2D, size: number) => void,
    pixelRatio = 1,
): void {
    if (map.hasImage(id)) return;
    const image = drawToImageData(size, draw);
    if (!image) return;
    try {
        map.addImage(id, image, { pixelRatio });
    } catch {
        // Image may have been added concurrently.
    }
}

/*
 * Point-observation shapes. METAR stations stay circles; the other station networks get their own
 * outline so a mixed map reads at a glance: CoCoRaHS gauges are diamonds, USGS stream gauges drops.
 * Drawn at twice the size they show at (pixelRatio 2) so edges stay sharp on dense screens.
 */
const MARKER_PX = 32;
const MARKER_RATIO = 2;

/** Diamond point marker (CoCoRaHS rain gauges), outlined in its own colour like the old dots. */
export function ensureDiamondImage(map: MapLibreMap, id: string, color: string): void {
    ensureImage(map, id, MARKER_PX, (context, size) => {
        const mid = size / 2;
        const reach = mid - 3;
        context.beginPath();
        context.moveTo(mid, mid - reach);
        context.lineTo(mid + reach, mid);
        context.lineTo(mid, mid + reach);
        context.lineTo(mid - reach, mid);
        context.closePath();
        context.fillStyle = color;
        context.fill();
        context.lineJoin = 'round';
        context.lineWidth = 3;
        context.strokeStyle = color;
        context.stroke();
    }, MARKER_RATIO);
}

/** Water-drop point marker (USGS stream gauges), white outline like the other gauge dots. */
export function ensureDropImage(map: MapLibreMap, id: string, color: string): void {
    ensureImage(map, id, MARKER_PX, (context, size) => {
        const mid = size / 2;
        const radius = size * 0.28;
        const centreY = size * 0.62;
        // A circle with its top drawn up to a point.
        context.beginPath();
        context.moveTo(mid, 3);
        context.bezierCurveTo(mid + radius * 0.45, centreY - radius * 1.25, mid + radius, centreY - radius * 0.55, mid + radius, centreY);
        context.arc(mid, centreY, radius, 0, Math.PI);
        context.bezierCurveTo(mid - radius, centreY - radius * 0.55, mid - radius * 0.45, centreY - radius * 1.25, mid, 3);
        context.closePath();
        context.fillStyle = color;
        context.fill();
        context.lineJoin = 'round';
        context.lineWidth = 2.5;
        context.strokeStyle = '#ffffff';
        context.stroke();
    }, MARKER_RATIO);
}

/** River tube, in the marker's own pixels: a slim upright gauge, with clear space around it to press. */
const TUBE_PX = 60;
const TUBE_W = 18;
const TUBE_H = 50;
const TUBE_TICK = 5;

export interface RiverTube {
    /** How full, 0..1, and the colour of the water. Null for a gauge with no current reading. */
    now: { level: number; color: string } | null;
    /** The forecast level above it, drawn as a paler fill with a solid top. */
    peak: { level: number; color: string } | null;
    /** Where flood stage is marked, 0..1. */
    flood: number;
}

/**
 * Upright tube (river stage gauges), like the staff gauge painted on a bridge pier: water to the level now, a
 * paler column up to the forecast level, and a tick at flood stage. The height says the category without colour.
 */
export function ensureRiverTubeImage(map: MapLibreMap, id: string, { now, peak, flood }: RiverTube): void {
    ensureImage(map, id, TUBE_PX, (context, size) => {
        const left = (size - TUBE_W) / 2;
        const top = (size - TUBE_H) / 2;
        const bottom = top + TUBE_H;
        const yOf = (level: number) => bottom - level * TUBE_H;
        const outline = () => {
            context.beginPath();
            context.roundRect(left, top, TUBE_W, TUBE_H, TUBE_W / 2);
        };
        context.strokeStyle = 'rgba(4, 10, 22, 0.9)';
        context.lineWidth = 8;
        outline();
        context.stroke();
        context.save();
        outline();
        context.clip();
        context.fillStyle = '#0a1224';
        context.fillRect(left, top, TUBE_W, TUBE_H);
        if (peak) {
            context.fillStyle = peak.color;
            context.globalAlpha = 0.5;
            context.fillRect(left, yOf(peak.level), TUBE_W, bottom - yOf(peak.level));
            context.globalAlpha = 1;
            context.fillRect(left, yOf(peak.level), TUBE_W, 6);
        }
        if (now) {
            context.fillStyle = now.color;
            context.fillRect(left, yOf(now.level), TUBE_W, bottom - yOf(now.level));
        }
        context.restore();
        context.strokeStyle = '#ffffff';
        context.lineWidth = 3;
        outline();
        context.moveTo(left - TUBE_TICK, yOf(flood));
        context.lineTo(left, yOf(flood));
        context.moveTo(left + TUBE_W, yOf(flood));
        context.lineTo(left + TUBE_W + TUBE_TICK, yOf(flood));
        context.stroke();
    }, MARKER_RATIO);
}

/** Lightning bolt point marker (lightning flashes). */
export function ensureBoltImage(map: MapLibreMap, id: string, color: string, outline: string): void {
    ensureImage(map, id, MARKER_PX, (context, size) => drawBolt(context, size, color, outline), MARKER_RATIO);
}

/** Diagonal hatch fill-pattern (SPC conditional intensity groups). */
export function ensureHatchImage(map: MapLibreMap, id: string, color: string): void {
    ensureImage(map, id, 10, (context) => {
        context.strokeStyle = color;
        context.globalAlpha = 0.7;
        context.lineWidth = 4;
        context.beginPath();
        context.moveTo(-2, 12);
        context.lineTo(12, -2);
        context.stroke();
    });
}

export interface FrontPip {
    shape: 'triangle' | 'semicircle';
    color: string;
    /** Left or right of the line's direction of travel: above or below the sprite's middle. */
    side: 'left' | 'right';
}

const FRONT_PX = 96;
const FRONT_RATIO = 2;
const PIP_HALF_WIDTH = 16;
const PIP_SPACING = 40;

/**
 * Front pips for a line-placed symbol, side by side with their flat edge on the sprite's middle, which is
 * where the line runs. Pips sharing one sprite stay together on a bend, unlike symbols offset along the line.
 */
export function ensureFrontImage(map: MapLibreMap, id: string, pips: readonly FrontPip[]): void {
    ensureImage(map, id, FRONT_PX, (context, size) => {
        const mid = size / 2;
        pips.forEach((pip, index) => {
            const x = mid + (index - (pips.length - 1) / 2) * PIP_SPACING;
            const up = pip.side === 'left' ? -1 : 1;
            context.fillStyle = pip.color;
            context.beginPath();
            if (pip.shape === 'triangle') {
                context.moveTo(x - PIP_HALF_WIDTH, mid);
                context.lineTo(x, mid + up * PIP_HALF_WIDTH * 1.25);
                context.lineTo(x + PIP_HALF_WIDTH, mid);
            } else {
                context.arc(x, mid, PIP_HALF_WIDTH, 0, Math.PI, up < 0);
            }
            context.closePath();
            context.fill();
        });
    }, FRONT_RATIO);
}

/** Square point marker (SPC hail reports). */
export function ensureSquareImage(map: MapLibreMap, id: string, color: string, glow: string): void {
    ensureImage(map, id, 24, (context) => {
        context.shadowColor = glow;
        context.shadowBlur = 6;
        context.fillStyle = color;
        const inset = 4;
        const side = 24 - inset * 2;
        const radius = 3;
        context.beginPath();
        context.roundRect(inset, inset, side, side, radius);
        context.fill();
        context.shadowBlur = 0;
        context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        context.lineWidth = 2;
        context.stroke();
    });
}
