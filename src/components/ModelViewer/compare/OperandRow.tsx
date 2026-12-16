'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { fieldsForModel, resolveModelFieldId } from '@edgewarn/web-utils/models';
import type { OperandSpec } from '@/utils/models/compare/types';
import { COMPARE_MODEL_IDS, getDataset, type EnsembleProduct, type ModelId } from '@edgewarn/web-utils/models';
import { firstMember, memberIds, memberLabel, offeredProducts, PRODUCT_LABELS } from '@edgewarn/web-utils/models';
import { useModelRuns } from '../../Map/hooks/useModelRuns';
import { ModelMenu } from '../../Map/ui/models/ModelMenu';
import { CommitNumber } from './CommitNumber';
import { olderRunHours } from './comparePanels';
import styles from './Compare.module.css';
import { utcDayHour } from '@/utils/helpers/format';

const HOUR_MS = 3_600_000;
const MAX_PERCENT = 100;

interface Props {
    operand: OperandSpec;
    /** Returns why the change cannot be drawn, or null when it was applied. */
    onChange: (next: OperandSpec) => string | null;
    onRemove?: () => void;
    /** Run to run: B is A at an earlier run, so its run is chosen as hours before A and nothing else is edited. */
    derivedFromA?: boolean;
    /** Start of the run A reads, once known; the earlier runs B can take are counted back from it. */
    anchorInitMs?: number | null;
    onOffset?: (hours: number) => void;
    /** Draws the "vs" on the seam between this side and the one before it. */
    versus?: boolean;
    /** A line of a list instead of one side of a matchup. */
    listed?: boolean;
    /** This operand's weight in whole percent, shown on its line when the list is a blend. */
    weight?: { percent: number; onCommit: (percent: number) => void };
}

const EXCEED_PROBLEM = 'A chance of exceeding a value cannot be compared yet. Pick another product.';

