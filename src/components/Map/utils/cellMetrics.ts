import type { Cell } from '@/types';
import { convertKnots } from '@edgewarn/web-utils/met';
import { windLabel, type DisplayUnits } from '@/utils/units/displayUnits';
import { parseBackendTimestampMs, parseSnapshotTimestampMs } from '@/components/Dashboard/utils/stormProb';

/** How far back the Storm cell window graphs reach, and the spacing of the time axis ticks. */
export const CELL_HISTORY_MINUTES = 60;
export const CELL_AXIS_TICK_MINUTES = 15;

/** EdgeWARN Core writes this where a property has no value (`MISSING_SENTINEL`). Anything at or below the threshold is missing. */
const MISSING_THRESHOLD = -900;

/** The colour a graph is drawn in; resolved to `--cw-tone-*` in cellWindow.module.css. */
export type CellTone = 'severe' | 'tornado' | 'hail' | 'wind' | 'accent' | 'violet' | 'amber' | 'rose' | 'neutral' | 'lightning' | 'rain';

export interface CellMetric {
    id: string;
    label: string;
    /** Property names on the cell, first match wins (the Core name first, then older spellings). */
    keys: readonly string[];
    units: string;
    decimals: number;
    tone: CellTone;
    /** A fixed axis for values with natural limits, e.g. probabilities. */
    fixed?: readonly [number, number];
    /** What the value measures when Settings › Units can change how it is shown. */
    quantity?: 'speedKt' | 'hailMm' | 'heightKm' | 'heightKft';
    /** From Core's units to the shown ones; set by `localizeMetric`. */
    convert?: (value: number) => number;
}

const FEET_PER_KM = 3280.839895;
const MM_PER_INCH = 25.4;

/** The metric as Settings › Units and time shows it: its values converted and its unit and decimals to match. */
export function localizeMetric(metric: CellMetric, units: Pick<DisplayUnits, 'windSpeedUnit' | 'hailUnit' | 'heightUnit'>): CellMetric {
    switch (metric.quantity) {
        case 'speedKt':
            return { ...metric, units: windLabel(units.windSpeedUnit), convert: (v) => convertKnots(v, units.windSpeedUnit) };
        case 'hailMm':
            return units.hailUnit === 'mm' ? metric : { ...metric, units: 'in', decimals: 2, convert: (v) => v / MM_PER_INCH };
        case 'heightKm':
        case 'heightKft': {
            const feet = metric.quantity === 'heightKm' ? (v: number) => v * FEET_PER_KM : (v: number) => v * 1000;
            const scale = units.heightUnit === 'ft' ? 1 : units.heightUnit === 'kft' ? 1 / 1000 : 1 / 3.280839895;
            return { ...metric, units: units.heightUnit, decimals: units.heightUnit === 'kft' ? 1 : 0, convert: (v) => feet(v) * scale };
        }
        default:
            return metric;
    }
}

interface CellSection {
    id: string;
    label: string;
    hint: string;
    metrics: readonly CellMetric[];
}

const prob = (id: string, label: string, tone: CellTone, ...keys: string[]): CellMetric => ({ id, label, keys, units: '%', decimals: 0, tone, fixed: [0, 100] });

/**
 * The severity properties EdgeWARN Core attaches to each cell (`probsevere_field_map` and `stats_datasets` in
 * config/integration.yaml). Units are the ones Core documents; it marks most of them as assumed.
 */
