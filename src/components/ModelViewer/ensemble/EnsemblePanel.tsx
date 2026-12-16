'use client';

import { useMemo } from 'react';
import { getModelField } from '@edgewarn/web-utils/models';
import { isComputedProduct } from '@edgewarn/web-utils/models';
import { costLine } from '@/utils/models/ensembleOptions';
import { resolveModelColormap } from '../../Map/layers/models/modelColormap';
import type { useModelViewer } from '../useModelViewer';
import { ThresholdControl } from './ThresholdControl';
import styles from '../ModelViewer.module.css';

interface Props {
    viewer: ReturnType<typeof useModelViewer>;
}

/** The Ensemble window: which product to draw from the members, which member or threshold, and what that costs to read. */
export function EnsemblePanel({ viewer }: Props) {
    const { dataset, product, field, threshold, units, colormaps, membersProgress, membersUsed } = viewer;
    const ensemble = dataset.ensemble;
    const def = getModelField(field);
    const display = useMemo(() => (def ? resolveModelColormap(def, colormaps, units).display : null), [def, colormaps, units]);
    if (!ensemble) return null;
    const partial = membersUsed !== null && membersUsed.used < membersUsed.expected;

    return (
        <div className={styles.ensemble} data-tour="models-ensemble">
            {product === 'exceed' && def && display && threshold && <ThresholdControl
                def={def}
                units={units}
                display={display}
                threshold={threshold}
                onChange={viewer.setThreshold}
            />}

            <div className={styles.ensembleSection}>
                <p className={styles.costLine} data-tour="models-cost">{costLine(dataset, product)}{isComputedProduct(dataset, product) ? '; playback loads one frame ahead' : ''}</p>
                {membersProgress && <>
                    <progress className={styles.progress} value={membersProgress.done} max={membersProgress.total} aria-label="Members read" />
                    <p className={styles.costLine} role="status">Reading members {membersProgress.done} of {membersProgress.total}</p>
                </>}
                {partial && <p className={styles.costLine} data-warn="true" role="status">Incomplete: computed from {membersUsed.used} of {membersUsed.expected} members. The rest are not published yet.</p>}
            </div>
        </div>
    );
}
