/**
 * The river gauge mark, as paths: one drawing for the map's sprites (spriteImages.ts) and for the layer key and the
 * dashboard (RiverMark.tsx). A solid rounded square with one to four waves is flooding now. An outline with one to
 * four chevrons is a higher level forecast, and holds a solid centre when it is flooding already. A gauge with no
 * flooding is a dot. Marks grow with the category, so severity reads without colour.
 */
import { RIVER_STAGE_COLORS } from '@/components/Map/constants';
import { RIVER_CATEGORIES, riverRank, type RiverCategory } from '@/utils/rivers/riverStage';

export interface MarkPath {
    d: string;
    fill?: string;
    stroke?: string;
    strokeWidth?: number;
}

export interface RiverMark {
    /** Drawn in order, around the middle of a RIVER_MARK_BOX square. */
    paths: MarkPath[];
    /** How large the drawing shows in its box, 0..1. */
    scale: number;
}

export const RIVER_MARK_BOX = 32;
const MID = RIVER_MARK_BOX / 2;

const INK = '#0a1224';
/** Holds the mark off a bright layer under it. */
const HALO = 'rgba(4, 10, 22, 0.9)';
/** A gauge with no current reading and no flood forecast. */
const NO_READING = '#94a3b8';

const SCALE: Readonly<Record<RiverCategory, number>> = { none: 1, action: 0.74, minor: 0.81, moderate: 0.9, major: 1 };

/** Between a circle (2) and a square: corners that ease into the sides. */
const CORNER = 4.6;
const CORNER_STEPS = 72;

function squircle(reach: number): string {
    const along = (part: number) => (MID + reach * Math.sign(part) * Math.abs(part) ** (2 / CORNER)).toFixed(2);
    const points = Array.from({ length: CORNER_STEPS }, (_, i) => {
        const angle = (i / CORNER_STEPS) * 2 * Math.PI;
        return `${along(Math.cos(angle))} ${along(Math.sin(angle))}`;
    });
    return `M${points.join('L')}Z`;
}

const circle = (radius: number): string => `M${MID - radius} ${MID}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0Z`;

const HALO_SHAPE = squircle(15.5);
const SOLID_SHAPE = squircle(14);
const OUTLINE_SHAPE = squircle(12.8);
const CENTRE_SHAPE = squircle(10.4);

/** `count` rows, evenly around the middle; four sit closer to fit. */
const rows = (count: number, gap: number, tightGap: number): number[] =>
    Array.from({ length: count }, (_, i) => MID + (i - (count - 1) / 2) * (count > 3 ? tightGap : gap));

const waves = (count: number): string => rows(count, 5.6, 5).map((y) => `M7.5 ${y}q2.13-3 4.25 0t4.25 0 4.25 0 4.25 0`).join('');
const chevrons = (count: number): string => rows(count, 5.4, 4.8).map((y) => `M10 ${y + 2}L16 ${y - 2}L22 ${y + 2}`).join('');

const GLYPH_WIDTH = 2.4;

/** `now` is null for a gauge with no current reading; `peak` is a forecast level above `now`, or null. */
export function riverMark(now: RiverCategory | null, peak: RiverCategory | null): RiverMark {
    const flooding = now !== null && now !== 'none' ? now : null;
    const top = peak ?? flooding;
    if (top === null) {
        return { scale: SCALE.none, paths: [{ d: circle(5.5), fill: HALO }, { d: circle(4), fill: now ? RIVER_STAGE_COLORS[now] : NO_READING }] };
    }
    const halo = { d: HALO_SHAPE, fill: HALO };
    const color = RIVER_STAGE_COLORS[top];
    if (peak === null) {
        return { scale: SCALE[top], paths: [halo, { d: SOLID_SHAPE, fill: color }, { d: waves(riverRank(top)), stroke: INK, strokeWidth: GLYPH_WIDTH }] };
    }
    return {
        scale: SCALE[top],
        paths: [
            halo,
            { d: OUTLINE_SHAPE, fill: INK, stroke: color, strokeWidth: GLYPH_WIDTH },
            ...(flooding ? [{ d: CENTRE_SHAPE, fill: RIVER_STAGE_COLORS[flooding] }] : []),
            { d: chevrons(riverRank(top)), stroke: flooding ? INK : color, strokeWidth: GLYPH_WIDTH },
        ],
    };
}

export const riverImageId = (now: RiverCategory | null, peak: RiverCategory | null): string => `river-mark-${now ?? 'unknown'}-${peak ?? 'flat'}`;

/** Every mark the map can ask for. */
export function riverMarks(): Array<{ id: string; mark: RiverMark }> {
    return [null, ...RIVER_CATEGORIES].flatMap((now) => [null, ...RIVER_CATEGORIES]
        .filter((peak) => peak === null || riverRank(peak) > riverRank(now ?? 'none'))
        .map((peak) => ({ id: riverImageId(now, peak), mark: riverMark(now, peak) })));
}
