import { LAYER_CATEGORIES, LAYER_CONFIGS, type LayerCategory } from '../mapSettingsConfig';
import { GOES_BRIGHTNESS_TEMP_PRODUCTS, GOES_PRODUCT_DESCRIPTIONS, GOES_PRODUCT_LABELS, GOES_PRODUCT_SHORT_LABELS, GOES_REFLECTANCE_PRODUCTS, GOES_COMPOSITES } from '@edgewarn/web-utils/goes';
import { GOES_SATELLITE_NAMES } from '@/config/goes';
import { DEFAULT_MRMS_PRODUCT, MRMS_GROUP_ORDER, reconcileCatalog, resolveMrmsId, type MrmsProduct } from '@edgewarn/web-utils/mrms';
import type { MrmsGroup } from '@/utils/mrms/catalog/types';

/** Which state the family's products live in; the picker maps this to the right setters. */
export type FamilySource = 'mrms' | 'goes' | 'spc' | 'ero' | 'wssi' | 'snow' | 'ice';

export interface LayerProduct {
    id: string;
    /** Full name: the chip tooltip and the "current product" text. */
    label: string;
    /** Chip text. Unique within its family. */
    shortLabel: string;
    /** Other words a search should find this chip by: product codes, units, band descriptions. */
    keywords?: readonly string[];
    temperatureC?: number;
    reflectivityDbz?: number;
    pressureMb?: number;
}

/** Products that are single-choice together: one switch for the family, one chip per product. */
export interface LayerFamily {
    id: string;
    name: string;
    source: FamilySource;
    category: LayerCategory;
    products: LayerProduct[];
    /** Height and temperature families use sliders over their ordered, available products. */
    control?: 'height' | 'temperature' | 'reflectivity' | 'pressure' | 'day';
    /** Lower-case text the search box matches. */
    searchText: string;
}

/** An independent layer: one switch. */
export interface LayerItem {
    id: string;
    label: string;
    category: LayerCategory;
    searchText: string;
}

export interface LayerCategorySection {
    category: LayerCategory;
    label: string;
    families: LayerFamily[];
    singles: LayerItem[];
}

interface LayerCatalogInput {
    /** Product IDs from the connection: MRMS S3 names (or legacy IDs), GOES products, and radar mosaics. */
    products: readonly string[];
    /** Defaults to the checked-in MRMS catalog. */
    mrmsCatalog?: readonly MrmsProduct[];
    isMrmsProduct: (id: string) => boolean;
    isGoesProduct: (id: string) => boolean;
}

const SINGLE_LABELS: Record<string, { label: string; category: LayerCategory }> = {
    storm_cells: { label: 'Storm Cells', category: 'edgewarn' },
    stormprob: { label: 'StormProb 15-60 min', category: 'edgewarn' },
    nws_alerts: { label: 'NWS Alerts', category: 'hazards' },
    lsr: { label: 'Local Storm Reports', category: 'hazards' },
    spc_storm_reports: { label: 'SPC Storm Reports', category: 'hazards' },
    storm_reports: { label: 'Storm Reports at Map Time', category: 'hazards' },
    warning_replay: { label: 'Warning Replay', category: 'hazards' },
    mcd: { label: 'SPC Mesoscale Discussions', category: 'hazards' },
    wpc_mpd: { label: 'WPC Mesoscale Discussions', category: 'hazards' },
    lightning: { label: 'Lightning Flashes (GLM + NLDN)', category: 'observations' },
    station_plots: { label: 'METAR', category: 'observations' },
    cocorahs: { label: 'CoCoRaHS Reports', category: 'precipitation' },
    wpc_surface: { label: 'WPC Surface Analysis', category: 'observations' },
    tropical_cyclones: { label: 'Tropical Cyclones', category: 'forecasts' },
    nohrsc_depth: { label: 'NOHRSC Snow Depth', category: 'winter' },
    nohrsc_swe: { label: 'NOHRSC Snow Water Equivalent', category: 'winter' },
    gibs_sst: { label: 'Sea Surface Temperature', category: 'observations' },
    usgs_gauges: { label: 'USGS Stream Gauges', category: 'observations' },
    river_stages: { label: 'River Flood Stages and Forecasts', category: 'hazards' },
    nexrad_station_radar: { label: 'NEXRAD Station Radar', category: 'radar' },
    tdwr_station_radar: { label: 'TDWR Airport Radar', category: 'radar' },
};

