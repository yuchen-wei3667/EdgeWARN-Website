'use client';

import { useMemo, useState, type ReactNode } from 'react';
import type { Colormap } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import { fieldsForModel, getModelField, isVectorField, modelHasIsobars, panesForModel, type ModelFieldDef, type ModelPaneId } from '@edgewarn/web-utils/models';
import { getDataset, MAP_MODEL_IDS, MODEL_DATASETS, type EnsembleProduct, type ModelDataset, type ModelId } from '@edgewarn/web-utils/models';
import { offeredProducts, PRODUCT_LABELS } from '@edgewarn/web-utils/models';
import { groupModels } from '@edgewarn/web-utils/models';
import { computedTag, normalizedSpreadAvailable } from '@/utils/models/ensembleOptions';
import { runCycle } from '@edgewarn/web-utils/models';
import { formatRunDisplay } from '@/utils/models/viewerParams';
import { ModelRunPicker } from './RunMenu';
import { familyFields, familyPanes, familyPickerIds, modelFamily } from '@edgewarn/web-utils/models';
import { ModelMenu } from './ModelMenu';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { OpacityControl } from '../../../UI/Panels/layerPicker/OpacityControl';
import { ReliefControl } from '../../../UI/MapControls/ReliefControl';
import { supportsRelief } from '../../layers/models/modelRelief';
import { modelDisplayUnits, resolveModelColormap } from '../../layers/models/modelColormap';
import type { ModelLayerStatus } from '../../maplibre/ModelMapLibreLayer';
import type { ModelFrameInfo } from '../../maplibre/useModelMapLibreLayer';
import type { ModelRunsState } from '../../hooks/useModelRuns';
import styles from './ModelsWindow.module.css';
import { pad2, utcDayHour } from '@/utils/helpers/format';

const cycleLabel = formatRunDisplay;

export { ModelRunPicker } from './RunMenu';

/** "F+6h" for hourly models, "F+6h15m" for the 15-minute products. */
export function stepLabel(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `F+${h}h` : `F+${h}h${pad2(m)}m`;
}

/** The colormap as a CSS gradient, for the small swatch beside each field. */
function swatchGradient(colormap: Colormap): string {
    const stops = colormap.thresholds;
    const [lo, hi] = colormap.range;
    const span = hi - lo || 1;
    const color = (t: Colormap['thresholds'][number]) => `rgba(${t.rgb[0]}, ${t.rgb[1]}, ${t.rgb[2]}, ${((t.alpha ?? 255) / 255).toFixed(2)})`;
    if (!colormap.interpolate) {
        return `linear-gradient(90deg, ${stops.map((t, i) => `${color(t)} ${(i / stops.length) * 100}% ${((i + 1) / stops.length) * 100}%`).join(', ')})`;
    }
    return `linear-gradient(90deg, ${stops.map((t) => `${color(t)} ${Math.min(100, Math.max(0, ((t.value - lo) / span) * 100)).toFixed(1)}%`).join(', ')})`;
}

interface ModelPickerProps {
    model: ModelId;
    product: EnsembleProduct;
    cycle?: number;
    onChange: (model: ModelId) => void;
    onProductChange: (product: EnsembleProduct) => void;
    /** Reads as text in the window's title bar instead of as a boxed field. */
    inline?: boolean;
    /** The datasets to offer. The map's models when left out. */
    ids?: readonly ModelId[];
    /** Use the searchable menu for the inline viewer selector. */
    grouped?: boolean;
    /** The field on screen; a product that cannot be computed for it (a wind, a category) is disabled. */
    fieldId?: string;
    /** Viewer-specific control shown beside the ensemble mode selector. */
    memberControl?: ReactNode;
}

/**
 * Which dataset to draw. The 15-minute products carry only the native near-surface components, so
 * they offer fewer panes than the hourly ones; the label says which cadence a dataset has, because
 * the difference is not obvious from the fields it shows.
 */
