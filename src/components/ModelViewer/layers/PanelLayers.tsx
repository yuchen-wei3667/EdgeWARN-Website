'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { Plus, X } from 'lucide-react';
import { fieldsForModel, getModelField, type ModelFieldDef } from '@edgewarn/web-utils/models';
import type { Colormap } from '@/types';
import { MODEL_CONTOUR_STYLE } from '@/config/modelContourStyle';
import { getColormapGradientStyle } from '../../UI/DataDisplay/colormapLegendUtils';
import type { useModelViewer } from '../useModelViewer';
import { DRAW_LABELS, drawStylesFor, hasInterval, layerChoices, MAX_PANEL_LAYERS, overlayProductOf, type DrawStyle } from './panelLayers';
import styles from '../ModelViewer.module.css';

type Viewer = ReturnType<typeof useModelViewer>;

/** The spacing box: a number in the field's units, committed on blur or Enter so typing "2.5" never draws "2." first. */
function IntervalInput({ value, units, label, onCommit }: { value: number; units: string; label: string; onCommit: (next: number | null) => void }) {
    const [text, setText] = useState(String(value));
    useEffect(() => { setText(String(value)); }, [value]);
    const commit = () => {
        const next = Number(text);
        if (text.trim() === '' || !(next > 0)) { setText(String(value)); return; }
        if (next !== value) onCommit(next);
    };
    return (
        <label className={styles.layerInterval}>
            Every
            <input
                type="number" inputMode="decimal" min="0" step="any" value={text} aria-label={label}
                onChange={event => setText(event.target.value)} onBlur={commit}
                onKeyDown={event => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); }}
            />
            {units}
        </label>
    );
}

interface RowProps {
    def: ModelFieldDef | null;
    name: string;
    styles: DrawStyle[];
    draw: DrawStyle;
    interval: number;
    note?: string;
    /** The scale a fill or filled contours draw with, for the swatch. */
    colormap: Colormap | null;
    /** The contour colour, when drawn as lines. */
    lineColor: string;
    shown?: boolean;
    onShown?: (shown: boolean) => void;
    onDraw: (draw: DrawStyle) => void;
    onInterval: (value: number | null) => void;
    onRemove?: () => void;
}

function LayerRow({ def, name, styles: allowed, draw, interval, note, colormap, lineColor, shown, onShown, onDraw, onInterval, onRemove }: RowProps) {
    const units = def?.units ?? '';
    return (
        <li className={styles.layerRow} data-hidden={shown === false}>
            {onShown ? <input type="checkbox" checked={shown} aria-label={`Show ${name}`} onChange={event => onShown(event.target.checked)} /> : <span className={styles.layerSpacer} aria-hidden="true" />}
            <span className={styles.layerName}>
                <i
                    className={styles.layerGlyph} data-draw={draw} aria-hidden="true"
                    style={draw === 'lines' ? { '--layer-color': lineColor } as CSSProperties : getColormapGradientStyle(colormap)}
                />
                <span className={styles.layerText}>
                    <span className={styles.layerTitle}>{name}</span>
                    <span className={styles.layerNote}>{[note, draw === 'lines' ? `every ${Number(interval.toPrecision(6))}${units ? ` ${units}` : ''}` : units].filter(Boolean).join(' · ')}</span>
                </span>
            </span>
            <select className={styles.layerDraw} aria-label={`Draw ${name} as`} value={draw} disabled={allowed.length < 2} onChange={event => onDraw(event.target.value as DrawStyle)}>
                {allowed.map(style => <option key={style} value={style}>{DRAW_LABELS[style]}</option>)}
            </select>
            {onRemove ? <button type="button" className={styles.layerRemove} aria-label={`Remove ${name}`} onClick={onRemove}><X aria-hidden="true" /></button> : <span className={styles.layerSpacer} aria-hidden="true" />}
            {hasInterval(draw) && (
                <span className={styles.layerStep}>
                    <IntervalInput value={interval} units={units} label={`Contour spacing for ${name}, in ${units || 'field units'}`} onCommit={onInterval} />
                </span>
            )}
        </li>
    );
}

