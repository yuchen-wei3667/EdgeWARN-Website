'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import type { AppSettings } from '@/hooks/useSettings';
import { displayFromStored } from './ensemble/threshold';
import { modelDisplayUnits } from '../Map/layers/models/modelColormap';
import { formatRunId } from '@/utils/models/viewerParams';
import { describeSpec, getModelField, memberLabel, PRODUCT_LABELS, type ExceedThreshold, getDataset } from '@edgewarn/web-utils/models';
import type { AlignedStep } from './compare/comparePanels';
import { modelFrameId } from '@/utils/models/protocol';
import { leadLabel } from '@/utils/models/viewerFrames';
import { useMapLibreMapInstance } from '../Map/maplibre/useMapLibreMapInstance';
import ColormapTooltip from '../UI/DataDisplay/ColormapTooltip';
import type { useModelViewer } from './useModelViewer';
import { DataCredit } from './ViewerWindows';
import { statusText, viewerLoadState } from './viewerStatus';
import { MODEL_WIND_SPACING } from '@/config/modelFieldToolStyle';
import styles from './ModelViewer.module.css';
import { useStormTrackLayer } from './tracks/useStormTrackLayer';
import { useStreamlines } from './fieldTools/useStreamlines';
import { streamlineFrame } from './fieldTools/streamlineView';
import { AreaStatsPanel } from './fieldTools/AreaStatsPanel';
import { PanelLayers } from './layers/PanelLayers';

const NO_LAYERS: [] = [];

/** "35 °C": a stored threshold in the units the person reads. */
function thresholdText(field: ReturnType<typeof getModelField>, units: ReturnType<typeof useModelViewer>['units'], threshold: ExceedThreshold): string {
    if (!field) return String(threshold.value);
    return `${displayFromStored(field, units, threshold.value)} ${modelDisplayUnits(field, units)}`;
}
interface Props {
    viewer: ReturnType<typeof useModelViewer>;
    id: number;
    settings: AppSettings;
    isPhone: boolean;
    /** Layout and compare controls, carried on the first panel's header row. */
    controls?: ReactNode;
}