export function ModelPicker({ model, product, cycle, onChange, onProductChange, inline, ids = MAP_MODEL_IDS, grouped = false, memberControl }: ModelPickerProps) {
    const dataset = getDataset(model);
    const className = inline ? `${styles.modelPicker} ${styles.inline}` : styles.modelPicker;
    const groups = useMemo(() => groupModels(familyPickerIds(ids)), [ids]);
    const products = offeredProducts(dataset);
    const selectedProduct = product === 'nsprd' ? 'sprd' : product;
    return (
        <>
            {grouped && inline ? (
                <ModelMenu model={model} ids={ids} onChange={onChange} inline />
            ) : (
                <select
                    className={className}
                    data-tour="models-dataset"
                    aria-label="Model dataset"
                    value={modelFamily(model)}
                    onChange={(event) => onChange(event.target.value as ModelId)}
                >
                    {groups.map((group) => (
                        <optgroup key={group.id} label={group.label}>
                            {group.ids.map((id) => <option key={id} value={id}>{MODEL_DATASETS[id].label}</option>)}
                        </optgroup>
                    ))}
                </select>
            )}
            {products.length > 1 && <div className={styles.productControl} data-viewer-product={grouped && inline ? 'true' : undefined}>
                <select
                    className={`${className} ${styles.productSelect}`}
                    data-tour="models-product"
                    aria-label="Ensemble product"
                    value={selectedProduct}
                    onChange={(event) => onProductChange(event.target.value as EnsembleProduct)}
                >
                    {products.map((p) => (
                        <option key={p} value={p}>{PRODUCT_LABELS[p]}{computedTag(dataset, p)}</option>
                    ))}
                </select>
                {(product === 'sprd' || product === 'nsprd') && dataset.products.some((item) => item.id === 'nsprd') && <select
                    className={`${className} ${styles.spreadMode}`}
                    aria-label="Spread values"
                    value={product}
                    onChange={(event) => onProductChange(event.target.value as EnsembleProduct)}
                >
                    <option value="sprd">Raw</option>
                    <option value="nsprd" disabled={!normalizedSpreadAvailable(dataset, cycle)}>Normalized</option>
                </select>}
                {product === 'member' && memberControl}
            </div>}
        </>
    );
}

interface ModelFieldBrowserProps {
    model: ModelId;
    product?: EnsembleProduct;
    activeFieldId: string | null;
    /** Called with the field to show, or null to turn it off (pressing the field that is on). */
    onSelect: (fieldId: string | null) => void;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    layout?: 'window' | 'phone';
    /** A field this list may not pick, because the other side of the split shows it. */
    unavailableFieldId?: string | null;
    /** Whether pressing the field that is on turns it off. A page that always shows a field leaves this off. */
    canTurnOff?: boolean;
    /** Show related wave sources under their parent model. */
    family?: boolean;
    /** Why a field may not be picked right now, or null when it may. */
    blockedReason?: (def: ModelFieldDef) => string | null;
}

