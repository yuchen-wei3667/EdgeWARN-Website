import { stationPlotModel, thinStationPlots, type StationPlotModel, type StationPlotObs } from '@edgewarn/web-utils/met/plot';
import { snapToFrame, timestampToMs } from '@edgewarn/web-utils/time';
import type { MetarEntry } from '@/types';
import { STATION_PLOT_GEOMETRY, STATION_PLOT_MAX_AGE_MS } from '@/config/obsLayers';

/** One station ready to draw: where it is, what its plot says, and the weather groups to write. */
export interface StationPlot {
    lat: number;
    lon: number;
    model: StationPlotModel;
    weather: string | null;
    /** The report, for the popup a click on the plot opens. */
    entry: MetarEntry;
}

const PLOT_COVERS: ReadonlySet<string> = new Set(['CLR', 'FEW', 'SCT', 'BKN', 'OVC', 'VV']);

/** A number from one of the METAR route's text fields; null for a blank. */
function reading(text: string | null | undefined): number | null {
    if (text === null || text === undefined || text.trim() === '') return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
}

/** A METAR route entry in the shape a station plot reads. Visibility is not sent by the route. */
export function metarPlotObs(entry: MetarEntry): StationPlotObs {
    const speed = reading(entry.wind?.speed);
    const direction = /^\d+$/.test(entry.wind?.direction ?? '') ? Number(entry.wind.direction) : null;
    const gust = reading(entry.wind?.gust);
    const cover = entry.cover ?? null;
    return {
        station: entry.station,
        tempC: reading(entry.temperature),
        dewpointC: reading(entry.dewpoint),
        windDirDeg: speed === 0 ? null : direction,
        windSpeedKt: speed,
        gustKt: gust,
        visibilityM: null,
        skyCover: cover !== null && PLOT_COVERS.has(cover) ? cover as StationPlotObs['skyCover'] : null,
        mslpHpa: typeof entry.slpHpa === 'number' && Number.isFinite(entry.slpHpa) ? entry.slpHpa : null,
        weather: entry.weather ?? null,
    };
}

/** What a plot shows (Settings › Map › METAR labels): the temperature, the dew point, the wind, or the whole plot. */
export type StationPlotLabel = 'temp' | 'dew' | 'wind' | 'all';

/** The observation with every reading the label leaves out set to missing, so the plot draws only the rest. */
export function labelPlotObs(obs: StationPlotObs, label: StationPlotLabel): StationPlotObs {
    if (label === 'all') return obs;
    return {
        ...obs,
        tempC: label === 'temp' ? obs.tempC : null,
        dewpointC: label === 'dew' ? obs.dewpointC : null,
        windDirDeg: label === 'wind' ? obs.windDirDeg : null,
        windSpeedKt: label === 'wind' ? obs.windSpeedKt : null,
        gustKt: label === 'wind' ? obs.gustKt : null,
        visibilityM: null,
        skyCover: null,
        mslpHpa: null,
        weather: null,
    };
}

/** Every station with a position, in station order so thinning keeps the same plots while the map pans. */
export function buildStationPlots(entries: readonly MetarEntry[], tempUnit: 'F' | 'C', label: StationPlotLabel = 'all'): StationPlot[] {
    return entries
        .filter((entry) => Array.isArray(entry.coordinates) && entry.coordinates.length === 2
            && Number.isFinite(entry.coordinates[0]) && Number.isFinite(entry.coordinates[1]))
        .slice()
        .sort((a, b) => (a.station < b.station ? -1 : a.station > b.station ? 1 : 0))
        .map((entry) => {
            const obs = labelPlotObs(metarPlotObs(entry), label);
            return { lat: entry.coordinates[0], lon: entry.coordinates[1], model: stationPlotModel(obs, { tempUnit }), weather: obs.weather, entry };
        });
}

/** The newest hourly METAR stamp at or before `timestamp`, or null when none is within the allowed age. */
export function metarHourFor(timestamp: string | null, stamps: readonly string[]): string | null {
    const targetMs = timestamp ? timestampToMs(timestamp) : null;
    if (targetMs === null) return null;
    const frames = stamps.flatMap((stamp) => {
        const timeMs = timestampToMs(stamp);
        return timeMs === null ? [] : [{ id: stamp, timeMs, item: stamp }];
    });
    const snap = snapToFrame(frames, targetMs, { mode: 'before', maxOffsetMs: STATION_PLOT_MAX_AGE_MS });
    return snap ? snap.frame.item : null;
}

/** Indices of the plots to draw: on screen (with a margin) and thinned so no two plots overlap. */
export function stationsToDraw(
    points: readonly { x: number; y: number }[],
    view: { width: number; height: number },
    geometry: { width: number; height: number; marginPx: number } = STATION_PLOT_GEOMETRY,
): number[] {
    const margin = geometry.marginPx;
    const onScreen: number[] = [];
    points.forEach((point, index) => {
        if (point.x >= -margin && point.x <= view.width + margin && point.y >= -margin && point.y <= view.height + margin) onScreen.push(index);
    });
    return thinStationPlots(onScreen.map((index) => points[index]), geometry.width, geometry.height).map((kept) => onScreen[kept]);
}
