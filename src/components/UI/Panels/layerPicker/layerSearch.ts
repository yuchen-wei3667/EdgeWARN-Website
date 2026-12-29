/**
 * The layer picker's search: every family, family product and single layer as a catalog item, searched with
 * the package's catalog search (prefixes, weather synonyms, a `var:` filter), and the picker's sections
 * re-ordered best first.
 */
import { buildCatalogIndex, catalogItemFromSource, OBS_SOURCES, type CatalogIndex, type CatalogItem, type DataSourceEntry } from '@edgewarn/web-utils/net';
import { GLM_SOURCE } from '@edgewarn/web-utils/goes/feed';
import { MRMS_SOURCE } from '@edgewarn/web-utils/mrms';
import { NEXRAD_SOURCES } from '@edgewarn/web-utils/nexrad/feed';
import { searchPicker } from '../../../../utils/catalogSearch.ts';
import type { LayerCategorySection as LayerSection, LayerFamily, LayerItem, LayerProduct } from './buildLayerFamilies.ts';

type LayerHitData =
    | { kind: 'family'; familyId: string }
    | { kind: 'product'; familyId: string; productId: string }
    | { kind: 'single'; itemId: string };

type LayerSearchIndex = CatalogIndex<LayerHitData>;

/** Registry entries behind a row, whose provider and name a search should also find. */
const SOURCES_OF_FAMILY: Partial<Record<LayerFamily['source'], readonly DataSourceEntry[]>> = { mrms: [MRMS_SOURCE] };
const SOURCES_OF_SINGLE: Readonly<Record<string, readonly DataSourceEntry[]>> = {
    nexrad_station_radar: NEXRAD_SOURCES,
    tdwr_station_radar: NEXRAD_SOURCES.filter((entry) => entry.id === 'nexrad-l3'),
    lightning: [GLM_SOURCE, MRMS_SOURCE],
    station_plots: OBS_SOURCES.filter((entry) => entry.id === 'awc-metar'),
};

const words = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/**
 * A row's item. A row backed by registry entries starts from the first entry's item (its archive dates and
 * provider) and takes every entry's provider and name as keywords.
 */
function rowItem(id: string, label: string, kind: string, data: LayerHitData, sources: readonly DataSourceEntry[], keywords: readonly string[], variables?: readonly string[]): CatalogItem<LayerHitData> {
    const fromSources = sources.flatMap((entry) => catalogItemFromSource(entry, { keywords: [entry.label] }).keywords ?? []);
    const base = sources.length > 0 ? catalogItemFromSource(sources[0]) : null;
    return { ...base, id, label, kind, variables, keywords: [...keywords, ...fromSources], data };
}

/** Items for every row a section list shows: the family, each of its products, and each single layer. */
function layerCatalogItems(sections: readonly LayerSection[]): CatalogItem<LayerHitData>[] {
    const items: CatalogItem<LayerHitData>[] = [];
    for (const section of sections) {
        const categoryWords = words(section.label);
        for (const family of section.families) {
            const sources = SOURCES_OF_FAMILY[family.source] ?? [];
            items.push(rowItem(`family:${family.id}`, family.name, section.category, { kind: 'family', familyId: family.id }, sources,
                [...categoryWords, ...words(family.searchText)], family.products.map((product) => product.label)));
            for (const product of family.products) {
                items.push(rowItem(`product:${family.id}:${product.id}`, product.label, section.category, { kind: 'product', familyId: family.id, productId: product.id }, sources,
                    [family.name, product.shortLabel, product.id, ...categoryWords, ...(product.keywords ?? [])], [product.label]));
            }
        }
        for (const item of section.singles) {
            items.push(rowItem(`single:${item.id}`, item.label, section.category, { kind: 'single', itemId: item.id }, SOURCES_OF_SINGLE[item.id] ?? [], [...categoryWords, ...words(item.searchText)]));
        }
    }
    return items;
}

export const buildLayerSearchIndex = (sections: readonly LayerSection[]): LayerSearchIndex => buildCatalogIndex(layerCatalogItems(sections));

interface ShownRow {
    family: LayerFamily;
    chips: LayerProduct[];
}

interface ShownSection extends LayerSection {
    rows: ShownRow[];
    /** While searching: the section's family rows and single layers together, best match first. */
    ranked?: Array<ShownRow | LayerItem>;
}

/** Every section as it is, each family with all its chips. */
export const unsearchedSections = (sections: readonly LayerSection[]): ShownSection[] =>
    sections.map((section) => ({ ...section, rows: section.families.map((family) => ({ family, chips: family.products })) }));

/**
 * The sections a query leaves, best match first, and within each its rows best first. A family whose own
 * products match only in part shows just those chips; one that matches as a whole (its name, its tab, its
 * source) keeps every chip. Null when the box asks for nothing.
 */
export function searchLayerSections(sections: readonly LayerSection[], index: LayerSearchIndex, query: string): ShownSection[] | null {
    const hits = searchPicker(index, query);
    if (!hits) return null;
    const familyScore = new Map<string, number>();
    const productScores = new Map<string, Map<string, number>>();
    const singleScore = new Map<string, number>();
    for (const { item, score } of hits) {
        const data = item.data!;
        if (data.kind === 'family') familyScore.set(data.familyId, score);
        else if (data.kind === 'single') singleScore.set(data.itemId, score);
        else {
            const scores = productScores.get(data.familyId) ?? new Map<string, number>();
            scores.set(data.productId, score);
            productScores.set(data.familyId, scores);
        }
    }

    const ranked: Array<{ section: ShownSection; best: number; order: number }> = [];
    sections.forEach((section, order) => {
        const rows: Array<{ family: LayerFamily; chips: LayerProduct[]; score: number }> = [];
        for (const family of section.families) {
            const own = productScores.get(family.id);
            const whole = familyScore.get(family.id);
            const partial = own && own.size < family.products.length;
            if (!own && whole === undefined) continue;
            const best = Math.max(whole ?? 0, ...(own ? own.values() : []));
            rows.push({ family, chips: partial ? family.products.filter((product) => own.has(product.id)) : family.products, score: best });
        }
        const singles = section.singles.filter((item) => singleScore.has(item.id)).map((item) => ({ item, score: singleScore.get(item.id)! }));
        if (rows.length === 0 && singles.length === 0) return;
        const both = [...rows.map(({ family, chips, score }) => ({ entry: { family, chips } as ShownRow | LayerItem, score })), ...singles.map(({ item, score }) => ({ entry: item, score }))];
        both.sort((a, b) => b.score - a.score);
        ranked.push({
            section: {
                ...section,
                rows: rows.sort((a, b) => b.score - a.score).map(({ family, chips }) => ({ family, chips })),
                singles: singles.map(({ item }) => item),
                ranked: both.map(({ entry }) => entry),
            },
            best: both[0].score,
            order,
        });
    });
    return ranked.sort((a, b) => b.best - a.best || a.order - b.order).map(({ section }) => section);
}
