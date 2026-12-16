'use client';

import type { useModelViewer } from '../useModelViewer';
import styles from '../ModelViewer.module.css';

interface Props {
    viewer: ReturnType<typeof useModelViewer>;
}

/** Map tools over the selected panel's field, under its layers in the Models window. */
export function FieldToolsBody({ viewer }: Props) {
    const frame = viewer.panels[viewer.active].frame;
    const { areaStats } = viewer;
    return (
        <div className={`${styles.layers} ${styles.modelLayers}`} role="group" aria-label="Map tools">
            <label className={styles.toggle} title="Statistics and a histogram of the field on screen over an area you draw">
                <input
                    type="checkbox"
                    checked={areaStats.open}
                    disabled={!frame}
                    onChange={() => {
                        if (areaStats.open) { areaStats.close(); return; }
                        areaStats.start();
                        // The sheet covers the map on a phone; drawing needs the map.
                        if (viewer.isPhone) viewer.closeSheet();
                    }}
                />
                Area statistics
            </label>
        </div>
    );
}
