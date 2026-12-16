import { SOUNDING_SURFACE_EDIT_RANGE_C } from '@/config/sounding';
import { getDataset, isModelId, MODEL_IDS, type ModelId } from '@edgewarn/web-utils/models';
import { soundingBlockReason } from '@/utils/sounding/handoff';
import type { Column, ColumnSeries, ParcelKey, SoundingAnalysis, StormMotion, Vec2 } from '@/utils/sounding/types';
import { convertMetersPerSecond, type WindSpeedUnit, windFromComponents } from '@edgewarn/web-utils/met';
import type { ViewerStep } from '@/utils/models/viewerFrames';
import { pad2 } from '@/utils/helpers/format';
import { isFiniteNumber } from '@/utils/helpers/math';

/**
 * The /sounding page's logic with no React in it: what the parameter table says for an analysis, how a surface edit
 * changes a column, which models can be offered, and how a failed read is worded. Pure, so Node tests run it.
 */

/** A value the sounding cannot give (no LFC, no moisture) is shown as this, never as 0. */
export const NO_VALUE = '—';

export interface SoundingUnits { tempUnit: 'C' | 'F'; windSpeedUnit: WindSpeedUnit }

export const PARCEL_KEYS: readonly ParcelKey[] = ['sb', 'ml', 'mu', 'eff'];
export const PARCEL_NAMES: Record<ParcelKey, string> = {
    sb: 'Surface-based', ml: 'Mixed-layer', mu: 'Most unstable', eff: 'Effective layer',
};

/* ---- numbers ---- */

const MS_PER_MINUTE = 60_000;
const FAHRENHEIT_SCALE = 9 / 5;
const FAHRENHEIT_OFFSET = 32;

/** A number to a fixed number of decimals, with `-0` written as `0`; null or NaN is the dash. */
export function formatNumber(value: number | null | undefined, digits = 0, suffix = ''): string {
    if (!isFiniteNumber(value)) return NO_VALUE;
    const text = value.toFixed(digits);
    return `${/^-0(\.0*)?$/.test(text) ? text.slice(1) : text}${suffix}`;
}

export function toDisplayTemp(tC: number, unit: 'C' | 'F'): number {
    return unit === 'F' ? tC * FAHRENHEIT_SCALE + FAHRENHEIT_OFFSET : tC;
}

export function fromDisplayTemp(value: number, unit: 'C' | 'F'): number {
    return unit === 'F' ? (value - FAHRENHEIT_OFFSET) / FAHRENHEIT_SCALE : value;
}

export const formatTemp = (tC: number | null | undefined, unit: 'C' | 'F', digits = 0): string =>
    isFiniteNumber(tC) ? formatNumber(toDisplayTemp(tC, unit), digits, `°${unit}`) : NO_VALUE;

export const formatSpeed = (ms: number | null | undefined, unit: WindSpeedUnit): string =>
    isFiniteNumber(ms) ? formatNumber(convertMetersPerSecond(ms, unit), 0, ` ${unit}`) : NO_VALUE;

/** `240° / 35 kts`: where the wind (or storm) comes from, then its speed. */
export function formatVector(vec: Vec2 | null, unit: WindSpeedUnit): string {
    if (!vec) return NO_VALUE;
    const { speedMs, dirDeg } = windFromComponents(vec.u, vec.v);
    return `${formatNumber(dirDeg, 0)}° / ${formatSpeed(speedMs, unit)}`;
}

const formatMetres = (m: number | null): string => formatNumber(m, 0, ' m');

/** A temperature difference (lifted index, lapse rate numerator) in the display unit: scaled, not offset. */
const differenceIn = (value: number | null, unit: 'C' | 'F'): number | null => (value === null ? null : value * (unit === 'F' ? FAHRENHEIT_SCALE : 1));

/* ---- the parameter table ---- */

export type TableTab = 'parcels' | 'kinematic' | 'thermo' | 'composites';
export const TABLE_TABS: readonly { id: TableTab; label: string }[] = [
    { id: 'parcels', label: 'Parcels' }, { id: 'kinematic', label: 'Kinematic' },
    { id: 'thermo', label: 'Thermo' }, { id: 'composites', label: 'Composites' },
];

interface TableRow {
    id: string;
    label: string;
    /** Set on the first row of a group, which the table prints as a heading above it. */
    group?: string;
    /** One text per column. */
    cells: string[];
}

