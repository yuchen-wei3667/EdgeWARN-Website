/**
 * Imported GRLevelX colour tables (`.pal`) for the radar layers, kept per product in this browser, and an
 * optional value range per layer. The tables are parsed and turned into colormaps by the package; this
 * module holds the stored settings and the colormaps they add to the map's catalog.
 */
import { palToColormap, parsePal, type PalTable } from '@edgewarn/web-utils/colormap';
import type { Colormap } from '../../types/connection.ts';

/** NEXRAD station products and MRMS products share the colormap catalog, so both take a table. */
export type ColorTableSource = 'nexrad' | 'mrms';

/** A `.pal` file as imported: its name and its text, parsed again on each load. */
export interface StoredColorTable {
    fileName: string;
    text: string;
}

/** What one product overrides: its table, its value range, or both. */
export interface ColorTableSetting {
    table: StoredColorTable | null;
    range: [number, number] | null;
}

/** Settings by `colorTableKey`. */
export type ColorTableSettings = Readonly<Record<string, ColorTableSetting>>;

export const COLOR_TABLES_STORAGE_KEY = 'ew-color-tables';

/** Larger files are not colour tables; the biggest GR tables run a few kilobytes. */
export const MAX_PAL_BYTES = 64 * 1024;

const TYPE_PREFIX = 'color-table:';

export const colorTableKey = (source: ColorTableSource, product: string): string => `${source}:${product}`;

/** The `type` of the colormap a product's override adds to the catalog; resolvers look it up first. */
export const colorTableType = (source: ColorTableSource, product: string): string => `${TYPE_PREFIX}${colorTableKey(source, product)}`;

/** True for a colormap added by an override, which only its own product may use. */
export const isColorTableColormap = (colormap: Pick<Colormap, 'type'>): boolean => colormap.type.startsWith(TYPE_PREFIX);

const sourceOfKey = (key: string): ColorTableSource | null => {
    const source = key.slice(0, key.indexOf(':'));
    return source === 'nexrad' || source === 'mrms' ? source : null;
};

const unitWord = (units: string): string => {
    const word = units.toLowerCase().replace(/[^a-z0-9/]/g, '');
    if (['kt', 'kts', 'knot', 'knots'].includes(word)) return 'kt';
    if (['m/s', 'ms', 'mps', 'ms1'].includes(word)) return 'm/s';
    return word;
};

/**
 * Why the table's numbers may not be the data's: a table written in other units with no `Scale` or
 * `Offset` to convert them. Null when the units agree or either side does not say.
 */
export function colorTableUnitsWarning(table: Pick<PalTable, 'units' | 'scale' | 'offset'>, dataUnits: string): string | null {
    if (!table.units || !dataUnits || table.scale !== 1 || table.offset !== 0) return null;
    if (unitWord(table.units) === unitWord(dataUnits)) return null;
    return `The table is in ${table.units} but this product is in ${dataUnits}, and the file has no Scale line to convert them, so colours may land on the wrong values.`;
}

type ReadColorTableResult =
    | { ok: true; colormap: Colormap; warning: string | null }
    | { ok: false; message: string };

const baseName = (fileName: string): string => fileName.replace(/\.[^.]*$/, '').trim() || fileName;

/** Parses a `.pal` file into the colormap that draws `product`, or says why it cannot be used. */
export function readColorTable(stored: StoredColorTable, source: ColorTableSource, product: string, dataUnits: string): ReadColorTableResult {
    if (stored.text.length > MAX_PAL_BYTES) return { ok: false, message: `${stored.fileName} is larger than a colour table (over ${MAX_PAL_BYTES / 1024} KB).` };
    let table: PalTable;
    try {
        table = parsePal(stored.text);
    } catch {
        return { ok: false, message: `${stored.fileName} has no Color or SolidColor lines. Pick a GRLevelX .pal colour table.` };
    }
    const colormap = palToColormap(table, {
        name: `${table.product?.trim() || baseName(stored.fileName)} (custom)`,
        description: `Imported colour table ${stored.fileName}`,
        type: colorTableType(source, product),
    });
    const [lo, hi] = colormap.range;
    if (!colormap.thresholds.every((t) => Number.isFinite(t.value)) || !Number.isFinite(lo) || !Number.isFinite(hi)) {
        return { ok: false, message: `${stored.fileName} gives values that are not numbers once its Scale and Offset are applied.` };
    }
    return { ok: true, colormap: { ...colormap, units: dataUnits || colormap.units }, warning: colorTableUnitsWarning(table, dataUnits) };
}