export function ViewerPanel({ viewer, id, settings, isPhone, controls = null }: Props) {
    const { mapContainerRef, mapInstance } = useMapLibreMapInstance(settings.mapRenderQuality, { globe: true });
    useStormTrackLayer(mapInstance, viewer.stormTracks.tracks, viewer.validMs);
    const { bindMap } = viewer;
    useEffect(() => { bindMap(id, mapInstance); return () => bindMap(id, null); }, [bindMap, id, mapInstance]);
    const panel = viewer.panels[id];
    const [layersOpen, setLayersOpen] = useState(false);
    const layersId = useId();
    useEffect(() => {
        if (!layersOpen) return;
        const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setLayersOpen(false); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [layersOpen]);
    const spacingPx = MODEL_WIND_SPACING[settings.modelsWindSpacing].streamlinePx;
    // Streamlines of the panel's own wind (slot 0) and of each wind layer over it (slots 1 to 3) drawn as streamlines.
    useStreamlines({ map: mapInstance, slot: 0, enabled: panel.draw === 'streamlines', frame: streamlineFrame(panel.frame), spacingPx });
    const [o0, o1, o2] = panel.overlays;
    useStreamlines({ map: mapInstance, slot: 1, enabled: !!o0.layer && o0.draw === 'streamlines', frame: streamlineFrame(o0.frame), spacingPx });
    useStreamlines({ map: mapInstance, slot: 2, enabled: !!o1.layer && o1.draw === 'streamlines', frame: streamlineFrame(o1.frame), spacingPx });
    useStreamlines({ map: mapInstance, slot: 3, enabled: !!o2.layer && o2.draw === 'streamlines', frame: streamlineFrame(o2.frame), spacingPx });
    const field = getModelField(panel.selection.field);
    const heldDate = panel.step && panel.step.validMs !== viewer.validMs ? new Date(panel.step.validMs).toISOString() : null;
    const heldTime = heldDate ? `${heldDate.slice(5, 10).replace('-', '/')} | ${heldDate.slice(11, 16).replace(':00', '')}Z` : null;
    const framePending = !!panel.frame && panel.layer.shownFrame !== modelFrameId(panel.frame);
    const loadState = viewerLoadState(panel.status, !!panel.unavailable, framePending);
    const message = panel.unavailable ?? statusText(panel.status, panel.dataset)
        ?? (framePending ? 'Loading forecast' : null)
        ?? (heldTime ? `Showing ${heldTime}` : null);
    const status = message && loadState === 'loading' && framePending && panel.layer.shownFrame
        ? `${message} · Showing previous field until ready` : message;
    const stateWord = { loading: 'Loading', ready: 'Ready', unavailable: 'Unavailable' }[loadState];
    // What stays worth saying once a frame is on screen: a held time, or an incomplete ensemble.
    const note = loadState === 'ready' ? status : null;
    const label = `Panel ${id + 1}: ${panel.dataset.label}, ${field?.label ?? panel.selection.field}`;
    const { product: productId, member, threshold } = panel.selection;
    const product = productId === 'member' && member !== undefined ? memberLabel(member)
        : productId === 'exceed' && threshold ? `Chance ${threshold.op === '>' ? 'above' : 'below'} ${thresholdText(field, viewer.units, threshold)}`
        : PRODUCT_LABELS[productId];
    const isAi = panel.dataset.about.category === 'ai';
    // The layers drawn over the field, by count in the bar and by name in its title.
    const shownLayers = panel.overlays.filter(o => o.layer);
    const layersText = shownLayers.length ? ` + ${shownLayers.length} ${shownLayers.length === 1 ? 'layer' : 'layers'}` : '';
    const layersTitle = shownLayers.length ? ` · Layers: ${shownLayers.map(o => o.def?.label ?? o.layer?.field).join(', ')}` : '';
    const derived = panel.derived;
    const runId = panel.selected ? formatRunId(panel.selected.initMs) : null;
    const stepAlignment = derived && panel.step ? (panel.step as Partial<AlignedStep>).alignment : undefined;
    const valid = panel.step ? new Date(panel.step.validMs).toISOString() : null;
    const run = derived
        ? valid ? `${valid.slice(5, 10).replace('-', '/')} | ${valid.slice(11, 16)}Z${stepAlignment && stepAlignment !== 'native' ? ` · ${stepAlignment === 'held' ? 'Held step' : 'Interpolated'}` : ''}` : 'Finding runs…'
        : runId ? `${runId.slice(4, 6)}/${runId.slice(6, 8)} | ${runId.slice(8)}Z · ${panel.step ? leadLabel(panel.step.minutes) : 'No matching step'}` : 'Finding run…';
    const operands = derived ? derived.compare.operands.map(o => `${o.id.toUpperCase()} ${getDataset(o.model).shortLabel}`).join(' · ') : '';
    // The layers popover belongs to the active plain panel; it edits the active panel, so another panel's click closes it.
    const layersShown = layersOpen && !isPhone && !derived && viewer.active === id;
    const description = `${label}${layersTitle} · ${derived ? `${describeSpec(derived.compare).chip} of ${operands}` : product} · ${run} · ${stateWord}${status ? ` · ${status}` : ''}`;
    return <section className={styles.panel} data-active={viewer.active === id} data-phone={isPhone} aria-label={label} onPointerDownCapture={() => viewer.selectPanel(id)}>
        {!isPhone && <div className={styles.panelBar}>
        <button
            type="button" className={styles.panelHeader} aria-pressed={viewer.active === id} title={description}
            aria-label={derived ? `Select ${label}` : `${label}: show its layers`}
            aria-expanded={derived ? undefined : layersShown} aria-controls={derived ? undefined : layersId}
            onClick={() => { viewer.selectPanel(id); if (!derived) setLayersOpen(!layersShown); }}
        >
            <span className={styles.panelLine}>
                {derived
                    ? <span><b>{id + 1} · {describeSpec(derived.compare).chip}</b><span className={styles.tag} data-kind="derived">Derived</span> · {operands}</span>
                    : <span><b>{id + 1} · {panel.dataset.shortLabel}</b>{isAi && <span className={styles.tag} data-kind="ai">AI</span>} · {field?.label}{layersText} · {product}</span>}
                <span className={styles.panelDetail}> · {run} <span className={styles.stateDot} data-state={loadState} aria-hidden="true">●</span> {stateWord}{note && ` · ${note}`}</span>
            </span>
        </button>
        {controls && <div className={styles.panelControls} role="group" aria-label="Viewer layout">{controls}</div>}
        {layersShown && <div id={layersId} className={styles.layerPop}><PanelLayers viewer={viewer} /></div>}
        </div>}
        <div className={styles.panelCanvas} data-state={loadState}>
            <div ref={mapContainerRef} className={styles.panelMap} />
            <div className={styles.panelStatus} role="status">
                {loadState === 'loading' && <span className={styles.spinner} aria-hidden="true" />}
                {loadState !== 'ready' && status && <span className={styles.statusMessage}>{status}</span>}
            </div>
            {isPhone && note && <div className={styles.panelNotice} role="status">{note}</div>}
            {panel.layer.members && <progress className={`${styles.progress} ${styles.panelProgress}`} value={panel.layer.members.done} max={panel.layer.members.total} aria-label="Members read" />}
            {derived && <div className={styles.overlapNote}>Shown only where {derived.compare.operands.map(o => `${o.id.toUpperCase()} ${getDataset(o.model).shortLabel}`).join(', ')} all overlap.</div>}
            <div className={styles.mapCredit}><DataCredit dataset={panel.dataset} /></div>
            {viewer.active === id && <AreaStatsPanel area={viewer.areaStats} />}
        </div>
        {settings.showTooltip && !isPhone && <ColormapTooltip map={mapInstance} visibleLayers={NO_LAYERS} modelValueResolver={panel.layer.getValueAt} />}
    </section>;
}
