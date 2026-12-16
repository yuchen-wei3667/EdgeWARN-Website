'use client';

import type { ReactNode } from 'react';
import type { Colormap } from '@/types';
import type { EnsembleProduct, ModelDataset, ModelFieldDef } from '@edgewarn/web-utils/models';
import { VIEWER_SHORTCUTS } from '../Map/keyboard/shortcutRegistry';
import { keyName } from '../Map/keyboard/shortcutOverlayModel';
import { ModelFieldBrowser, ModelsFrame } from '../Map/ui/models/ModelsWindow';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { dataCredit } from './viewerStatus';
import styles from './ModelViewer.module.css';

/** The credit for the data on screen. Nothing for the producer's own data. */
export function DataCredit({ dataset }: { dataset: ModelDataset }) {
    const credit = dataCredit(dataset);
    if (!credit) return null;
    return (
        <p className={styles.credit}>
            {credit.attribution}
            {credit.attribution && credit.derived ? ' ' : null}
            {credit.derived && <b>{credit.derived}</b>}
        </p>
    );
}

interface ModelsBodyProps {
    dataset: ModelDataset;
    product: EnsembleProduct;
    fieldId: string;
    onSelect: (fieldId: string) => void;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    layout: 'window' | 'phone';
    /** Map tools, under the field browser. */
    tools?: ReactNode;
    /** The panel's layer stack, or the "pick a layer" banner, over the field browser. */
    stack?: ReactNode;
    /** While a layer is being picked: why a field cannot be one. */
    blockedReason?: (def: ModelFieldDef) => string | null;
}

/** The Models window body: the panes and fields of the model, its layers, and where the data is from. */
export function ViewerModelsBody({ dataset, product, fieldId, onSelect, colormaps, tempUnit, windSpeedUnit, layout, tools = null, stack = null, blockedReason }: ModelsBodyProps) {
    return (
        <ModelsFrame layout={layout}>
            {stack}
            <ModelFieldBrowser
                model={dataset.id}
                product={product}
                activeFieldId={fieldId}
                onSelect={(id) => { if (id) onSelect(id); }}
                colormaps={colormaps}
                tempUnit={tempUnit}
                windSpeedUnit={windSpeedUnit}
                layout={layout}
                canTurnOff={false}
                family
                blockedReason={blockedReason}
            />
            {tools}
            <div className={styles.foot}>
                <DataCredit dataset={dataset} />
            </div>
        </ModelsFrame>
    );
}

interface HostBodyProps {
    dataset: ModelDataset;
    unreachable: boolean;
    host: string;
}

/** Where the data comes from and whether that host answers. */
export function HostBody({ dataset, unreachable, host }: HostBodyProps) {
    return (
        <div className={styles.layers}>
            <p className={styles.hostLine} data-unreachable={unreachable}>
                {unreachable ? `Cannot reach the ${dataset.label} data host. This page retries on its own.` : `${dataset.label} data host is reachable.`}
            </p>
            <p className={styles.credit}>Data is read straight from {host} in your browser. EdgeWARN Core is not needed.</p>
        </div>
    );
}

/** The keys this page answers to. */
export function HelpBody() {
    return (
        <dl className={styles.keys}>
            {VIEWER_SHORTCUTS.map((def) => (
                <div key={def.id} className={styles.keyRow}>
                    <dt>{def.label}</dt>
                    <dd>{def.keys.map((key) => <kbd key={key}>{keyName(key)}</kbd>)}</dd>
                </div>
            ))}
        </dl>
    );
}