/** The panes (surface, pressure levels, severe, winter, precip) beside the fields of the open pane. */
export function ModelFieldBrowser({ model, product = 'mean', activeFieldId, onSelect, colormaps, tempUnit, windSpeedUnit, layout = 'window', unavailableFieldId = null, canTurnOff = true, family = false, blockedReason }: ModelFieldBrowserProps) {
    const fields = useMemo(() => family ? familyFields(model, product) : fieldsForModel(model, product), [model, product, family]);
    const panes = useMemo(() => family ? familyPanes(model, product) : panesForModel(model, product), [model, product, family]);
    const active = getModelField(activeFieldId);
    const [pane, setPane] = useState<ModelPaneId>(() => active?.pane ?? 'surface');
    // Switching datasets can leave the open pane with no fields; fall back to the first that has some.
    const shownPane = fields.some((f) => f.pane === pane) ? pane : (panes[0]?.id ?? 'surface');
    const units = useMemo(() => ({ tempUnit, windSpeedUnit }), [tempUnit, windSpeedUnit]);
    const rows = useMemo(() => fields.filter((f) => f.pane === shownPane).map((f) => ({
        def: f,
        units: modelDisplayUnits(f, units),
        swatch: swatchGradient(resolveModelColormap(f, colormaps, units, product).display),
    })), [fields, shownPane, colormaps, units, product]);

    return (
        <div className={styles.body}>
            <div className={styles.panes} role="tablist" aria-label="Model levels and groups" aria-orientation={layout === 'phone' ? 'horizontal' : 'vertical'}>
                {panes.map((p) => (
                    <button
                        key={p.id}
                        type="button"
                        role="tab"
                        className={styles.pane}
                        aria-selected={shownPane === p.id}
                        onClick={() => setPane(p.id)}
                    >
                        {p.label}
                        {active?.pane === p.id && <span className={styles.paneDot} aria-label="active field here" />}
                    </button>
                ))}
            </div>
            <div className={styles.fields} role="tabpanel" data-tour="models-fields">
                {rows.map(({ def, units: u, swatch }) => {
                    const selected = activeFieldId === def.id;
                    const taken = def.id === unavailableFieldId;
                    const blocked = blockedReason?.(def) ?? null;
                    return (
                        <button
                            key={def.id}
                            type="button"
                            className={styles.field}
                            aria-pressed={selected}
                            disabled={taken || blocked !== null}
                            title={taken ? `${def.label}: on the left map` : blocked !== null ? `${def.label}: ${blocked}` : def.label}
                            onClick={() => onSelect(selected && canTurnOff ? null : def.id)}
                        >
                            <span className={styles.fieldName}>{def.shortLabel}</span>
                            <span className={styles.fieldUnits}>{u}</span>
                            <span className={styles.swatch} style={{ background: swatch }} aria-hidden="true" />
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

/** The frame the field browser and footer sit in: it carries the window's tokens and column layout. */
export function ModelsFrame({ layout = 'window', children }: { layout?: 'window' | 'phone'; children: ReactNode }) {
    return <div className={styles.root} data-layout={layout}>{children}</div>;
}

export interface ModelsPanelProps {
    layerState: LayerStateManager;
    runs: ModelRunsState;
    /** Which run and hour the frame on screen shows. */
    frame: ModelFrameInfo | null;
    status: ModelLayerStatus;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    /** Phones show the panes as a chip row and the run picker inside the panel. */
    layout?: 'window' | 'phone';
    /** Only the panes and fields, without the footer (the split view's right map picks a field here). */
    fieldsOnly?: boolean;
    /** A field this panel may not pick, because the other side of the split shows it. */
    unavailableFieldId?: string | null;
    /** Shown instead of the controls when the dataset cannot be used in the map's current mode. */
    disabledReason?: string | null;
}

/**
 * The Models window body: panes on the left (surface, pressure levels, severe, winter, precip), the
 * pane's fields on the right, and a footer with the valid time, the on/off switch, opacity and barbs.
 */
export function ModelsPanel({ layerState, runs, frame, status, colormaps, tempUnit, windSpeedUnit, layout = 'window', fieldsOnly = false, unavailableFieldId = null, disabledReason = null }: ModelsPanelProps) {
    if (disabledReason) {
        return (
            <div className={styles.root} data-layout={layout}>
                <div className={styles.valid} role="status">{disabledReason}</div>
            </div>
        );
    }
    const dataset = getDataset(layerState.modelId);
    const active = getModelField(layerState.activeModelField);
    const on = active !== null;
    const barbsAllowed = active !== null && active.models.includes(layerState.modelId) && isVectorField(active, layerState.modelId);

    return (
        <div className={styles.root} data-layout={layout}>
            {layout === 'phone' && (
                <div className={`${styles.foot} ${styles.pickerRow}`}>
                    <ModelPicker
                        model={layerState.modelId}
                        product={layerState.modelProduct}
                        cycle={runs.selected ? runCycle(runs.selected.initMs) : undefined}
                        onChange={layerState.setModelId}
                        onProductChange={layerState.setModelProduct}
                    />
                    <ModelRunPicker runs={runs} run={layerState.modelRuns[layerState.modelId] ?? 'latest'} model={layerState.modelId} onChange={layerState.setModelRun} />
                </div>
            )}
            {!fieldsOnly && layerState.modelRequestError && (
                <div className={styles.requestError} role="alert">{layerState.modelRequestError}</div>
            )}
            <ModelFieldBrowser
                model={layerState.modelId}
                product={layerState.modelProduct}
                activeFieldId={layerState.activeModelField}
                onSelect={layerState.setActiveModelField}
                colormaps={colormaps}
                tempUnit={tempUnit}
                windSpeedUnit={windSpeedUnit}
                layout={layout}
                unavailableFieldId={unavailableFieldId}
            />
            {!fieldsOnly && <div className={styles.foot}>
                <ValidLine on={on} frame={frame} status={status} runs={runs} dataset={dataset} />
                <label className={styles.toggle}>
                    <input
                        type="checkbox"
                        checked={on}
                        onChange={() => layerState.setActiveModelField(on ? null : layerState.lastModelFields[layerState.modelId] ?? null)}
                    />
                    Show {dataset.label} on the map
                </label>
                {on && <OpacityControl opacity={{ value: layerState.modelOpacity, set: layerState.setModelOpacity }} label={dataset.shortLabel} />}
                {on && <ReliefControl layout="row" view={layerState.modelRelief} supported={supportsRelief(active)} onChange={layerState.setModelRelief} />}
                <label className={styles.toggle}>
                    <input type="checkbox" checked={layerState.showModelBarbs && barbsAllowed} disabled={!on || !barbsAllowed} onChange={layerState.toggleModelBarbs} />
                    Wind barbs{on && !barbsAllowed ? ' (wind fields only)' : ''}
                </label>
                <label className={styles.toggle}>
                    <input type="checkbox" checked={layerState.showModelIsobars && modelHasIsobars(layerState.modelId)} disabled={!modelHasIsobars(layerState.modelId)} onChange={layerState.toggleModelIsobars} />
                    Isobars, Highs and Lows
                </label>
            </div>}
        </div>
    );
}

function ValidLine({
    on, frame, status, runs, dataset,
}: { on: boolean; frame: ModelFrameInfo | null; status: ModelLayerStatus; runs: ModelRunsState; dataset: ModelDataset }) {
    if (!on) return <div className={styles.valid}>{dataset.label} is off. Pick a field to turn it on.</div>;
    if (runs.error && !runs.newest) return <div className={styles.status} role="status">Could not list {dataset.label} runs: {runs.error}</div>;
    if (!frame) {
        return <div className={styles.status} role="status">{runs.loading || !runs.newest ? `Finding the newest ${dataset.label} run…` : 'This time is not published yet.'}</div>;
    }
    const analysis = frame.minutes === dataset.minStep * 60;
    const note = frame.observed ? (analysis ? ' (analysis)' : ' (newest run with this time)') : '';
    return (
        <div className={styles.valid} data-forecast={!frame.observed}>
            Valid <b>{utcDayHour(frame.validMs)}</b> · Init <b>{cycleLabel(frame.initMs)}</b> · <b>{stepLabel(frame.minutes)}</b>{note}
            {status.phase === 'loading' && status.message && <span className={styles.status}> · {status.message}</span>}
            {status.phase === 'missing' && <span className={styles.status}> · not published yet</span>}
            {status.phase === 'error' && status.message && <span className={styles.status}> · {status.message}</span>}
        </div>
    );
}