/**
 * Most MRMS groups describe storm structure and stay in Radar; the rain, environment and data-quality
 * groups get their own homes instead of padding that tab out to sixteen rows.
 */
const MRMS_GROUP_CATEGORY: Record<MrmsGroup, LayerCategory> = {
    reflectivity: 'radar',
    isothermal: 'radar',
    reflectivity3d: 'radar',
    dualpol3d: 'radar',
    echotops: 'radar',
    hail: 'radar',
    rotation: 'radar',
    vil: 'radar',
    lightning: 'radar',
    precip: 'precipitation',
    qpe: 'precipitation',
    flash: 'precipitation',
    environment: 'observations',
    quality: 'observations',
    other: 'radar',
};

const CONFIG_TERMS = new Map(LAYER_CONFIGS.map((config) => [config.id, config.searchTerms]));
const CATEGORY_TERMS = new Map(LAYER_CATEGORIES.map((category) => [category.id, [category.label, ...category.searchAliases].join(' ').toLowerCase()]));

const searchText = (...parts: Array<string | readonly string[] | undefined>): string =>
    parts.flat().filter(Boolean).join(' ').toLowerCase();

/** "Hail" becomes "hail" after a prefix; acronyms such as "VIL / VII" and "QPE" keep their case. */
const lowerFirst = (text: string): string => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

/** Chips in a row must be told apart: any short label that repeats falls back to the full name. */
function uniqueShortLabels(products: LayerProduct[]): LayerProduct[] {
    const counts = new Map<string, number>();
    for (const product of products) counts.set(product.shortLabel, (counts.get(product.shortLabel) ?? 0) + 1);
    return products.map((product) => (counts.get(product.shortLabel)! > 1 ? { ...product, shortLabel: product.label } : product));
}

function family(
    id: string,
    name: string,
    source: FamilySource,
    category: LayerCategory,
    products: LayerProduct[],
    extraTerms: Array<string | readonly string[] | undefined> = [],
): LayerFamily | null {
    if (products.length === 0) return null;
    const unique = uniqueShortLabels(products);
    return {
        id,
        name,
        source,
        category,
        products: unique,
        searchText: searchText(name, CATEGORY_TERMS.get(category), unique.flatMap((p) => [p.label, p.shortLabel]), ...extraTerms),
    };
}

function single(id: string): LayerItem {
    const meta = SINGLE_LABELS[id];
    return { id, label: meta.label, category: meta.category, searchText: searchText(meta.label, CATEGORY_TERMS.get(meta.category), CONFIG_TERMS.get(id)) };
}

function dayFamily(...args: Parameters<typeof family>): LayerFamily | null {
    const row = family(...args);
    return row ? { ...row, control: 'day' } : null;
}