/** One operand: the model, its ensemble product, and the init time of the run it reads. The field is shared and chosen above. */
export function OperandRow({ operand, onChange, onRemove, derivedFromA = false, anchorInitMs = null, onOffset, versus = false, listed = false, weight }: Props) {
    const pinned = operand.run.kind === 'pin' ? operand.run.initMs : null;
    const runs = useModelRuns({ enabled: !derivedFromA, model: operand.model, run: pinned ?? 'latest' });
    const [problem, setProblem] = useState<string | null>(null);
    const dataset = getDataset(operand.model);
    const apply = (next: OperandSpec) => setProblem(onChange(next));
    const letter = operand.id.toUpperCase();

    const setModel = (model: ModelId) => {
        const next = getDataset(model);
        const product = next.ensembles[0];
        apply({
            id: operand.id, model, product, fieldId: resolveModelFieldId(operand.fieldId, model, product) ?? next.defaultField,
            run: operand.run.kind === 'pin' ? { kind: 'latest' } : operand.run,
        });
    };
    const setProduct = (product: EnsembleProduct) => {
        if (product === 'exceed') { setProblem(EXCEED_PROBLEM); return; }
        const fieldId = resolveModelFieldId(operand.fieldId, operand.model, product) ?? fieldsForModel(operand.model, product)[0]?.id ?? dataset.defaultField;
        apply({ id: operand.id, model: operand.model, product, fieldId, run: operand.run, ...(product === 'member' && dataset.ensemble ? { member: firstMember(dataset.ensemble) } : {}) });
    };
    const setMember = (member: number) => apply({ ...operand, product: 'member', member });

    const setRun = (value: string) => apply({ ...operand, run: value === 'latest' ? { kind: 'latest' } : { kind: 'pin', initMs: Number(value) } });
    const hoursBefore = operand.run.kind === 'offset' ? operand.run.hours : undefined;

    const productChoices = offeredProducts(dataset);

    const model = derivedFromA
        ? <span className={styles.modelName}>{dataset.shortLabel}</span>
        : <ModelMenu model={operand.model} ids={COMPARE_MODEL_IDS} onChange={setModel} fill alignEnd={!listed && (operand.id === 'b' || operand.id === 'd')} />;
    const remove = onRemove && <button type="button" className={styles.iconButton} aria-label={`Remove operand ${letter}`} onClick={onRemove}><X aria-hidden="true" /></button>;
    const productControls = !derivedFromA && productChoices.length > 1 && (
        <>
            <select className={styles.quietSelect} aria-label={`Operand ${letter} ensemble product`} value={operand.product === 'nsprd' ? 'sprd' : operand.product} onChange={event => setProduct(event.target.value as EnsembleProduct)}>
                {productChoices.map(p => <option key={p} value={p}>{PRODUCT_LABELS[p]}</option>)}
            </select>
            {operand.product === 'member' && dataset.ensemble && (
                <select className={styles.quietSelect} aria-label={`Operand ${letter} member`} value={operand.member ?? firstMember(dataset.ensemble)} onChange={event => setMember(Number(event.target.value))}>
                    {memberIds(dataset.ensemble).map(id => <option key={id} value={id}>{memberLabel(id)}</option>)}
                </select>
            )}
        </>
    );
    const runSelect = derivedFromA ? (
        <select className={styles.select} aria-label={`Operand ${letter} run`} disabled={anchorInitMs === null} value={String(hoursBefore ?? '')} onChange={event => onOffset?.(Number(event.target.value))}>
            {anchorInitMs === null || hoursBefore === undefined
                ? <option value="">Finding runs…</option>
                : olderRunHours(operand.model, anchorInitMs, hoursBefore).map(hours => (
                    <option key={hours} value={hours}>{utcDayHour(anchorInitMs - hours * HOUR_MS)} · {hours} h before A</option>
                ))}
        </select>
    ) : (
        <select className={styles.select} aria-label={`Operand ${letter} run`} value={pinned === null ? 'latest' : String(pinned)} onChange={event => setRun(event.target.value)}>
            <option value="latest">{runs.newest ? `Latest · ${utcDayHour(runs.newest.initMs)}` : 'Latest run'}</option>
            {pinned !== null && !runs.runs.some(r => r.initMs === pinned) && <option value={pinned}>{utcDayHour(pinned)}</option>}
            {runs.runs.map(r => <option key={r.initMs} value={r.initMs} disabled={r.published === 0}>{utcDayHour(r.initMs)}{r.published === 0 ? ' · not out yet' : ''}</option>)}
        </select>
    );

    if (listed) {
        return (
            <div className={styles.listRow} role="group" aria-label={`Operand ${letter}`}>
                <span className={styles.operandId} aria-hidden="true">{letter}</span>
                <div className={styles.listModel}>{model}</div>
                <div className={styles.listRun}>{runSelect}</div>
                {weight ? (
                    <div className={styles.listWeight}>
                        <CommitNumber label={`Weight of ${letter}, percent`} value={weight.percent} min={0} max={MAX_PERCENT} step={5} onCommit={weight.onCommit} />
                        <span className={styles.unit}>%</span>
                    </div>
                ) : <div aria-hidden="true" />}
                {remove ?? <span className={styles.listSpacer} aria-hidden="true" />}
                {productControls && <div className={styles.listDetail}>{productControls}</div>}
                {problem && <p className={`${styles.problem} ${styles.listDetail}`} role="alert">{problem}</p>}
            </div>
        );
    }

    return (
        <div className={styles.operand} role="group" aria-label={`Operand ${letter}`}>
            {versus && <span className={styles.versus} aria-hidden="true">vs</span>}
            <div className={styles.operandHead}>
                <span className={styles.operandId} aria-hidden="true">{letter}</span>
                <div className={styles.modelSlot}>{model}</div>
                {remove}
            </div>
            <div className={styles.productPair}>{productControls}</div>
            <label className={styles.initField}>{runSelect}</label>
            {problem && <p className={styles.problem} role="alert">{problem}</p>}
        </div>
    );
}
