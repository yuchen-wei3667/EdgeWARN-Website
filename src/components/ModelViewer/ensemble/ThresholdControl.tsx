'use client';

import { useMemo, useState } from 'react';
import type { Colormap } from '@/types';
import type { ModelFieldDef } from '@edgewarn/web-utils/models';
import type { ExceedThreshold } from '@edgewarn/web-utils/models';
import { modelDisplayUnits } from '../../Map/layers/models/modelColormap';
import { displayFromStored, storedFromDisplay, thresholdInRange, thresholdPresets, thresholdSentence, type ThresholdUnits } from './threshold';
import styles from '../ModelViewer.module.css';

interface Props {
    def: ModelFieldDef;
    units: ThresholdUnits;
    /** The field's colormap in the units the person reads. */
    display: Colormap;
    threshold: ExceedThreshold;
    onChange: (threshold: ExceedThreshold) => void;
}

/** Above or below, a number in the units the person reads, and a few one-click values; the sentence says what the map shows. */
export function ThresholdControl({ def, units, display, threshold, onChange }: Props) {
    const unit = modelDisplayUnits(def, units);
    const shown = displayFromStored(def, units, threshold.value);
    // What was typed stays as typed ("35." mid-entry, or a bad entry with its message) until the number changes from outside.
    const [typed, setTyped] = useState<{ text: string; error: string | null } | null>(null);
    const presets = useMemo(() => thresholdPresets(def, units, display), [def, units, display]);
    const mine = typed !== null && (typed.error !== null || Number(typed.text) === shown) ? typed : null;
    const text = mine?.text ?? String(shown);
    const error = mine?.error ?? null;

    const commit = (value: number) => onChange({ op: threshold.op, value: Number(storedFromDisplay(def, units, value).toFixed(4)) });
    const pick = (value: number) => { setTyped(null); commit(value); };
    const type = (next: string) => {
        const value = Number(next);
        if (next.trim() === '' || !Number.isFinite(value)) { setTyped({ text: next, error: 'Enter a number.' }); return; }
        if (!thresholdInRange(display, value)) { setTyped({ text: next, error: `Pick a value between ${display.range[0]} and ${display.range[1]} ${unit}.` }); return; }
        setTyped({ text: next, error: null });
        commit(value);
    };

    return (
        <fieldset className={styles.ensembleSection} data-tour="models-threshold">
            <legend>Threshold</legend>
            <div className={styles.thresholdRow}>
                <select
                    className={styles.ensembleSelect}
                    aria-label="Above or below"
                    value={threshold.op}
                    onChange={(event) => onChange({ op: event.target.value === '<' ? '<' : '>', value: threshold.value })}
                >
                    <option value=">">Above</option>
                    <option value="<">Below</option>
                </select>
                <input
                    className={styles.numberInput}
                    type="text"
                    inputMode="decimal"
                    aria-label={`Threshold in ${unit}`}
                    aria-invalid={error !== null}
                    value={text}
                    onChange={(event) => type(event.target.value)}
                />
                <span>{unit}</span>
            </div>
            {error && <p className={styles.fieldError} role="alert">{error}</p>}
            <div className={styles.productRow}>
                {presets.map((value) => (
                    <button key={value} type="button" className={styles.chip} aria-pressed={value === shown} onClick={() => pick(value)}>{value}</button>
                ))}
            </div>
            <p className={styles.sentence}>{thresholdSentence(def.label, threshold.op, shown, unit)}</p>
        </fieldset>
    );
}
