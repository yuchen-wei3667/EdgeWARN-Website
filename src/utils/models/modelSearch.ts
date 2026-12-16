/**
 * The model pickers' search: each dataset as a catalog item, searched with the package's catalog search
 * (prefixes, weather synonyms, a `var:` filter on fields). The site's registry gives the name, producer,
 * run schedule and fields; the package's `modelCatalogItems` adds GRIB names, grid coverage and archive
 * dates once loaded.
 */
import { buildCatalogIndex, type CatalogIndex, type CatalogItem } from '@edgewarn/web-utils/net';
import type { ModelCatalogData } from '@edgewarn/web-utils/models';
import { searchPicker } from '../catalogSearch.ts';
import { fieldsForModel } from '@edgewarn/web-utils/models';
import { getDataset, MODEL_IDS, type ModelId } from '@edgewarn/web-utils/models';

export interface ModelSearchData {
    datasetId: ModelId;
}

export type ModelSearchIndex = CatalogIndex<ModelSearchData>;

/** The site's datasets as catalog items, merged with the package's item for the same id where there is one. */
export function modelSearchItems(ids: readonly ModelId[], packageItems: readonly CatalogItem<ModelCatalogData>[] = []): CatalogItem<ModelSearchData>[] {
    const fromPackage = new Map(packageItems.map((item) => [item.id, item]));
    return ids.map((id) => {
        const dataset = getDataset(id);
        const pkg = fromPackage.get(id);
        return {
            ...pkg,
            id,
            label: dataset.label,
            kind: 'model',
            variables: [...new Set([...fieldsForModel(id).map((field) => field.label), ...(pkg?.variables ?? [])])],
            keywords: [
                dataset.shortLabel, dataset.about.provider, dataset.about.category, dataset.docs.runs, dataset.docs.length,
                ...(dataset.ensemble ? ['ensemble'] : []),
                ...(pkg?.keywords ?? []),
            ],
            data: { datasetId: id },
        };
    });
}

export const buildModelSearchIndex = (packageItems: readonly CatalogItem<ModelCatalogData>[] = []): ModelSearchIndex =>
    buildCatalogIndex(modelSearchItems(MODEL_IDS, packageItems));

interface ModelHit {
    score: number;
    /** Fields that matched the text or the variable filter. */
    variables: string[];
}

/** Every dataset the box finds, with its score; null when the box asks for nothing. */
export function searchModels(index: ModelSearchIndex, query: string): Map<ModelId, ModelHit> | null {
    const hits = searchPicker(index, query);
    if (!hits) return null;
    return new Map(hits.map((hit) => [hit.item.data!.datasetId, { score: hit.score, variables: hit.matchedVariables }]));
}

/**
 * The picker ids a search leaves, best first (ties keep the picker's order). A picker id stands for its
 * family, so it matches when any member does, with that member's score and fields.
 */
export function rankPickerIds(pickerIds: readonly ModelId[], hits: ReadonlyMap<ModelId, ModelHit>, membersOf: (id: ModelId) => readonly ModelId[]): Array<{ id: ModelId } & ModelHit> {
    const ranked: Array<{ id: ModelId; order: number } & ModelHit> = [];
    pickerIds.forEach((id, order) => {
        const found = membersOf(id).map((member) => hits.get(member)).filter((hit): hit is ModelHit => !!hit);
        if (found.length === 0) return;
        const best = found.reduce((a, b) => (b.score > a.score ? b : a));
        ranked.push({ id, order, score: best.score, variables: [...new Set(found.flatMap((hit) => hit.variables))] });
    });
    return ranked.sort((a, b) => b.score - a.score || a.order - b.order).map(({ id, score, variables }) => ({ id, score, variables }));
}

let packageItems: Promise<CatalogItem<ModelCatalogData>[]> | null = null;

/** The package's model items, loaded on first use so the pickers' bundle does not carry the package registry. */
export function loadPackageModelItems(): Promise<CatalogItem<ModelCatalogData>[]> {
    packageItems ??= import('@edgewarn/web-utils/models').then((models) => models.modelCatalogItems()).catch((error: unknown) => {
        packageItems = null;
        throw error;
    });
    return packageItems;
}