export const CELL_SECTIONS: readonly CellSection[] = [
    {
        id: 'probsevere',
        label: 'ProbSevere',
        hint: 'Chance of severe weather in the next hour.',
        metrics: [
            prob('any', 'Any severe', 'severe', 'ProbSevere', 'prob_severe', 'probSevere'),
            prob('tornado', 'Tornado', 'tornado', 'ProbTor', 'prob_tor', 'probTor', 'prob_tornado', 'ProbTornado'),
            prob('hail', 'Hail', 'hail', 'ProbHail', 'prob_hail', 'probHail'),
            prob('wind', 'Wind', 'wind', 'ProbWind', 'prob_wind', 'probWind'),
        ],
    },
    {
        id: 'kinematics',
        label: 'Kinematics',
        hint: 'Wind environment around the cell and rotation in the radar data.',
        metrics: [
            { id: 'ebshear', label: 'Effective bulk shear', keys: ['EBShear'], units: 'kt', decimals: 0, tone: 'accent', quantity: 'speedKt' },
            { id: 'meanwind', label: 'Mean wind 1–3 km', keys: ['MeanWind_1-3kmAGL'], units: 'kt', decimals: 0, tone: 'accent', quantity: 'speedKt' },
            { id: 'srh01', label: 'SRH 0–1 km', keys: ['SRH01km'], units: 'm²/s²', decimals: 0, tone: 'accent' },
            { id: 'srh02', label: 'SRH 0–2 km', keys: ['SRH02km'], units: 'm²/s²', decimals: 0, tone: 'accent' },
            { id: 'azlow', label: 'Low-level azimuthal shear', keys: ['maxAzShearLow'], units: '10⁻³ s⁻¹', decimals: 1, tone: 'amber' },
            { id: 'azmid', label: 'Mid-level azimuthal shear', keys: ['maxAzShearMid'], units: '10⁻³ s⁻¹', decimals: 1, tone: 'amber' },
        ],
    },
    {
        id: 'thermodynamics',
        label: 'Thermodynamics',
        hint: 'Instability, the cap holding it back, and lapse rates.',
        metrics: [
            { id: 'mucape', label: 'MUCAPE', keys: ['MUCAPE'], units: 'J/kg', decimals: 0, tone: 'amber' },
            { id: 'mlcape', label: 'MLCAPE', keys: ['MLCAPE'], units: 'J/kg', decimals: 0, tone: 'amber' },
            { id: 'mlcin', label: 'MLCIN', keys: ['MLCIN'], units: 'J/kg', decimals: 0, tone: 'neutral' },
            { id: 'dcape', label: 'Downdraft CAPE', keys: ['DCAPE'], units: 'J/kg', decimals: 0, tone: 'amber' },
            { id: 'lllr', label: '0–3 km lapse rate', keys: ['LLLR'], units: '°C/km', decimals: 1, tone: 'rose' },
            { id: 'mllr', label: '3–6 km lapse rate', keys: ['MLLR'], units: '°C/km', decimals: 1, tone: 'rose' },
        ],
    },
    {
        id: 'hail',
        label: 'Hail',
        hint: 'Estimated hail size and the signals that feed it.',
        metrics: [
            { id: 'mesh', label: 'Max expected hail size', keys: ['MESH'], units: 'mm', decimals: 0, tone: 'hail', quantity: 'hailMm' },
            { id: 'ref20', label: 'Reflectivity at −20 °C', keys: ['Ref20'], units: 'dBZ', decimals: 0, tone: 'hail' },
            { id: 'h50', label: '50 dBZ height above 0 °C', keys: ['H50_Above_0C'], units: 'km', decimals: 1, tone: 'hail', quantity: 'heightKm' },
            { id: 'echotop50', label: '50 dBZ echo top', keys: ['EchoTop50'], units: 'kft', decimals: 0, tone: 'hail', quantity: 'heightKft' },
            { id: 'capegz', label: 'CAPE in the hail growth zone', keys: ['CAPE_M10M30'], units: 'J/kg', decimals: 0, tone: 'amber' },
        ],
    },
    {
        id: 'intensity',
        label: 'Intensity',
        hint: 'How strong and electrified the core is.',
        metrics: [
            { id: 'compref', label: 'Composite reflectivity', keys: ['CompRef', 'max_z'], units: 'dBZ', decimals: 0, tone: 'violet' },
            { id: 'vil', label: 'VIL', keys: ['VIL', 'vil'], units: 'kg/m²', decimals: 0, tone: 'violet' },
            { id: 'vildensity', label: 'VIL density', keys: ['maxVILDensity'], units: 'g/m³', decimals: 1, tone: 'violet' },
            { id: 'echotop30', label: '30 dBZ echo top', keys: ['maxEchoTop30'], units: 'kft', decimals: 0, tone: 'violet', quantity: 'heightKft' },
            { id: 'flash', label: 'Lightning flash rate', keys: ['FlashRate'], units: 'fl/min', decimals: 0, tone: 'lightning' },
            { id: 'preciprate', label: 'Peak precipitation rate', keys: ['maxPrecipRate'], units: 'mm/h', decimals: 0, tone: 'rain' },
        ],
    },
];

interface CellSeriesPoint {
    /** Epoch ms of the history entry. */
    ms: number;
    /** Null where Core had no value. */
    value: number | null;
}

/** The value of one property, or null when it is absent or Core wrote its missing marker. */
export function readCellMetric(cell: Cell | undefined, metric: CellMetric): number | null {
    if (!cell) return null;
    const sources = [cell.properties, cell as unknown as Record<string, unknown>];
    for (const source of sources) {
        for (const key of metric.keys) {
            const raw = source?.[key];
            if (raw === undefined || raw === null || raw === '') continue;
            const value = typeof raw === 'string' ? Number.parseFloat(raw) : Number(raw);
            if (Number.isFinite(value)) return value <= MISSING_THRESHOLD ? null : metric.convert ? metric.convert(value) : value;
        }
    }
    return null;
}

/** Epoch ms of a history entry, from its `timestamp` (ISO or `YYYYMMDD-HHMMSS`) or its properties. */
export function cellEntryMs(entry: Cell): number | null {
    const raw = (entry as { timestamp?: unknown }).timestamp ?? entry.properties?.timestamp ?? entry.properties?.valid_time;
    if (typeof raw === 'string') return parseSnapshotTimestampMs(raw);
    return parseBackendTimestampMs(raw);
}

/** One metric over the last `CELL_HISTORY_MINUTES` up to `endMs`, oldest first. */
export function buildCellSeries(history: readonly Cell[], metric: CellMetric, endMs: number): CellSeriesPoint[] {
    const startMs = endMs - CELL_HISTORY_MINUTES * 60_000;
    const points: CellSeriesPoint[] = [];
    for (const entry of history) {
        const ms = cellEntryMs(entry);
        if (ms === null || ms > endMs || ms < startMs) continue;
        points.push({ ms, value: readCellMetric(entry, metric) });
    }
    return points.sort((a, b) => a.ms - b.ms);
}

/** The newest history time not after `endMs`, used to end the graphs at the frame on screen. */
export function historyEndMs(history: readonly Cell[], frameMs: number | null): number | null {
    let newest: number | null = null;
    for (const entry of history) {
        const ms = cellEntryMs(entry);
        if (ms === null || (frameMs !== null && ms > frameMs)) continue;
        if (newest === null || ms > newest) newest = ms;
    }
    return frameMs ?? newest;
}
