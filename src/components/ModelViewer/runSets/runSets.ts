import { dprogdtInits, dprogdtRunSet, postageStampSet, type PostageStampSet, type RunSetEntry, getModelField, needsForecastStep, resolveModelFieldId, isComputedProduct, MEMBER_READ_MB, membersRead } from '@edgewarn/web-utils/models';
import type { EnsembleProduct, ModelDataset } from '@edgewarn/web-utils/models';
import type { ModelRunInfo } from '@edgewarn/web-utils/models';
import { COMPARISON_MEMBER_BUDGET_MB } from '../viewerComparison.ts';

/** Runs a dprog/dt set lays side by side: the default and the range offered. */
export const DPROGDT_DEFAULT = 4;
export const DPROGDT_MIN = 2;
export const DPROGDT_MAX = 6;
/**
 * Postage stamps drawn at once. Each stamp is a map with a WebGL context of its own and a browser keeps about sixteen
 * alive per page, so a larger ensemble is shown a page at a time.
 */
export const STAMPS_PER_PAGE = 12;
/** Cycles looked up past the set's size, for the newest cycles whose step is not out yet. */
const LOOKUP_SPARE = 2;

/** dprog/dt (the last runs that reach the valid time) or postage stamps (every member at the valid time). */
export type RunSetMode = { kind: 'dprogdt'; count: number } | { kind: 'stamps' };
export type RunSetKind = RunSetMode['kind'];
export const RUN_SET_TITLES: Record<RunSetKind, string> = { dprogdt: 'dprog/dt', stamps: 'Postage stamps' };

const SET_PARAM = 'set';
const COUNT_PARAM = 'runs';

/** Reads `set=dprogdt[&runs=N]` or `set=stamps`; anything else is no run set. */
export function parseRunSet(query: URLSearchParams): RunSetMode | null {
    const kind = query.get(SET_PARAM);
    if (kind === 'stamps') return { kind: 'stamps' };
    if (kind !== 'dprogdt') return null;
    const count = Number(query.get(COUNT_PARAM));
    return { kind: 'dprogdt', count: Number.isInteger(count) && count >= DPROGDT_MIN && count <= DPROGDT_MAX ? count : DPROGDT_DEFAULT };
}

/** Writes the run set into a link; the count only when it is not the default. */
export function writeRunSet(query: URLSearchParams, mode: RunSetMode | null): URLSearchParams {
    query.delete(SET_PARAM);
    query.delete(COUNT_PARAM);
    if (!mode) return query;
    query.set(SET_PARAM, mode.kind);
    if (mode.kind === 'dprogdt' && mode.count !== DPROGDT_DEFAULT) query.set(COUNT_PARAM, String(mode.count));
    return query;
}

/**
 * The package's dataset type. The site's dataset is the same object; its URL builder only takes one file kind fewer,
 * and the run-set functions build no URLs.
 */
type SetDataset = Parameters<typeof dprogdtRunSet>[0];
const asSetDataset = (dataset: ModelDataset): SetDataset => dataset as unknown as SetDataset;

/** The earliest lead a set may show: a field accumulated or averaged over the step has nothing at the first one, as in the timeline. */
export function leadFloorMinutes(dataset: ModelDataset, fieldId: string): number | undefined {
    const def = getModelField(fieldId);
    return def && needsForecastStep(def, dataset.id) ? (dataset.minStep + 1) * 60 : undefined;
}

/** Runs at or before a pinned run; every run while the viewer follows the latest. */
function runsUpTo(runs: readonly ModelRunInfo[], pin: 'latest' | number): ModelRunInfo[] {
    return pin === 'latest' ? [...runs] : runs.filter(run => run.initMs <= pin);
}

interface DprogdtOptions {
    count: number;
    fieldId: string;
    /** The viewer's run: a pinned run caps the set at that cycle. */
    pin: 'latest' | number;
}

/** dprog/dt: the listed runs that have a published step at exactly `validMs`, newest first. */
export function dprogdtSet(dataset: ModelDataset, runs: readonly ModelRunInfo[], validMs: number, { count, fieldId, pin }: DprogdtOptions): RunSetEntry[] {
    return dprogdtRunSet(asSetDataset(dataset), runsUpTo(runs, pin), validMs, { count, fieldId, minLeadMinutes: leadFloorMinutes(dataset, fieldId) });
}

