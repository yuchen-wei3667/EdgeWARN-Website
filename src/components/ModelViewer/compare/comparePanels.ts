import { COMPARE_OPERAND_READ_MB } from '../../../config/models.ts';
import { blendFromPercent, describeSpec, absDiffSpec, diffSpec, percentDiffSpec, runDeltaSpec, fieldsForModel, getModelField, inputsFor, modelHasField, type ModelFieldDef, alignSteps, checkComparison, relate, COMPARE_MODEL_IDS, getDataset, type ModelId, firstMember, isComputedProduct, MEMBER_READ_MB, membersRead } from '@edgewarn/web-utils/models';
import type { ComparisonSpec, OperandId, OperandSpec, TimeSample } from '../../../utils/models/compare/types.ts';
import { viewerSteps, type ViewerStep } from '../../../utils/models/viewerFrames.ts';
import type { ModelRunInfo } from '@edgewarn/web-utils/models';
import {
    COMPARISON_MEMBER_BUDGET_MB, isComparisonPanel, makeComparisonPanel, selectionOf,
    type PanelEntry, type PanelSelection,
} from '../viewerComparison.ts';

export type PresetKind = 'difference' | 'run' | 'blend' | 'formula';

interface PresetLayout {
    layout: 1 | 2 | 4;
    panels: PanelEntry[];
    /** The derived panel, which the editor opens on. */
    active: number;
}

/** Offsets the run-to-run chips offer, besides the previous cycle. */
const RUN_OFFSET_HOURS = [6, 12, 24] as const;
/** Where a new blend starts, in whole percent per operand. */
const EVEN_SHARE = 50;
export const FORMULA_EXAMPLES = [
    { label: 'Mean of A and B', expr: '(a + b) / 2' },
    { label: 'Larger of A and B', expr: 'max(a, b)' },
    { label: 'Relative change', expr: '(a - b) / b' },
] as const;

/** A panel's selection as comparison operand `id`. A member product keeps a member and an exceedance product a threshold. */
export function operandFrom(id: OperandId, sel: PanelSelection): OperandSpec {
    const dataset = getDataset(sel.model);
    const product = sel.product === 'exceed' && !sel.threshold ? dataset.ensembles[0]
        : sel.product === 'member' && sel.member === undefined && !dataset.ensemble ? dataset.ensembles[0] : sel.product;
    return {
        id, model: sel.model, product, fieldId: sel.field,
        run: sel.run === 'latest' ? { kind: 'latest' } : { kind: 'pin', initMs: sel.run },
        ...(product === 'member' ? { member: sel.member ?? (dataset.ensemble ? firstMember(dataset.ensemble) : 0) } : {}),
        ...(product === 'exceed' && sel.threshold ? { threshold: sel.threshold } : {}),
    };
}

/**
 * Hours a run can be offset on this model: the gap to the previous cycle, then 6, 12 and 24 where the older cycle is
 * one the model runs, whichever cycle is the latest.
 */
export function offsetChoices(model: ModelId): Array<{ hours: number; label: string }> {
    const cycles = [...getDataset(model).cycleHours].sort((x, y) => x - y);
    if (!cycles.length) return [];
    const gap = Math.min(...cycles.map((c, i) => (c - cycles[(i + cycles.length - 1) % cycles.length] + 24) % 24 || 24));
    const lands = (hours: number) => cycles.every(c => cycles.includes(((c - hours) % 24 + 24) % 24));
    const hours = [gap, ...RUN_OFFSET_HOURS].filter((h, i, all) => lands(h) && all.indexOf(h) === i);
    return hours.map((h, i) => ({ hours: h, label: i === 0 ? 'Previous cycle' : `${h} h earlier` }));
}

/** How many earlier cycles the second run of a run-to-run comparison lists. */
const RUN_CHOICE_COUNT = 12;
const HOUR_MS = 3_600_000;