/** A min and max a person typed, as a range, or why it is not one. */
export function parseValueRange(min: string, max: string): { ok: true; range: [number, number] } | { ok: false; message: string } {
    const lo = Number(min.trim());
    const hi = Number(max.trim());
    if (min.trim() === '' || max.trim() === '' || !Number.isFinite(lo) || !Number.isFinite(hi)) return { ok: false, message: 'Enter a number for both min and max.' };
    if (lo >= hi) return { ok: false, message: 'Min must be below max.' };
    return { ok: true, range: [lo, hi] };
}

const isRange = (value: unknown): value is [number, number] =>
    Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'number' && Number.isFinite(v)) && value[0] < value[1];

const isStoredTable = (value: unknown): value is StoredColorTable => {
    const t = value as Partial<StoredColorTable> | null;
    return !!t && typeof t === 'object' && typeof t.fileName === 'string' && typeof t.text === 'string' && t.text.length <= MAX_PAL_BYTES;
};

/** Stored settings, dropping anything malformed. A missing or unreadable value reads as none. */
export function parseColorTableSettings(raw: string | null): ColorTableSettings {
    if (!raw) return {};
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return {}; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ColorTableSetting> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!sourceOfKey(key) || !value || typeof value !== 'object') continue;
        const { table, range } = value as { table?: unknown; range?: unknown };
        const setting: ColorTableSetting = { table: isStoredTable(table) ? { fileName: table.fileName, text: table.text } : null, range: isRange(range) ? [range[0], range[1]] : null };
        if (setting.table || setting.range) out[key] = setting;
    }
    return out;
}

export const serializeColorTableSettings = (settings: ColorTableSettings): string => JSON.stringify(settings);

/** The settings with one product's table and/or range changed; a product left with neither is removed. */
export function updateColorTableSetting(settings: ColorTableSettings, key: string, change: Partial<ColorTableSetting>): ColorTableSettings {
    const current = settings[key] ?? { table: null, range: null };
    const next: ColorTableSetting = { ...current, ...change };
    const rest: Record<string, ColorTableSetting> = { ...settings };
    delete rest[key];
    return next.table || next.range ? { ...rest, [key]: next } : rest;
}

/** The product's own colormap before any override: the bundled one, or a fallback. */
type DefaultColormap = (source: ColorTableSource, product: string) => Colormap | null;

/**
 * The colormaps the overrides add to the catalog, one per product: its imported table (or its default when
 * only the range changed), with the range applied. Tables that no longer parse are skipped.
 */
export function colorTableColormaps(settings: ColorTableSettings, defaultFor: DefaultColormap, unitsFor: (source: ColorTableSource, product: string) => string): Colormap[] {
    const out: Colormap[] = [];
    for (const [key, setting] of Object.entries(settings)) {
        const source = sourceOfKey(key);
        if (!source) continue;
        const product = key.slice(source.length + 1);
        let colormap: Colormap | null;
        if (setting.table) {
            const read = readColorTable(setting.table, source, product, unitsFor(source, product));
            colormap = read.ok ? read.colormap : null;
        } else {
            const base = defaultFor(source, product);
            colormap = base ? { ...base, type: colorTableType(source, product) } : null;
        }
        if (!colormap) continue;
        out.push(setting.range ? { ...colormap, range: setting.range } : colormap);
    }
    return out;
}