/** Over the Models field browser while it picks a layer: which panel the pick goes to, and a way out. */
export function AddLayerBanner({ viewer }: { viewer: Viewer }) {
    return (
        <div className={styles.layerPicking} role="status">
            <span>Pick a field to add to panel {viewer.active + 1}</span>
            <button type="button" className={styles.link} onClick={viewer.layerStack.cancelAdding}>Cancel</button>
        </div>
    );
}

/** The active panel's layers: its own field and up to three drawn over it, each a fill, filled contours, contour lines, or a wind's barbs or streamlines. */
export function PanelLayers({ viewer }: { viewer: Viewer }) {
    const { model, product, field, layerStack: stack, active } = viewer;
    const base = getModelField(field);
    const overlayProduct = overlayProductOf(product);
    const none = layerChoices(fieldsForModel(model, overlayProduct), field, stack.layers, model).length === 0;
    const full = stack.layers.length >= MAX_PANEL_LAYERS;
    const count = 1 + stack.layers.length;
    return (
        <section className={styles.layerStack} aria-label={`Panel ${active + 1} layers`}>
            <div className={styles.layerHead}>
                <h3>Panel {active + 1} layers <span>{count}</span></h3>
                {/* Picks from the Models field browser, which opens if it is closed. */}
                <button
                    type="button" className={styles.layerAdd} disabled={full || none} aria-pressed={stack.adding}
                    title={full ? `A panel draws its field and up to ${MAX_PANEL_LAYERS} layers.` : 'Pick a field in the Models panel'}
                    onClick={stack.adding ? stack.cancelAdding : stack.startAdding}
                >
                    <Plus aria-hidden="true" />
                    Add layer
                </button>
            </div>
            {/* Listed top first: the last layer draws over the others. */}
            <ul className={styles.layerList}>
                {[...stack.layers.map((l, i) => ({ l, i }))].reverse().map(({ l, i }) => {
                    const def = getModelField(l.field);
                    const slot = stack.overlays[i];
                    const missing = !slot?.layer && !l.hidden;
                    return (
                        <LayerRow
                            key={l.field}
                            def={def}
                            name={def?.label ?? l.field}
                            styles={drawStylesFor(def, model, overlayProduct)}
                            draw={slot?.layer ? slot.draw : l.draw}
                            interval={slot?.layer ? slot.interval : l.interval ?? def?.contourInterval ?? 1}
                            note={missing ? `Not in ${viewer.dataset.shortLabel}` : undefined}
                            colormap={slot?.legend ?? null}
                            lineColor={MODEL_CONTOUR_STYLE.fieldLines[i + 1]}
                            shown={!l.hidden}
                            onShown={shown => viewer.layerStack.updateLayer(i, { hidden: !shown })}
                            onDraw={draw => viewer.layerStack.updateLayer(i, { draw })}
                            onInterval={value => viewer.layerStack.updateLayer(i, { interval: value })}
                            onRemove={() => viewer.layerStack.removeLayer(i)}
                        />
                    );
                })}
                <LayerRow
                    def={base}
                    name={base?.label ?? field}
                    styles={viewer.activeCompare ? ['fill'] : drawStylesFor(base, model, product)}
                    draw={stack.draw}
                    interval={stack.interval}
                    note="Panel field"
                    colormap={viewer.layer.displayColormap}
                    lineColor={MODEL_CONTOUR_STYLE.fieldLines[0]}
                    onDraw={viewer.layerStack.setDraw}
                    onInterval={viewer.layerStack.setInterval}
                />
            </ul>
            {viewer.dataset.capabilities.isobars && (
                <label className={styles.toggle}>
                    <input type="checkbox" checked={viewer.showIsobars} onChange={viewer.toggleIsobars} />
                    Isobars, Highs and Lows
                </label>
            )}
        </section>
    );
}