/** The cycles of this model before `anchorMs`, newest first, as whole hours back from it. */
export function olderRunHours(model: ModelId, anchorMs: number, current?: number): number[] {
    const cycles = getDataset(model).cycleHours;
    const hours: number[] = [];
    for (let back = 1; hours.length < RUN_CHOICE_COUNT && back <= 24 * RUN_CHOICE_COUNT; back++) {
        if (cycles.includes(new Date(anchorMs - back * HOUR_MS).getUTCHours())) hours.push(back);
    }
    if (current !== undefined && current > 0 && !hours.includes(current)) hours.push(current);
    return hours.sort((x, y) => x - y);
}

/**
 * The model to compare against by default: one that offers the same field, preferring a grid that needs no resampling.
 * Falls back to an older run of the same model.
 */
function secondOperand(a: OperandSpec): OperandSpec {
    const grid = getDataset(a.model).grid;
    const candidates = COMPARE_MODEL_IDS.filter(id => id !== a.model && modelHasField(a.fieldId, id, getDataset(id).ensembles[0]));
    const pick = candidates.find(id => relate(grid, getDataset(id).grid) === 'identical') ?? candidates[0];
    if (pick) return { id: 'b', model: pick, product: getDataset(pick).ensembles[0], fieldId: a.fieldId, run: { kind: 'latest' } };
    const hours = offsetChoices(a.model)[0]?.hours ?? 6;
    return { ...a, id: 'b', run: { kind: 'offset', from: 'a', hours } };
}

/**
 * The panels that show a comparison's first two operands, in operand order. An operand that reads an earlier run of
 * another operand has no run of its own, so it shows the run `runs` resolved it to (the latest until that is known).
 */
export function linkedPanels(spec: ComparisonSpec, runs: Partial<Record<OperandId, { initMs: number }>>): PanelSelection[] {
    return spec.operands.slice(0, 2).map(o => {
        const shown = selectionOf(o);
        const init = runs[o.id]?.initMs;
        return o.run.kind === 'offset' && init !== undefined ? { ...shown, run: init } : shown;
    });
}

/**
 * The layout a "Compare" entry opens: one screen with the comparison. Behind it wait the screens a two- or
 * four-screen layout shows: the first model, the second, and a free screen the person sets.
 */
export function comparePreset(base: PanelSelection, kind: PresetKind): PresetLayout | { error: string } {
    try {
        const a = operandFrom('a', base);
        let spec: ComparisonSpec;
        if (kind === 'run') {
            const hours = offsetChoices(a.model)[0]?.hours;
            if (hours === undefined) return { error: `${getDataset(a.model).label} has no earlier run to compare with.` };
            spec = runDeltaSpec(a, hours);
        } else {
            const b = secondOperand(a);
            spec = kind === 'blend' ? blendFromPercent([a, b], [EVEN_SHARE, EVEN_SHARE], true)
                : kind === 'formula' ? { v: 1, operands: [a, b], expr: FORMULA_EXAMPLES[0].expr, reference: 'coarsest', time: 'exact' }
                    : diffSpec([a, b]);
        }
        return { layout: 1, panels: [makeComparisonPanel(spec), ...linkedPanels(spec, {}), { ...base }], active: 0 };
    } catch (error) {
        return { error: (error as Error).message };
    }
}

// ---- editing -----------------------------------------------------------------------------------------------

export type EditorMode = 'difference' | 'run' | 'blend' | 'formula';
export type Variant = 'diff' | 'abs' | 'pct';
const VARIANTS: Record<Variant, (ops: OperandSpec[]) => ComparisonSpec> = { diff: diffSpec, abs: absDiffSpec, pct: percentDiffSpec };
export const VARIANT_LABELS: Record<Variant, string> = { diff: 'A - B', abs: '|A - B|', pct: '% change' };
export const MODE_LABELS: Record<EditorMode, string> = { difference: 'Difference', run: 'Run to run', blend: 'Blend', formula: 'Formula' };

export function modeOf(spec: ComparisonSpec): EditorMode {
    const kind = describeSpec(spec).kind;
    return kind === 'run' ? 'run' : kind === 'blend' ? 'blend' : kind === 'formula' || kind === 'zscore' ? 'formula' : 'difference';
}
export function variantOf(spec: ComparisonSpec): Variant {
    const kind = describeSpec(spec).kind;
    return kind === 'absdiff' ? 'abs' : kind === 'percent' ? 'pct' : 'diff';
}

