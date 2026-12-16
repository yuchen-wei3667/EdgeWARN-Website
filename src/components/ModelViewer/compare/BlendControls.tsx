'use client';

import viewer from '../ModelViewer.module.css';
import styles from './Compare.module.css';

interface Props {
    /** The weights as typed, in whole percent. */
    percent: number[];
    renormalize: boolean;
    /** Applies the missing-data rule. */
    onRenormalize: (renormalize: boolean) => void;
}

const MAX_PERCENT = 100;

/** What the weights add up to, and what happens where one model has no data. The weights themselves sit on the model rows. */
export function BlendControls({ percent, renormalize, onRenormalize }: Props) {
    const total = percent.reduce((a, b) => a + b, 0);
    return (
        <>
            <p className={styles.hint} data-warn={total !== MAX_PERCENT ? 'true' : undefined}>
                {total === MAX_PERCENT ? 'Weights add to 100%.' : total > 0 ? `Weights add to ${total}%. They are scaled to 100%.` : 'Give at least one model a weight.'}
            </p>
            <div className={viewer.productRow} role="group" aria-label="Where a model has no data">
                <button type="button" className={viewer.chip} aria-pressed={renormalize} onClick={() => onRenormalize(true)}>Use what is available</button>
                <button type="button" className={viewer.chip} aria-pressed={!renormalize} onClick={() => onRenormalize(false)}>Require every model</button>
            </div>
        </>
    );
}