type Cell = (analysis: SoundingAnalysis, units: SoundingUnits) => string;
interface RowSpec { id: string; label: string; cell: Cell; group?: string }

const parcelRows = (key: ParcelKey): RowSpec[] => {
    const at = (analysis: SoundingAnalysis) => analysis.parcels[key];
    const group = PARCEL_NAMES[key];
    return [
        { id: `${key}.cape`, label: 'CAPE', group, cell: (a) => formatNumber(at(a).cape, 0, ' J/kg') },
        { id: `${key}.cin`, label: 'CIN', cell: (a) => formatNumber(at(a).cin, 0, ' J/kg') },
        { id: `${key}.lcl`, label: 'LCL', cell: (a) => formatMetres(at(a).lclZagl) },
        { id: `${key}.lfc`, label: 'LFC', cell: (a) => formatMetres(at(a).lfcZagl) },
        { id: `${key}.el`, label: 'EL', cell: (a) => formatMetres(at(a).elZagl) },
        { id: `${key}.li`, label: 'Lifted index', cell: (a, u) => formatNumber(differenceIn(at(a).li, u.tempUnit), 1, `°${u.tempUnit}`) },
        { id: `${key}.cape03`, label: 'CAPE 0–3 km', cell: (a) => formatNumber(at(a).cape03, 0, ' J/kg') },
    ];
};

const KINEMATIC: RowSpec[] = [
    { id: 'shear01', label: 'Shear 0–1 km', cell: (a, u) => formatSpeed(a.kinematics.shear01, u.windSpeedUnit) },
    { id: 'shear03', label: 'Shear 0–3 km', cell: (a, u) => formatSpeed(a.kinematics.shear03, u.windSpeedUnit) },
    { id: 'shear06', label: 'Shear 0–6 km', cell: (a, u) => formatSpeed(a.kinematics.shear06, u.windSpeedUnit) },
    { id: 'ebwd', label: 'Effective shear', cell: (a, u) => formatSpeed(a.kinematics.ebwd, u.windSpeedUnit) },
    { id: 'mean06', label: 'Mean wind 0–6 km', cell: (a, u) => formatVector(a.kinematics.meanWind06, u.windSpeedUnit) },
    { id: 'storm', label: 'Storm motion', cell: (a, u) => formatVector(a.kinematics.stormMotion, u.windSpeedUnit) },
    { id: 'rm', label: 'Bunkers right', cell: (a, u) => formatVector(a.kinematics.bunkersRight, u.windSpeedUnit) },
    { id: 'lm', label: 'Bunkers left', cell: (a, u) => formatVector(a.kinematics.bunkersLeft, u.windSpeedUnit) },
    { id: 'srh01', label: 'SRH 0–1 km', cell: (a) => formatNumber(a.kinematics.srh01, 0, ' m²/s²') },
    { id: 'srh03', label: 'SRH 0–3 km', cell: (a) => formatNumber(a.kinematics.srh03, 0, ' m²/s²') },
    { id: 'esrh', label: 'Effective SRH', cell: (a) => formatNumber(a.kinematics.esrh, 0, ' m²/s²') },
    { id: 'angle', label: 'Critical angle', cell: (a) => formatNumber(a.kinematics.criticalAngle, 0, '°') },
];

const lapse = (value: number | null, unit: 'C' | 'F'): string => formatNumber(differenceIn(value, unit), 1, `°${unit}/km`);

const THERMO: RowSpec[] = [
    { id: 'pw', label: 'Precipitable water', cell: (a) => formatNumber(a.thermo.pw, 1, ' mm') },
    { id: 'lr03', label: 'Lapse rate 0–3 km', cell: (a, u) => lapse(a.thermo.lr03, u.tempUnit) },
    { id: 'lr36', label: 'Lapse rate 3–6 km', cell: (a, u) => lapse(a.thermo.lr36, u.tempUnit) },
    { id: 'lr75', label: 'Lapse rate 700–500 hPa', cell: (a, u) => lapse(a.thermo.lr75, u.tempUnit) },
    { id: 'lr85', label: 'Lapse rate 850–500 hPa', cell: (a, u) => lapse(a.thermo.lr85, u.tempUnit) },
    { id: 'dcape', label: 'DCAPE', cell: (a) => formatNumber(a.thermo.dcape, 0, ' J/kg') },
    { id: 'frz', label: 'Freezing level', cell: (a) => formatMetres(a.thermo.frzZagl) },
    { id: 'wbz', label: 'Wet-bulb zero', cell: (a) => formatMetres(a.thermo.wbzZagl) },
    { id: 'k', label: 'K index', cell: (a) => formatNumber(a.thermo.k, 0) },
    { id: 'tt', label: 'Total totals', cell: (a) => formatNumber(a.thermo.tt, 0) },
    { id: 'showalter', label: 'Showalter', cell: (a, u) => formatNumber(differenceIn(a.thermo.showalter, u.tempUnit), 1, `°${u.tempUnit}`) },
];