const latestRun = (o: OperandSpec): OperandSpec => o.run.kind === 'offset' ? { ...o, run: { kind: 'latest' } } : o;
const keepAxes = (from: ComparisonSpec, to: ComparisonSpec): ComparisonSpec => ({ ...to, time: from.time });

/** The same operands under another way of combining them. The reference grid goes back to that mode's default; the time policy stays. */
export function specForMode(spec: ComparisonSpec, mode: EditorMode): ComparisonSpec {
    const ops = spec.operands.map(latestRun);
    if (mode === 'formula') return spec;
    if (mode === 'blend') return keepAxes(spec, blendFromPercent(ops, ops.map(() => EVEN_SHARE), true));
    if (mode === 'run') {
        const hours = offsetChoices(ops[0].model)[0]?.hours ?? 6;
        return keepAxes(spec, runDeltaSpec(ops[0], hours));
    }
    return keepAxes(spec, diffSpec(ops.slice(0, 2)));
}

/** A difference variant over the first two operands. Returns the reason when the fields cannot be compared that way. */
export function specForVariant(spec: ComparisonSpec, variant: Variant): ComparisonSpec {
    return keepAxes(spec, VARIANTS[variant](spec.operands.slice(0, 2)));
}
export function variantProblem(spec: ComparisonSpec, variant: Variant): string | null {
    try { checkComparison(specForVariant(spec, variant)); return null; } catch (error) { return (error as Error).message; }
}

/** Replaces one operand, keeping the expression, the other operands and the time and grid settings. */
export function withOperand(spec: ComparisonSpec, next: OperandSpec): ComparisonSpec {
    return { ...spec, operands: spec.operands.map(o => o.id === next.id ? next : o) };
}

/** Fields every operand offers in its own product, in the first operand's order: what the shared Product menu lists. */
export function commonFields(operands: readonly OperandSpec[]): ModelFieldDef[] {
    return fieldsForModel(operands[0].model, operands[0].product).filter(f => f.kind !== 'categorical'
        && operands.every(o => modelHasField(f.id, o.model, o.product)));
}

/** Every operand reading `fieldId`. */
export function withField(spec: ComparisonSpec, fieldId: string): ComparisonSpec {
    return { ...spec, operands: spec.operands.map(o => ({ ...o, fieldId })) };
}

/** Run-to-run: operand B is operand A's model, field and product at an earlier run. */
export function withOffset(spec: ComparisonSpec, hours: number): ComparisonSpec {
    return keepAxes(spec, runDeltaSpec(spec.operands[0], hours));
}

/** A blend of the operands with new shares, or with operands added or removed (shares restart even). */
export function withBlend(spec: ComparisonSpec, operands: OperandSpec[], percent: number[], renormalize: boolean): ComparisonSpec {
    return { ...blendFromPercent(operands, percent, renormalize), time: spec.time, reference: spec.reference };
}

/** The next operand a blend or formula can take: a different model than the last one when there is one. */
export function nextOperand(spec: Pick<ComparisonSpec, 'operands'>): OperandSpec | null {
    const id = (['a', 'b', 'c', 'd'] as const).find(letter => !spec.operands.some(o => o.id === letter));
    if (!id) return null;
    const last = spec.operands[spec.operands.length - 1];
    const taken = new Set(spec.operands.map(o => o.model));
    const dataset = COMPARE_MODEL_IDS.find(m => !taken.has(m) && modelHasField(last.fieldId, m, getDataset(m).ensembles[0]));
    return dataset ? { id, model: dataset, product: getDataset(dataset).ensembles[0], fieldId: last.fieldId, run: { kind: 'latest' } } : { ...latestRun(last), id };
}

/** The colour scale's half range in the unit the person reads, and back. `display` maps stored values to shown values. */
export function halfToStored(shown: number, display: (stored: number) => number): number {
    const scale = display(1) - display(0);
    return scale === 0 ? shown : shown / scale;
}