/** Day 1..n: chip "D1", full name "SPC Day 1 Outlook". */
function dayProducts(prefix: string, count: number, fullName: (day: number) => string): LayerProduct[] {
    return Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index + 1}`, label: fullName(index + 1), shortLabel: `D${index + 1}` }));
}

const naturalById = (a: MrmsProduct, b: MrmsProduct) => a.id.localeCompare(b.id, 'en', { numeric: true });

const MRMS_HEIGHT_NAMES: Record<string, string> = {
    MergedReflectivityQC: 'MRMS Reflectivity By Height',
    MergedRhoHV: 'MRMS RhoHV By Height',
    MergedZdr: 'MRMS ZDR By Height',
};

function mrmsFamilies(input: LayerCatalogInput): LayerFamily[] {
    const listed = new Set(input.products.filter(input.isMrmsProduct).map((id) => resolveMrmsId(id) ?? id));
    if (listed.size === 0) return [];
    const catalog = (input.mrmsCatalog ?? reconcileCatalog(null)).filter((product) => listed.has(product.id));
    const toProduct = (product: MrmsProduct): LayerProduct => ({ id: product.id, label: product.label, shortLabel: product.shortLabel, keywords: [product.units] });
    const terms = (products: MrmsProduct[]) => products.flatMap((p) => [p.id, p.units]);

    const out: LayerFamily[] = [];
    for (const group of MRMS_GROUP_ORDER) {
        const inGroup = catalog.filter((product) => product.group === group.id);
        const plain = inGroup.filter((product) => !product.family).sort((a, b) => {
            if (a.id === DEFAULT_MRMS_PRODUCT) return -1;
            if (b.id === DEFAULT_MRMS_PRODUCT) return 1;
            return naturalById(a, b);
        });
        const category = MRMS_GROUP_CATEGORY[group.id];
        // Outside the Radar tab the whole tab is MRMS, so the prefix would only repeat the tab's subject.
        const plainName = category === 'radar' ? `MRMS ${lowerFirst(group.label)}` : group.label;
        const plainFamily = family(`mrms:${group.id}`, plainName, 'mrms', category, plain.map(toProduct), [group.label, 'mrms', terms(plain)]);
        if (plainFamily) {
            if (group.id === 'isothermal') {
                const temperatures = plainFamily.products.map((product) => ({
                    ...product,
                    temperatureC: Number(/^Reflectivity_(-?\d+)C_/.exec(product.id)![1]),
                })).sort((a, b) => b.temperatureC - a.temperatureC);
                out.push({ ...plainFamily, products: temperatures, control: 'temperature' });
            } else if (group.id === 'echotops') {
                const thresholds = plainFamily.products.filter((product) => /^EchoTop_\d+_/.test(product.id)).map((product) => ({
                    ...product,
                    reflectivityDbz: Number(/^EchoTop_(\d+)_/.exec(product.id)![1]),
                })).sort((a, b) => a.reflectivityDbz - b.reflectivityDbz);
                const other = plainFamily.products.filter((product) => !/^EchoTop_\d+_/.test(product.id));
                out.push({ ...plainFamily, name: 'Echo Tops', products: [...thresholds, ...other], control: 'reflectivity' });
            } else out.push(plainFamily);
        }

        // A 3D family is one slider of available heights, lowest first.
        const byFamily = new Map<string, MrmsProduct[]>();
        for (const product of inGroup) if (product.family) byFamily.set(product.family.id, [...(byFamily.get(product.family.id) ?? []), product]);
        for (const [familyId, levels] of byFamily) {
            levels.sort((a, b) => a.family!.levelKm - b.family!.levelKm);
            const base = levels[0].label.replace(/\s+at\s+[\d.]+\s*km$/i, '');
            const name = MRMS_HEIGHT_NAMES[familyId] ?? `MRMS ${lowerFirst(base)} by height`;
            const row = family(`mrms:${familyId}`, name, 'mrms', category, levels.map(toProduct), [base, group.label, 'mrms', terms(levels)]);
            if (row) out.push({ ...row, control: 'height' });
        }
    }
    return out;
}

/** Every GOES product comes from either satellite, chosen under the active row. */
const GOES_SATELLITE_TERMS = [...Object.values(GOES_SATELLITE_NAMES), 'pacus'];

function goesFamilies(): LayerFamily[] {
    const goesTerms = (ids: readonly string[]): string[] =>
        ids.flatMap((id) => [...(CONFIG_TERMS.get(id) ?? []), GOES_PRODUCT_DESCRIPTIONS[id as keyof typeof GOES_PRODUCT_DESCRIPTIONS] ?? '']);
    const band = (id: string): LayerProduct => {
        const key = id as keyof typeof GOES_PRODUCT_LABELS;
        return { id, label: GOES_PRODUCT_LABELS[key], shortLabel: GOES_PRODUCT_SHORT_LABELS[key], keywords: goesTerms([id]) };
    };
    const rgb = GOES_COMPOSITES.map((composite) => ({ id: composite.id, label: composite.label, shortLabel: composite.shortLabel, keywords: goesTerms([composite.id]) }));
    const rows = [
        family('goes:rgb', 'GOES RGB', 'goes', 'satellite', rgb, [goesTerms(GOES_COMPOSITES.map((c) => c.id)), GOES_SATELLITE_TERMS]),
        family('goes:visible', 'GOES visible and near-IR', 'goes', 'satellite', GOES_REFLECTANCE_PRODUCTS.map(band), [goesTerms(GOES_REFLECTANCE_PRODUCTS), GOES_SATELLITE_TERMS]),
        family('goes:infrared', 'GOES infrared and water vapor', 'goes', 'satellite', GOES_BRIGHTNESS_TEMP_PRODUCTS.map(band), [goesTerms(GOES_BRIGHTNESS_TEMP_PRODUCTS), GOES_SATELLITE_TERMS]),
    ];
    return rows.filter((row): row is LayerFamily => row !== null);
}

/**
 * The layer picker's content, grouped by category in `LAYER_CATEGORIES` order. Products that are
 * single-choice together become one family row; everything else is a single switch. Categories with
 * nothing to show (MRMS not listed) are left out. Model fields live in the Models window.
 */
export function buildLayerFamilies(input: LayerCatalogInput): LayerCategorySection[] {
    const radarMosaics = input.products
        .filter((id) => !input.isGoesProduct(id) && !input.isMrmsProduct(id))
        .map((id): LayerItem => ({ id: `radar:${id}`, label: id, category: 'radar', searchText: searchText(id, CATEGORY_TERMS.get('radar')) }));

    const families: LayerFamily[] = [
        ...mrmsFamilies(input),
        ...goesFamilies(),
        dayFamily('spc', 'SPC convective outlook', 'spc', 'forecasts', dayProducts('spc_day', 8, (d) => `SPC Day ${d} Outlook`), [CONFIG_TERMS.get('spc_day1')]),
        dayFamily('ero', 'WPC excessive rainfall', 'ero', 'forecasts', dayProducts('ero_day', 5, (d) => `WPC ERO Day ${d}`), [CONFIG_TERMS.get('ero_day1')]),
        dayFamily('wssi', 'Winter Storm Severity Index', 'wssi', 'winter', dayProducts('wssi_day', 3, (d) => `WSSI Day ${d}`), [CONFIG_TERMS.get('wssi_day1')]),
        dayFamily('snow', 'Snow probability', 'snow', 'winter', dayProducts('snow_day', 3, (d) => `Snow Probability Day ${d}`), [CONFIG_TERMS.get('snow_prob')]),
        dayFamily('ice', 'Ice probability', 'ice', 'winter', dayProducts('ice_day', 3, (d) => `Ice Probability Day ${d}`), [CONFIG_TERMS.get('ice_prob')]),
    ].filter((row): row is LayerFamily => row !== null);

    const singleIds = [
        'nexrad_station_radar', 'tdwr_station_radar', 'storm_cells', 'stormprob',
        'nws_alerts', 'river_stages', 'lsr', 'spc_storm_reports', 'storm_reports', 'warning_replay', 'mcd', 'wpc_mpd',
        'lightning', 'station_plots','cocorahs', 'wpc_surface', 'gibs_sst', 'usgs_gauges',
        'tropical_cyclones', 'nohrsc_depth', 'nohrsc_swe',
    ];
    const singles: LayerItem[] = [...singleIds.map(single), ...radarMosaics];

    return LAYER_CATEGORIES
        .map((category) => ({
            category: category.id,
            label: category.label,
            families: families.filter((row) => row.category === category.id),
            singles: singles.filter((item) => item.category === category.id),
        }))
        .filter((section) => section.families.length > 0 || section.singles.length > 0);
}