const COMPOSITES: RowSpec[] = [
    { id: 'stpFixed', label: 'STP (fixed layer)', cell: (a) => formatNumber(a.composites.stpFixed, 1) },
    { id: 'stpEff', label: 'STP (effective layer)', cell: (a) => formatNumber(a.composites.stpEff, 1) },
    { id: 'scp', label: 'SCP', cell: (a) => formatNumber(a.composites.scp, 1) },
    { id: 'ship', label: 'SHIP', cell: (a) => formatNumber(a.composites.ship, 1) },
    { id: 'ehi01', label: 'EHI 0–1 km', cell: (a) => formatNumber(a.composites.ehi01, 1) },
    { id: 'ehi03', label: 'EHI 0–3 km', cell: (a) => formatNumber(a.composites.ehi03, 1) },
    { id: 'brn', label: 'Bulk Richardson', cell: (a) => formatNumber(a.composites.brn, 0) },
];

const specsOf = (tab: TableTab): RowSpec[] => {
    switch (tab) {
        case 'parcels': return PARCEL_KEYS.flatMap(parcelRows);
        case 'kinematic': return KINEMATIC;
        case 'thermo': return THERMO;
        case 'composites': return COMPOSITES;
    }
};

/** The rows of a tab, one cell per column; a column with no analysis (no step at that time) is all dashes. */
export function tableRows(tab: TableTab, analyses: readonly (SoundingAnalysis | null)[], units: SoundingUnits): TableRow[] {
    return specsOf(tab).map(({ id, label, cell, group }) => ({
        id, label, ...(group ? { group } : {}),
        cells: analyses.map((analysis) => (analysis ? cell(analysis, units) : NO_VALUE)),
    }));
}

