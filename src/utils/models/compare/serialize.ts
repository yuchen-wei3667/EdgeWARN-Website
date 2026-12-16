import { formatRunId, parseRunId } from '../viewerParams.ts';
import { describeSpec, absDiffSpec, diffSpec, percentDiffSpec, zscoreSpec, getModelField, isPackedTypeField, modelHasField, getDataset, VIEWER_MODEL_IDS, type EnsembleProduct, type ModelId, offeredProducts, parseThreshold, thresholdKey } from '@edgewarn/web-utils/models';
import type { ComparisonSpec, OperandId, OperandSpec, RunRef, TimePolicy } from './types.ts';

/** The longest expression a link may carry; the engine's own limit. */
const MAX_EXPR_CHARS = 512;
const IDS: OperandId[] = ['a', 'b', 'c', 'd'];
const PRESETS = { diff: diffSpec, abs: absDiffSpec, pct: percentDiffSpec, z: zscoreSpec } as const;
const OPERAND_COUNT = { diff: 2, abs: 2, pct: 2, z: 3 } as const;
const TIMES: TimePolicy[] = ['exact', 'hold', 'interpolate'];

type ParsedComparison =
    | { ok: true; spec: ComparisonSpec; half?: number; notes: string[] }
    | { ok: false; message: string };

const runToken = (run: RunRef): string =>
    run.kind === 'latest' ? 'latest' : run.kind === 'pin' ? formatRunId(run.initMs) : `-${run.hours}h`;

function operandToken(o: OperandSpec): string {
    const tail = o.product === 'member' && o.member !== undefined ? `.m${o.member}` : o.product === 'exceed' && o.threshold ? `.t${thresholdKey(o.threshold)}` : '';
    return `${o.model}.${o.product}.${o.fieldId}.${runToken(o.run)}${tail}`;
}

/** The query string of one derived panel. Presets carry parameters only; a blend or formula carries its expression. */
export function serializeComparison(spec: ComparisonSpec, half?: number): URLSearchParams {
    const kind = describeSpec(spec).kind;
    const preset = kind === 'diff' || kind === 'run' ? 'diff' : kind === 'absdiff' ? 'abs' : kind === 'percent' ? 'pct' : kind === 'zscore' ? 'z' : 'x';
    const params = new URLSearchParams();
    params.set('cmp', preset);
    spec.operands.forEach(o => params.set(o.id, operandToken(o)));
    params.set('ref', spec.reference);
    params.set('time', spec.time);
    if (half !== undefined) params.set('r', String(half));
    if (preset === 'x') params.set('x', spec.expr);
    return params;
}

function parseOperand(id: OperandId, text: string | null, notes: string[]): OperandSpec | string {
    if (!text) return `Operand ${id.toUpperCase()} is missing.`;
    const [model, product, field, runText, extra] = text.split('.');
    if (!(VIEWER_MODEL_IDS as readonly string[]).includes(model)) return `Operand ${id.toUpperCase()}: "${model}" is not a viewer model.`;
    const dataset = getDataset(model as ModelId);
    const products = new Set<EnsembleProduct>([...dataset.ensembles, ...offeredProducts(dataset)]);
    if (!products.has(product as EnsembleProduct)) return `Operand ${id.toUpperCase()}: ${dataset.label} has no ${product} product.`;
    const def = getModelField(field);
    if (!def || def.kind === 'categorical' || isPackedTypeField(def) || !modelHasField(field, dataset.id, product as EnsembleProduct)) return `Operand ${id.toUpperCase()}: ${dataset.label} cannot be compared on "${field}".`;
    let run: RunRef = { kind: 'latest' };
    if (runText && runText !== 'latest') {
        const offset = /^-(\d{1,3})h$/.exec(runText);
        const pinned = parseRunId(runText);
        if (offset && id !== 'a' && Number(offset[1]) > 0) run = { kind: 'offset', from: 'a', hours: Number(offset[1]) };
        else if (pinned !== null && dataset.cycleHours.includes(new Date(pinned).getUTCHours())) run = { kind: 'pin', initMs: pinned };
        else notes.push(`Operand ${id.toUpperCase()}: "${runText}" is not a ${dataset.label} run, so the latest is used.`);
    }
    const out: OperandSpec = { id, model: dataset.id, product: product as EnsembleProduct, fieldId: def.id, run };
    if (product === 'member' && extra?.startsWith('m')) { const member = Number(extra.slice(1)); if (Number.isInteger(member) && member >= 0) out.member = member; }
    if (product === 'exceed' && extra?.startsWith('t')) { const threshold = parseThreshold(extra.slice(1)); if (threshold) out.threshold = threshold; }
    return out;
}

/** Reads a derived panel's query string. Anything that cannot be drawn is refused with a sentence; the rest comes with notes. */
export function parseComparisonParams(params: URLSearchParams): ParsedComparison {
    const kind = params.get('cmp') ?? '';
    const notes: string[] = [];
    const preset = kind in PRESETS ? kind as keyof typeof PRESETS : null;
    if (!preset && kind !== 'x') return { ok: false, message: `"${kind}" is not a comparison.` };
    const wanted = preset ? OPERAND_COUNT[preset] : IDS.filter(id => params.has(id)).length;
    if (wanted < 2 || wanted > IDS.length) return { ok: false, message: 'A comparison needs two to four operands.' };
    const operands: OperandSpec[] = [];
    for (const id of IDS.slice(0, wanted)) {
        const operand = parseOperand(id, params.get(id), notes);
        if (typeof operand === 'string') return { ok: false, message: operand };
        operands.push(operand);
    }
    let spec: ComparisonSpec;
    if (preset) spec = PRESETS[preset](operands);
    else {
        const expr = params.get('x') ?? '';
        if (!expr) return { ok: false, message: 'The formula is empty.' };
        if (expr.length > MAX_EXPR_CHARS) return { ok: false, message: `The formula is longer than ${MAX_EXPR_CHARS} characters.` };
        spec = { v: 1, operands, expr, reference: 'coarsest', time: 'exact' };
    }
    const ref = params.get('ref');
    if (ref === 'finest' || ref === 'coarsest' || operands.some(o => o.id === ref)) spec = { ...spec, reference: ref as ComparisonSpec['reference'] };
    else if (ref !== null) notes.push(`"${ref}" is not a reference grid, so the default is used.`);
    const time = params.get('time');
    if (TIMES.includes(time as TimePolicy)) spec = { ...spec, time: time as TimePolicy };
    else if (time !== null) notes.push(`"${time}" is not a time policy, so exact times are used.`);
    const half = params.has('r') ? Number(params.get('r')) : undefined;
    if (half !== undefined && !(Number.isFinite(half) && half > 0)) notes.push('The colour range in the link is not a positive number, so the default is used.');
    return { ok: true, spec, ...(half !== undefined && Number.isFinite(half) && half > 0 ? { half } : {}), notes };
}
