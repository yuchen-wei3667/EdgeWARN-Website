import { areaSamples, gridWindSampler, streamlines, type AreaSamples, type StatsArea, type StreamlineBounds } from '@edgewarn/web-utils/models';
import { HALF_TO_FLOAT } from './half.ts';
import type { GridProjection } from './projection/types.ts';

/**
 * Work the worker does on a frame's whole full-resolution level instead of cutting tiles, so the page gets a small
 * answer rather than the grid: streamlines of a wind over a box, or the cells of a field inside an area.
 */
export type ModelLevelTask =
    | { kind: 'streamlines'; bounds: StreamlineBounds; separationKm: number }
    | { kind: 'area'; area: StatsArea };

/** One streamline in lng/lat, in the direction of the flow, with the wind speed (m/s) at each point. */
export interface ModelStreamline { coordinates: [number, number][]; speeds: number[] }

export type ModelTaskResult =
    | { kind: 'streamlines'; lines: ModelStreamline[] }
    /** Stored units; a wind's samples are its speed. */
    | { kind: 'area'; samples: AreaSamples };

/** A combined level: float16 values, one channel or interleaved earth-relative u and v. */
interface CombinedLevel { data: Uint16Array; channels: 1 | 2 }

/** The east and north components of an interleaved wind level, as float32. */
function splitWind(level: CombinedLevel): { east: Float32Array; north: Float32Array } {
    const n = level.data.length / 2;
    const east = new Float32Array(n);
    const north = new Float32Array(n);
    for (let k = 0; k < n; k++) {
        east[k] = HALF_TO_FLOAT[level.data[2 * k]];
        north[k] = HALF_TO_FLOAT[level.data[2 * k + 1]];
    }
    return { east, north };
}

/** One value per cell: the field itself, or a wind's speed. */
function cellValues(level: CombinedLevel): Float32Array {
    if (level.channels === 1) {
        const out = new Float32Array(level.data.length);
        for (let k = 0; k < out.length; k++) out[k] = HALF_TO_FLOAT[level.data[k]];
        return out;
    }
    const { east, north } = splitWind(level);
    for (let k = 0; k < east.length; k++) east[k] = Math.hypot(east[k], north[k]);
    return east;
}

/** Run a task on a full-resolution level (`proj` is the level's own grid); `transfer` lists the buffers to move. */
export function runLevelTask(task: ModelLevelTask, level: CombinedLevel, proj: GridProjection): { result: ModelTaskResult; transfer: ArrayBuffer[] } {
    if (level.data.length !== proj.nx * proj.ny * level.channels) throw new Error('A level task needs the full-resolution level');
    if (task.kind === 'streamlines') {
        if (level.channels !== 2) throw new Error('Streamlines need a wind field');
        const { east, north } = splitWind(level);
        const sample = gridWindSampler(proj, east, north);
        const lines = streamlines((lat, lon) => sample(lat, lon), task.bounds, { separationKm: task.separationKm }).map((line) => ({
            coordinates: line.points.map((p): [number, number] => [p.lon, p.lat]),
            speeds: line.speeds,
        }));
        return { result: { kind: 'streamlines', lines }, transfer: [] };
    }
    const samples = areaSamples(proj, cellValues(level), task.area);
    return {
        result: { kind: 'area', samples },
        transfer: [samples.values.buffer, samples.weightsKm2.buffer, samples.cells.buffer] as ArrayBuffer[],
    };
}
