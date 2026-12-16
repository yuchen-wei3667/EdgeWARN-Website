import type { ReactNode } from 'react';
import styles from './Sounding.module.css';

interface Props {
    skewT: ReactNode;
    hodograph: ReactNode;
    insets: ReactNode;
    /** The parameter column: SHARPpy's text panels, or the model comparison table. */
    side: ReactNode;
}

/**
 * The desktop plate: the Skew-T at full height on the left, the hodograph and its insets in the middle, the parameters on the
 * right in their own scroller. The columns wrap under one another when the window is too narrow for all three.
 */
export function SoundingPlate({ skewT, hodograph, insets, side }: Props) {
    return (
        <div className={styles.plate}>
            <div className={styles.platePlot}>{skewT}</div>
            <div className={styles.plateMid}>
                <div className={styles.plateHodo}>{hodograph}</div>
                {insets}
            </div>
            <div className={styles.plateSide}>
                <div className={styles.plateSideScroll}>{side}</div>
            </div>
        </div>
    );
}
