'use client';

import { useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { describeSpec, relate, getDataset, getModelField, panesForModel } from '@edgewarn/web-utils/models';
import type { ComparisonSpec, OperandSpec, TimePolicy } from '@/utils/models/compare/types';
import { modelDisplayUnits, modelDisplayValue } from '../../Map/layers/models/modelColormap';
import type { useModelViewer } from '../useModelViewer';
import viewer from '../ModelViewer.module.css';
import { BlendControls } from './BlendControls';
import { CommitNumber } from './CommitNumber';
import { FormulaBox } from './FormulaBox';
import { OperandRow } from './OperandRow';
import {
    commonFields, halfToStored, interpolableOperand, MODE_LABELS, modeOf, nextOperand, offsetChoices, specForMode, specForVariant, variantOf,
    variantProblem, VARIANT_LABELS, withBlend, withField, withOffset, withOperand, type EditorMode, type Variant,
} from './comparePanels';
import styles from './Compare.module.css';

const MODES: EditorMode[] = ['difference', 'run', 'blend', 'formula'];
const VARIANTS: Variant[] = ['diff', 'abs', 'pct'];
const TIMES: Array<{ id: TimePolicy; label: string; detail: string }> = [
    { id: 'exact', label: 'Exact', detail: 'Only valid times every operand has.' },
    { id: 'hold', label: 'Hold', detail: 'A slower operand keeps its latest earlier step.' },
    { id: 'interpolate', label: 'Interpolate', detail: 'Blend a slower operand between its steps. Instant fields only.' },
];
const MAX_OPERANDS = 4;
const MAX_PERCENT = 100;

/** Whole-percent shares for the weight boxes. An even split hands the remainder to the first models, so three read 34, 33, 33 and add to 100. */
function shownShares(weights: number[] | undefined, count: number): number[] {
    const even = !weights || weights.every(w => Math.abs(w - weights[0]) < Number.EPSILON * MAX_PERCENT);
    if (even) return Array.from({ length: count }, (_, i) => Math.floor(MAX_PERCENT / count) + (i < MAX_PERCENT % count ? 1 : 0));
    return weights.map(w => Math.round(w * MAX_PERCENT));
}

/** The Models sidebar while the active panel is a comparison: how the operands combine, when they line up, and how it was computed. */
export function ComparePanelEditor({ viewer: v }: { viewer: ReturnType<typeof useModelViewer> }) {
    const panel = v.activeCompare!;
    const spec = panel.compare;
    const [mode, setMode] = useState<EditorMode>(() => modeOf(spec));
    const [problem, setProblem] = useState<string | null>(null);
    const described = describeSpec(spec);
    const field = getModelField(panel.field);
    const diverging = field?.derived?.valueKind === 'delta' || field?.derived?.valueKind === 'percent';

    const apply = (next: ComparisonSpec, half: number | undefined | 'keep' = 'keep'): string | null => {
        const error = v.setComparison(next, half === 'keep' ? panel.half : half);
        setProblem(error);
        return error;
    };
    const chooseMode = (next: EditorMode) => {
        const result = specForMode(spec, next);
        if (!apply(result)) { setMode(next); setTyped([]); }
    };
    const shared = commonFields(spec.operands);
    const panes = panesForModel(spec.operands[0].model, spec.operands[0].product);
    const withRunOffset = (next: ComparisonSpec) => mode === 'run' ? withOffset(next, described.offsetHours ?? offsets[0]?.hours ?? 6) : next;
    const changeField = (fieldId: string) => apply(withRunOffset(withField(spec, fieldId)));
    /** A model or product change keeps the shared product when every operand still offers it, else moves all to one they share. */
    const changeOperand = (next: OperandSpec): string | null => {
        const moved = withOperand(spec, next);
        const kept = spec.operands[0].fieldId;
        const candidates = moved.operands.map(o => o.id === next.id ? { ...next, fieldId: kept } : o);
        const common = commonFields(candidates);
        const fieldId = common.some(f => f.id === kept) ? kept : common.some(f => f.id === next.fieldId) ? next.fieldId : common[0]?.id;
        if (!fieldId) {
            const error = `${getDataset(next.model).shortLabel} shares no products with the other models.`;
            setProblem(error);
            return error;
        }
        return apply(withRunOffset(withField(moved, fieldId)));
    };
    const reference = [
        { id: 'coarsest', label: 'Coarser grid' }, { id: 'finest', label: 'Finer grid' },
        ...spec.operands.map(o => ({ id: o.id, label: `${o.id.toUpperCase()}'s grid (${getDataset(o.model).shortLabel})` })),
    ];
    const interpolable = spec.operands.every(interpolableOperand);
    const first = getDataset(spec.operands[0].model).grid;
    const mixedGrids = spec.operands.some(o => relate(first, getDataset(o.model).grid) !== 'identical');
    const anchor = spec.operands[0].run.kind === 'pin' ? spec.operands[0].run.initMs : v.compareRuns.a?.initMs ?? null;
    const offsets = offsetChoices(spec.operands[0].model);
    const display = field ? modelDisplayValue(field, v.units) : (value: number) => value;
    const shownHalf = v.layer.displayColormap ? Math.abs(v.layer.displayColormap.range[1]) : null;
    const canAdd = (mode === 'blend' || mode === 'formula') && spec.operands.length < MAX_OPERANDS;
    const add = () => {
        const operand = nextOperand(spec);
        if (!operand) return;
        const operands = [...spec.operands, operand];
        if (!apply(mode === 'blend' ? withBlend(spec, operands, operands.map(() => 1), described.renormalize ?? true) : { ...spec, operands })) setTyped([]);
    };
    /** Weights as typed, kept apart from the spec (which stores them scaled) so a total other than 100% can be shown. */
    const [typed, setTyped] = useState<number[]>([]);
    const blendPercent = typed.length === spec.operands.length ? typed
        : shownShares(described.weights, spec.operands.length);
    const setWeight = (index: number, value: number) => {
        const next = blendPercent.map((p, i) => i === index ? value : p);
        setTyped(next);
        if (next.some(p => p > 0)) apply(withBlend(spec, spec.operands, next, described.renormalize ?? true));
    };
    const remove = (id: string) => {
        // A comparison needs two models, so removing one of two goes back to the other on its own.
        if (spec.operands.length <= 2) { v.exitComparison(spec.operands.findIndex(o => o.id !== id)); return; }
        // A formula keeps the other letters as they are, so the names it uses still mean the same models.
        if (mode === 'formula') { apply({ ...spec, operands: spec.operands.filter(o => o.id !== id) }); return; }
        const operands = spec.operands.filter(o => o.id !== id).map((o, i) => ({ ...o, id: (['a', 'b', 'c', 'd'] as const)[i] }));
        if (mode === 'blend' && !apply(withBlend(spec, operands, operands.map(() => 1), described.renormalize ?? true))) setTyped([]);
    };

    return (
        <div className={styles.editor} data-tour="models-compare-editor">
            <div className={styles.editorHead}>
                <div>
                    <p className={styles.editorTitle}>{described.chip}<span className={viewer.tag} data-kind="derived">Derived</span></p>
                    <p className={styles.hint}>Panel {v.active + 1} is computed from the models below.</p>
                </div>
                <button type="button" className={styles.quiet} onClick={() => v.exitComparison()}><ArrowLeft aria-hidden="true" />One model</button>
            </div>
            {problem && <p className={styles.problem} role="alert">{problem}</p>}

            <fieldset className={viewer.ensembleSection}>
                <legend>Product</legend>
                <select className={styles.select} aria-label="Product" value={spec.operands[0].fieldId} onChange={event => changeField(event.target.value)}>
                    {panes.map(pane => {
                        const inPane = shared.filter(f => f.pane === pane.id);
                        return inPane.length ? <optgroup key={pane.id} label={pane.label}>{inPane.map(f => <option key={f.id} value={f.id}>{f.shortLabel}</option>)}</optgroup> : null;
                    })}
                </select>
            </fieldset>

            {mode === 'blend' || mode === 'formula' ? (
                <div className={styles.rows} role="group" aria-label={mode === 'blend' ? 'Models in the blend' : 'Models in the formula'}>
                    {spec.operands.map((o, i) => (
                        <OperandRow
                            key={o.id}
                            operand={o}
                            listed
                            onChange={changeOperand}
                            onRemove={() => remove(o.id)}
                            weight={mode === 'blend' ? { percent: blendPercent[i] ?? 0, onCommit: value => setWeight(i, value) } : undefined}
                        />
                    ))}
                </div>
            ) : (
                <div className={styles.matchup} role="group" aria-label={mode === 'run' ? 'Run against run' : 'Model against model'}>
                    {spec.operands.map((o, i) => (
                        <OperandRow
                            key={o.id}
                            operand={o}
                            derivedFromA={mode === 'run' && i === 1}
                            anchorInitMs={anchor}
                            onOffset={hours => apply(withOffset(spec, hours))}
                            versus={i === 1 && spec.operands.length === 2}
                            onChange={changeOperand}
                        />
                    ))}
                </div>
            )}
            {canAdd && <button type="button" className={styles.quiet} onClick={add}><Plus aria-hidden="true" />Add a model</button>}

            <fieldset className={viewer.ensembleSection}>
                <legend>Combine by</legend>
                <select className={styles.select} aria-label="Combine by" value={mode} onChange={event => chooseMode(event.target.value as EditorMode)}>
                    {MODES.map(m => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
                </select>
            </fieldset>

            {mode === 'difference' && (
                <fieldset className={viewer.ensembleSection}>
                    <legend>Show</legend>
                    <div className={viewer.productRow}>
                        {VARIANTS.map(variant => {
                            const reason = variant === variantOf(spec) ? null : variantProblem(spec, variant);
                            return <button key={variant} type="button" className={viewer.chip} aria-pressed={variantOf(spec) === variant} disabled={!!reason} title={reason ?? undefined} onClick={() => apply(specForVariant(spec, variant))}>{VARIANT_LABELS[variant]}</button>;
                        })}
                    </div>
                </fieldset>
            )}
            {mode === 'run' && (
                <fieldset className={viewer.ensembleSection}>
                    <legend>Shortcuts</legend>
                    {offsets.length ? (
                        <select className={styles.select} aria-label="Shortcuts" value={offsets.some(o => o.hours === described.offsetHours) ? String(described.offsetHours) : ''} onChange={event => apply(withOffset(spec, Number(event.target.value)))}>
                            {!offsets.some(o => o.hours === described.offsetHours) && <option value="" disabled>Custom</option>}
                            {offsets.map(({ hours, label }) => <option key={hours} value={hours}>{label}</option>)}
                        </select>
                    ) : <p className={styles.hint}>This model has no earlier run to compare with.</p>}
                </fieldset>
            )}
            {mode === 'blend' && <BlendControls percent={blendPercent} renormalize={described.renormalize ?? true} onRenormalize={renormalize => apply(withBlend(spec, spec.operands, blendPercent, renormalize))} />}
            {mode === 'formula' && <FormulaBox spec={spec} onApply={expr => apply({ ...spec, expr })} />}

            {v.compareReason && <p className={styles.problem} role="status">{v.compareReason}</p>}

            <details className={styles.disclosure}>
                <summary className={styles.disclosureSummary}>Valid times{mixedGrids ? ' and grid' : ''} · {TIMES.find(t => t.id === spec.time)?.label}</summary>
                <div className={styles.disclosureBody}>
                    <fieldset className={viewer.ensembleSection}>
                        <legend>Valid times</legend>
                        <div className={viewer.productRow}>
                            {TIMES.map(t => (
                                <button key={t.id} type="button" className={viewer.chip} aria-pressed={spec.time === t.id} disabled={t.id === 'interpolate' && !interpolable}
                                    title={t.id === 'interpolate' && !interpolable ? 'Only instant fields, not totals or categories, can be interpolated.' : t.detail}
                                    onClick={() => apply({ ...spec, time: t.id })}>{t.label}</button>
                            ))}
                        </div>
                        <p className={styles.hint}>{TIMES.find(t => t.id === spec.time)?.detail}{spec.time !== 'exact' ? ' Marked on the time bar.' : ''}</p>
                    </fieldset>
                    {mixedGrids && (
                        <fieldset className={viewer.ensembleSection}>
                            <legend>Grid</legend>
                            <select className={styles.select} aria-label="Reference grid" value={spec.reference} onChange={event => apply({ ...spec, reference: event.target.value as ComparisonSpec['reference'] })}>
                                {reference.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                            </select>
                            <p className={styles.hint}>Models on different grids are resampled onto this one.</p>
                        </fieldset>
                    )}
                </div>
            </details>

            {diverging && field && shownHalf !== null && (
                <fieldset className={viewer.ensembleSection}>
                    <legend>Colour range</legend>
                    <label className={styles.weightRow}>
                        <span className={styles.weightName}>Plus or minus</span>
                        <CommitNumber label="Colour range, plus or minus" value={Number(shownHalf.toPrecision(3))} min={Number.MIN_VALUE} step={Number((shownHalf / 10).toPrecision(1))}
                            onCommit={value => apply(spec, halfToStored(value, display))} />
                        <span className={styles.unit}>{modelDisplayUnits(field, v.units)}</span>
                    </label>
                    {panel.half !== undefined && <button type="button" className={styles.quiet} onClick={() => apply(spec, undefined)}>Reset range</button>}
                </fieldset>
            )}

        </div>
    );
}
