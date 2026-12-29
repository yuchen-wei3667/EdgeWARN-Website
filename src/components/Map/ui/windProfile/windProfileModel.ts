/** Placement for the wind profile's two charts. Pure, in CSS pixels; colours and strokes are the stylesheet's. */
import { SOUNDING_HODOGRAPH_LAYER_BOUNDS_M, barbSymbol, createHodograph, hodographLayerIndex } from '@edgewarn/web-utils/met/plot';
import type { Hodograph } from '@edgewarn/web-utils/met/plot';
import { convertMetersPerSecond, type Vec2, type WindSpeedUnit } from '@edgewarn/web-utils/met';
import { barbGeometry } from '../../../Sounding/soundingDraw.ts';
import type { WindProfile } from '../../../../utils/nexrad/windProfile.ts';

const FEET_PER_METER = 3.280839895;
/** Rings of the hodograph, in the user's own wind unit. */
const RING_STEP = 20;
/** The frame is never tighter than this many rings, and leaves this share of itself free around the winds. */
const MIN_SPAN_RINGS = 2;
const FRAME_MARGIN = 0.24;
/** Half the width of a ring's label, px. */
const RING_LABEL_ROOM = 10;

/** Labels of the height layers that colour both charts. */
export const LAYER_LABELS = SOUNDING_HODOGRAPH_LAYER_BOUNDS_M.slice(1).map((top, i) => `${SOUNDING_HODOGRAPH_LAYER_BOUNDS_M[i] / 1000}–${top / 1000}`);

interface FittedHodograph {
    hodograph: Hodograph;
    /** Where calm is, and the speed rings around it. */
    origin: { x: number; y: number };
    /** `labelX` is where the ring crosses the horizontal axis on the side with more room; null when that is out of the frame. */
    rings: { r: number; label: string; labelX: number | null }[];
}

/** A hodograph `size` pixels wide framed on the winds and motions given, with the origin always in view. */
export function fitHodograph(size: number, winds: readonly Vec2[], unit: WindSpeedUnit): FittedHodograph {
    const step = RING_STEP / convertMetersPerSecond(1, unit);
    const us = [0, ...winds.map((w) => w.u)];
    const vs = [0, ...winds.map((w) => w.v)];
    const [west, east, south, north] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const span = Math.max(MIN_SPAN_RINGS * step, east - west, north - south) * (1 + FRAME_MARGIN);
    const centred = createHodograph({ size, maxSpeedMs: span / 2, ringStepMs: step });
    const [cu, cv] = [(west + east) / 2, (south + north) / 2];
    const hodograph: Hodograph = {
        ...centred,
        point: (u, v) => centred.point(u - cu, v - cv),
        invert: (x, y) => { const wind = centred.invert(x, y); return { u: wind.u + cu, v: wind.v + cv }; },
    };
    const origin = hodograph.point(0, 0);
    const side = origin.x > size / 2 ? -1 : 1;
    const reach = Math.hypot(Math.max(origin.x, size - origin.x), Math.max(origin.y, size - origin.y));
    const rings = Array.from({ length: Math.floor(reach / (step * centred.scale)) }, (_, i) => {
        const r = (i + 1) * step * centred.scale;
        const x = origin.x + side * r;
        return { r, label: String((i + 1) * RING_STEP), labelX: x >= RING_LABEL_ROOM && x <= size - RING_LABEL_ROOM ? x : null };
    });
    return { hodograph, origin, rings };
}

interface BarbMark {
    x: number;
    y: number;
    /** Indexes of the profile and its wind. */
    profile: number;
    level: number;
    layer: number;
    lines: string;
    pennants: string;
    calm: boolean;
}

interface TimeHeight {
    barbs: BarbMark[];
    /** x of each profile. */
    columns: number[];
    ticks: { y: number; label: string }[];
    plot: { left: number; right: number; top: number; bottom: number };
}

const BARB = { staff: 17, barb: 8, gap: 3, calmRadius: 2 };
/** Barbs of one column closer than this overlap: the upper one is left out. */
const MIN_GAP = 11;
/** Room for the height labels, the time labels, and a barb hanging past the outermost column and level. */
const MARGIN = { left: 34, right: 18, top: 24, bottom: 38 };
const MIN_TOP_M = 6000;

/** Barbs by time and height: one column per volume, evenly spaced, heights above the radar. `heightUnit` picks the axis: kilometres for metric users, thousands of feet otherwise. */
export function timeHeight(profiles: readonly WindProfile[], width: number, height: number, heightUnit: 'ft' | 'kft' | 'm'): TimeHeight {
    const plot = { left: MARGIN.left, right: width - MARGIN.right, top: MARGIN.top, bottom: height - MARGIN.bottom };
    const unitM = heightUnit === 'm' ? 1000 : 1000 / FEET_PER_METER;
    const step = heightUnit === 'm' ? 2 : 5;
    const highest = Math.max(MIN_TOP_M, ...profiles.flatMap((p) => p.levels.map((l) => l.aglM)));
    const topUnits = Math.ceil(highest / unitM / step) * step;
    const yOf = (aglM: number) => plot.bottom - (aglM / unitM / topUnits) * (plot.bottom - plot.top);
    const slot = (plot.right - plot.left) / Math.max(1, profiles.length);
    const columns = profiles.map((_, i) => plot.left + slot * (i + 0.5));
    const barbs = profiles.flatMap((profile, p) => {
        let last = Infinity;
        return profile.levels.flatMap((level, l): BarbMark[] => {
            const y = yOf(level.aglM);
            if (last - y < MIN_GAP) return [];
            last = y;
            return [{
                x: columns[p], y, profile: p, level: l, layer: hodographLayerIndex(level.aglM) ?? LAYER_LABELS.length - 1,
                ...barbGeometry(columns[p], y, level.fromDeg, barbSymbol(Math.hypot(level.u, level.v)), BARB),
            }];
        });
    });
    const ticks = Array.from({ length: topUnits / step + 1 }, (_, i) => ({ y: yOf(i * step * unitM), label: String(i * step) }));
    return { barbs, columns, ticks, plot };
}

/** The barb nearest a point: its column first, then the height within it. Null when there are none. */
export function nearestBarb({ barbs }: Pick<TimeHeight, 'barbs'>, x: number, y: number): BarbMark | null {
    let best: BarbMark | null = null;
    let bestScore = Infinity;
    for (const mark of barbs) {
        const score = Math.abs(mark.x - x) * 1e4 + Math.abs(mark.y - y);
        if (score < bestScore) { best = mark; bestScore = score; }
    }
    return best;
}