/** More member reads than the preset cap allows when started together (the existing rule for "Compare members"). */
export function compareOverBudget(spec: ComparisonSpec): boolean {
    const mb = spec.operands.reduce((total, o) => {
        const dataset = getDataset(o.model);
        return total + (isComputedProduct(dataset, o.product) ? membersRead(dataset, o.product) * MEMBER_READ_MB : 0);
    }, 0);
    return mb > COMPARISON_MEMBER_BUDGET_MB;
}

/** True when the operand is an instant scalar: the only kind the worker can read at two steps and weight in time. */
export function interpolableOperand(o: OperandSpec): boolean {
    const def = getModelField(o.fieldId);
    return !!def && def.kind === 'scalar' && inputsFor(def, o.model).every(s => s.timing === 'instant');
}

export interface AlignedStep extends ViewerStep {
    alignment: 'native' | 'held' | 'interpolated';
    per: Partial<Record<OperandId, TimeSample[]>>;
}

const operandName = (o: OperandSpec) => `${o.id.toUpperCase()} (${getDataset(o.model).shortLabel})`;

/** Valid times a comparison can be drawn at, from the run each operand reads, and why there are none when there are none. */
export function alignedCatalog(spec: ComparisonSpec, runs: Partial<Record<OperandId, Pick<ModelRunInfo, 'initMs' | 'published'>>>): { steps: AlignedStep[]; reason: string | null } {
    const lists = spec.operands.map(o => {
        const run = runs[o.id];
        return { o, steps: run ? viewerSteps(getDataset(o.model), run, o.fieldId) : [] };
    });
    if (lists.some(({ o }) => !runs[o.id])) return { steps: [], reason: null };
    const aligned = alignSteps(lists.map(({ o, steps }) => ({ id: o.id, steps, interpolable: interpolableOperand(o) })), spec.time);
    const first = aligned[0]?.validMs ?? 0;
    const steps: AlignedStep[] = aligned.map(step => ({ ...step, minutes: (step.validMs - first) / 60_000 }));
    if (steps.length) return { steps, reason: null };
    const empty = lists.find(({ steps: s }) => !s.some(step => step.published));
    if (empty) return { steps, reason: `${operandName(empty.o)} has no published forecast step yet.` };
    const names = lists.map(({ o }) => operandName(o)).join(' and ');
    return { steps, reason: spec.time === 'exact' ? `${names} have no valid time in common. Hold or interpolate to compare them.` : `${names} cannot be lined up in time with this setting.` };
}

/** What the step bar marks: only the steps that are not a native read of every operand. */
export function alignmentMarks(lists: readonly (readonly ViewerStep[])[]): Map<number, 'held' | 'interpolated'> {
    const marks = new Map<number, 'held' | 'interpolated'>();
    for (const list of lists) for (const step of list) {
        const alignment = (step as Partial<AlignedStep>).alignment;
        if (alignment === 'held' || alignment === 'interpolated') marks.set(step.validMs, marks.get(step.validMs) === 'interpolated' ? 'interpolated' : alignment);
    }
    return marks;
}

// ---- playback ----------------------------------------------------------------------------------------------

/** One deterministic field per operand and no interpolation: the only comparisons that are cheap enough to animate. */
export function isDeterministicComparison(spec: ComparisonSpec): boolean {
    return spec.time !== 'interpolate' && spec.operands.every(o => !getDataset(o.model).ensemble);
}

/** About how much one frame of a comparison reads. */
export function estimateCompareCost(spec: ComparisonSpec): number {
    return spec.operands.length * COMPARE_OPERAND_READ_MB;
}

export const PLAYBACK_OFF_REASON = 'Animation is off for ensemble and interpolated comparisons';
type PlaybackGate = 'allowed' | 'warn' | { disabled: string };

/** Whether Play may start for the visible panels. Stepping by hand is never gated. */
export function comparePlayback(panels: readonly PanelEntry[], acknowledged: boolean): PlaybackGate {
    const derived = panels.filter(isComparisonPanel);
    if (!derived.length) return 'allowed';
    if (!derived.every(panel => isDeterministicComparison(panel.compare))) return { disabled: PLAYBACK_OFF_REASON };
    return acknowledged ? 'allowed' : 'warn';
}