const csvField = (text: string): string => (/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/** Every tab's rows as CSV: the columns' labels, then per row the tab, the group, the parameter and one value per column. */
export function tableCsv(columns: readonly { label: string; analysis: SoundingAnalysis | null }[], units: SoundingUnits): string {
    const lines = [['tab', 'group', 'parameter', ...columns.map((c) => c.label)].map(csvField).join(',')];
    for (const { id, label } of TABLE_TABS) {
        let group = '';
        for (const row of tableRows(id, columns.map((c) => c.analysis), units)) {
            group = row.group ?? group;
            lines.push([label, group, row.label, ...row.cells].map(csvField).join(','));
        }
    }
    return `${lines.join('\n')}\n`;
}

/* ---- surface edit ---- */

/**
 * Edited temperatures and dewpoints (°C) keyed by level index in the column as read (0 is the surface). It lives in the
 * session beside the column; the column itself is never changed.
 */
export interface ProfileEdit { t: Readonly<Record<number, number>>; td: Readonly<Record<number, number>> }

const clampC = (value: number): number => Math.min(SOUNDING_SURFACE_EDIT_RANGE_C.max, Math.max(SOUNDING_SURFACE_EDIT_RANGE_C.min, value));

/** How many points are edited (a level's temperature and its dewpoint count as two). */
export const editCount = (edit: ProfileEdit | null): number => (edit ? Object.keys(edit.t).length + Object.keys(edit.td).length : 0);

/** The edit with one point set, or removed when `value` is null. An empty result is null, so "no edits" has one shape. */
export function withPointEdit(edit: ProfileEdit | null, which: 't' | 'td', index: number, value: number | null): ProfileEdit | null {
    const next: ProfileEdit = { t: { ...edit?.t }, td: { ...edit?.td } };
    const table = next[which] as Record<number, number>;
    if (value === null) delete table[index];
    else table[index] = clampC(value);
    return editCount(next) === 0 ? null : next;
}

/** The column with its edited points replaced. A dewpoint never exceeds the temperature at its level. */
export function applyProfileEdit(column: Column, edit: ProfileEdit | null): Column {
    if (!edit || editCount(edit) === 0) return column;
    const t = Float32Array.from(column.t);
    const td = Float32Array.from(column.td);
    for (const [key, value] of Object.entries(edit.t)) if (Number(key) < t.length) t[Number(key)] = clampC(value);
    for (const [key, value] of Object.entries(edit.td)) if (Number(key) < td.length) td[Number(key)] = clampC(value);
    for (let k = 0; k < t.length; k++) if (td[k] > t[k]) td[k] = t[k];
    return { ...column, t, td, surface: { ...column.surface, t: t[0], td: td[0] } };
}

/* ---- models ---- */

interface ModelOption { id: ModelId; label: string; reason: string | null }

/** Every registered model with the reason it cannot give a sounding, if it cannot. Nothing here names a model. */
export function modelOptions(): ModelOption[] {
    return MODEL_IDS.map((id) => ({ id, label: getDataset(id).label, reason: soundingBlockReason(id) }));
}

export const soundingModelIds = (): ModelId[] => modelOptions().filter((o) => o.reason === null).map((o) => o.id);

/* ---- the words for what went wrong ---- */

export type Problem =
    | { kind: 'unsupported'; message: string }
    | { kind: 'unavailable'; message: string }
    | { kind: 'network'; message: string };

/** What the page says when the model asked for cannot give a sounding. */
export function unsupportedMessage(model: string): string {
    if (!isModelId(model)) return `"${model}" is not a model EdgeWARN knows.`;
    const dataset = getDataset(model);
    return dataset.ensemble
        ? `Soundings are not available for ${dataset.label} yet.`
        : `Soundings are not available for ${dataset.label}: it has no pressure levels.`;
}

export const UNAVAILABLE_MESSAGE = 'This sounding is not available from Open-Meteo (missing run, valid time or variables).';

/** The page's problem for a failed read: `unavailable` gets its own sentence, a network failure keeps its cause. */
export function problemFromError(model: string, error: { kind: 'unavailable' | 'unsupported' | 'network'; message: string }): Problem {
    if (error.kind === 'unsupported') return { kind: 'unsupported', message: soundingBlockReason(model) ? unsupportedMessage(model) : error.message };
    if (error.kind === 'unavailable') return { kind: 'unavailable', message: `${UNAVAILABLE_MESSAGE} ${error.message}`.trim() };
    return { kind: 'network', message: error.message };
}

/* ---- valid times ---- */

/** The run's valid times as steps for the shared step bar; every one the provider lists can be asked for. */
export function seriesSteps(validTimes: readonly number[], initMs: number): ViewerStep[] {
    return validTimes.map((validMs) => ({ validMs, minutes: Math.round((validMs - initMs) / MS_PER_MINUTE), published: true }));
}

/** The commonest gap between steps in minutes, which the bar draws as one cell wide. */
export function usualStepMinutes(steps: readonly ViewerStep[]): number {
    const counts = new Map<number, number>();
    for (let k = 1; k < steps.length; k++) {
        const gap = steps[k].minutes - steps[k - 1].minutes;
        if (gap > 0) counts.set(gap, (counts.get(gap) ?? 0) + 1);
    }
    let best = 60;
    let most = 0;
    for (const [gap, count] of counts) if (count > most || (count === most && gap < best)) { best = gap; most = count; }
    return best;
}

/** Columns by valid time, with a read's columns added over any already held. */
export function mergeColumns(held: ReadonlyMap<number, Column>, series: Pick<ColumnSeries, 'columns'>): Map<number, Column> {
    const next = new Map(held);
    for (const column of series.columns) next.set(column.validMs, column);
    return next;
}

/* ---- storm motion ---- */

export const STORM_MOTION_CHOICES: readonly { kind: Exclude<StormMotion['kind'], 'user'>; label: string }[] = [
    { kind: 'bunkers-right', label: 'Right mover' }, { kind: 'bunkers-left', label: 'Left mover' }, { kind: 'mean-wind', label: 'Mean wind' },
];

/* ---- labels ---- */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MEGABYTE = 1_000_000;
const KILOBYTE = 1000;

/** `06Z Thu 29 Oct` */
export function dayHourLabel(ms: number): string {
    const d = new Date(ms);
    return `${pad2(d.getUTCHours())}Z ${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** `35.21°N 97.41°W` */
export function coordinateLabel(lat: number, lon: number): string {
    return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
}

/** `1.2 MB`, `340 KB` */
export function byteLabel(bytes: number): string {
    if (bytes >= MEGABYTE) return `${(bytes / MEGABYTE).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / KILOBYTE))} KB`;
}
