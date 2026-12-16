/**
 * What a picker's search box asks of a catalog index (`buildCatalogIndex` in `@edgewarn/web-utils/net`):
 * free text, plus a variable filter written as `var:cape` or `var:"2 m temp"`.
 */
import { searchCatalog, type CatalogHit, type CatalogIndex } from '@edgewarn/web-utils/net';

interface PickerQuery {
    text: string;
    variable: string;
}

const VARIABLE_TERM = /(?:^|\s)var:(?:"([^"]*)"?|(\S*))/gi;

/**
 * The box's text split into free text and the variable filter. A lone letter is dropped from the free
 * text while typing, since a single letter matches only itself; a lone digit stays ("day 1").
 */
export function parsePickerQuery(query: string): PickerQuery {
    const variables: string[] = [];
    const rest = query.replace(VARIABLE_TERM, (_match, quoted: string | undefined, word: string | undefined) => {
        variables.push(quoted ?? word ?? '');
        return ' ';
    });
    const words = rest.split(/\s+/).filter((word) => word.length > 1 || /^\d$/.test(word));
    return { text: words.join(' '), variable: variables.join(' ').trim() };
}

/** True when the box asks for nothing, so the picker shows everything as it was. */
export const isEmptyPickerQuery = (query: PickerQuery): boolean => !query.text && !query.variable;

/** Hits for the box's text, best first, or null when the box asks for nothing. */
export function searchPicker<T>(index: CatalogIndex<T>, query: string): CatalogHit<T>[] | null {
    const parsed = parsePickerQuery(query);
    if (isEmptyPickerQuery(parsed)) return null;
    return searchCatalog(index, { text: parsed.text, variable: parsed.variable || undefined });
}
