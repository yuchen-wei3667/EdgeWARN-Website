'use client';

import { useEffect, useMemo, useState } from 'react';
import { checkComparison } from '@edgewarn/web-utils/models';
import type { ComparisonSpec } from '@/utils/models/compare/types';
import viewer from '../ModelViewer.module.css';
import { FORMULA_EXAMPLES } from './comparePanels';
import styles from './Compare.module.css';

interface Props {
    spec: ComparisonSpec;
    onApply: (expr: string) => void;
}

/** A pause after the last key before a valid formula is applied, so typing does not start a read per keystroke. */
const APPLY_DELAY_MS = 600;
const FUNCTIONS = 'abs sqrt exp ln log10 min max clamp where wavg valid round floor ceil sign sin cos tan atan2 deg rad pi e';

/** One text box for a pointwise formula over the operands a to d, checked as you type. */
export function FormulaBox({ spec, onApply }: Props) {
    const [text, setText] = useState(spec.expr);
    const verdict = useMemo(() => {
        try { const { checked } = checkComparison({ ...spec, expr: text }); return { ok: true as const, units: checked.units, kind: checked.valueKind }; }
        catch (error) { return { ok: false as const, message: (error as Error).message }; }
    }, [spec, text]);
    useEffect(() => {
        if (!verdict.ok || text === spec.expr) return;
        const timer = setTimeout(() => onApply(text), APPLY_DELAY_MS);
        return () => clearTimeout(timer);
        // onApply is a fresh closure each render; the text and verdict are what decide.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [text, verdict.ok]);
    const names = spec.operands.map(o => o.id).join(', ');
    return (
        <fieldset className={viewer.ensembleSection}>
            <legend>Formula <span className={styles.experimental}>Experimental</span></legend>
            <textarea
                className={styles.formula}
                aria-label="Formula"
                aria-invalid={!verdict.ok}
                aria-describedby="compare-formula-status"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                rows={2}
                value={text}
                onChange={event => setText(event.target.value)}
            />
            <p id="compare-formula-status" className={verdict.ok ? styles.hint : styles.problem} role={verdict.ok ? 'status' : 'alert'}>
                {verdict.ok ? `Valid. Gives ${verdict.units ? verdict.units : 'a unitless value'}.` : verdict.message}
            </p>
            <p className={styles.hint}>Use {names}. Experimental: check a result before you rely on it.</p>
            <div className={viewer.productRow} role="group" aria-label="Formula examples">
                {FORMULA_EXAMPLES.map(example => <button key={example.expr} type="button" className={viewer.chip} onClick={() => setText(example.expr)}>{example.label}</button>)}
            </div>
            <details className={styles.disclosure}>
                <summary className={styles.disclosureSummary}>Functions</summary>
                <p className={styles.hint}>{FUNCTIONS}. Operators: + - * / ^ comparisons, &amp;&amp; || !</p>
            </details>
        </fieldset>
    );
}
