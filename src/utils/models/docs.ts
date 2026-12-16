import { getDataset, MODEL_IDS } from '@edgewarn/web-utils/models';

/** One row per registered model for the documentation page: [name, when a new run comes out, how far it forecasts]. */
export function modelDocRows(): Array<[name: string, runs: string, length: string]> {
    return MODEL_IDS.map((id) => {
        const { label, docs } = getDataset(id);
        return [label, docs.runs, docs.length];
    });
}

/** "A, B and C". */
const joinNames = (names: readonly string[]): string =>
    names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');

/**
 * The data-source line for the models: "NOAA HRRR, RRFS, REFS, NBM and GFS", one name per family (the 15-minute
 * products share their family's), one group per provider. A model whose bytes are a third party's copy says so:
 * "DWD ICON (Open-Meteo regridding of DWD ICON)".
 */
export function modelSourceText(): string {
    const byProvider = new Map<string, string[]>();
    for (const id of MODEL_IDS) {
        const { label, about } = getDataset(id);
        const family = label.split(' ')[0];
        const label2 = about.derivedFrom ? `${family} (${about.derivedFrom})` : family;
        const names = byProvider.get(about.provider) ?? [];
        if (!names.includes(label2)) names.push(label2);
        byProvider.set(about.provider, names);
    }
    return [...byProvider].map(([provider, names]) => `${provider} ${joinNames(names)}`).join('; ');
}