/**
 * Cycles to look up so a dprog/dt set can fill: those that reach `validMs` and are older than every listed run (the
 * listing already covers the newer ones, up to the cycle not out yet). Nothing while the listing is empty, since it
 * is still on its way.
 */
export function dprogdtLookups(dataset: ModelDataset, runs: readonly ModelRunInfo[], validMs: number, { count, fieldId, pin }: DprogdtOptions): number[] {
    if (!runs.length) return [];
    const listed = runs.map(run => run.initMs);
    const newest = Math.max(...listed);
    const oldest = Math.min(...listed);
    const latest = pin === 'latest' ? newest : Math.min(pin, newest);
    // Every cycle that reaches the time, so cycles not run yet and those after a pin still leave `count` of them.
    const inits = dprogdtInits(asSetDataset(dataset), validMs, { fieldId, minLeadMinutes: leadFloorMinutes(dataset, fieldId), count: Number.MAX_SAFE_INTEGER });
    return inits.filter(initMs => initMs <= latest).slice(0, count + LOOKUP_SPARE).filter(initMs => initMs < oldest);
}

/** Members a dprog/dt set reads at once, in megabytes; nothing when the product is read whole rather than computed. */
export function dprogdtMegabytes(dataset: ModelDataset, product: EnsembleProduct, count: number): number {
    return isComputedProduct(dataset, product) ? count * membersRead(dataset, product) * MEMBER_READ_MB : 0;
}

/** The most runs a dprog/dt set of this product may show within the member budget the comparisons use. */
export function dprogdtLimit(dataset: ModelDataset, product: EnsembleProduct): number {
    let count = DPROGDT_MAX;
    while (count >= DPROGDT_MIN && dprogdtMegabytes(dataset, product, count) > COMPARISON_MEMBER_BUDGET_MB) count--;
    return count;
}

/** Why a run set cannot open on this panel, or null when it can. */
export function runSetUnavailable(kind: RunSetKind, dataset: ModelDataset, product: EnsembleProduct, comparison: boolean): string | null {
    if (comparison) return 'Not for a comparison panel. Exit the comparison first.';
    if (dataset.about.category === 'hurricane') return 'Not for a storm-following model.';
    if (kind === 'stamps') return dataset.ensemble ? null : `${dataset.label} is deterministic: it has no members.`;
    return dprogdtLimit(dataset, product) < DPROGDT_MIN ? `Computing this product for several runs reads too many members. Pick a member or a published statistic.` : null;
}

type StampsResult =
    | { ok: true; set: PostageStampSet; fieldId: string }
    | { ok: false; reason: string; waiting: boolean };

/** Every member of the viewer's run at `validMs`, control first, drawing the member form of the field. */
export function stampsFor(dataset: ModelDataset, selected: ModelRunInfo | null, validMs: number | null, fieldId: string): StampsResult {
    if (!dataset.ensemble) return { ok: false, reason: `${dataset.label} is deterministic: it has no members.`, waiting: false };
    const memberField = resolveModelFieldId(fieldId, dataset.id, 'member');
    if (!memberField) return { ok: false, reason: `${dataset.label} members do not carry ${getModelField(fieldId)?.label ?? 'this field'}.`, waiting: false };
    if (!selected || validMs === null) return { ok: false, reason: 'Finding run…', waiting: true };
    const set = postageStampSet(asSetDataset(dataset), [selected], validMs, { fieldId: memberField, minLeadMinutes: leadFloorMinutes(dataset, memberField) });
    if (!set) return { ok: false, reason: 'This run has no published step at or before this valid time.', waiting: false };
    return { ok: true, set, fieldId: memberField };
}

/** One page of stamps: the page clamped to the ones there are, and the 1-based range it shows. */
export function stampPage<T>(stamps: readonly T[], page: number, perPage = STAMPS_PER_PAGE) {
    const pages = Math.max(1, Math.ceil(stamps.length / perPage));
    const at = Math.min(Math.max(0, Math.floor(page)), pages - 1);
    const items = stamps.slice(at * perPage, (at + 1) * perPage);
    return { items, page: at, pages, first: items.length ? at * perPage + 1 : 0, last: at * perPage + items.length };
}

/** Columns for `count` maps: one row up to three, two by two for four, three across up to six, four across beyond. */
export function gridColumns(count: number): number {
    if (count <= 3) return Math.max(1, count);
    if (count === 4) return 2;
    return count <= 6 ? 3 : 4;
}
