'use client';

import { useMemo } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap } from '@/types';
import { getDataset } from '@edgewarn/web-utils/models';
import { getModelField, heightContourFieldForModel, modelHasField, type EnsembleProduct, type ModelFieldDef, type ModelId } from '@edgewarn/web-utils/models';
import { MODEL_CONTOUR_STYLE } from '@/config/modelContourStyle';
import { viewerFrame, viewerSteps, type ViewerStep } from '@/utils/models/viewerFrames';
import { modelFrameId } from '@/utils/models/protocol';
import { resolveComparison } from '@/utils/models/compare/resolve';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import { useModelRuns } from '../Map/hooks/useModelRuns';
import { isobarFrameRef, useModelFieldLayer } from '../Map/maplibre/useModelFieldLayer';
import { useModelContours } from '../Map/maplibre/useModelContours';
import { resolveModelColormap } from '../Map/layers/models/modelColormap';
import { allowedDraw, autoInterval, MAX_PANEL_LAYERS, overlayProductOf, showsFill, type DrawStyle, type PanelLayer } from './layers/panelLayers';
import type { PanelLook } from './settings/panelLook';
import type { ModelFrameRef } from '../Map/layers/models/ModelTilePipeline';
import { viewerStatus } from './viewerStatus';
import { latestPublishedStepIndex, isComparisonPanel, type PanelEntry } from './viewerComparison';
import { alignedCatalog, type AlignedStep } from './compare/comparePanels';
import { useCompareRuns } from './compare/useCompareRuns';

export function usePanelCatalog(selection: PanelEntry, enabled: boolean, storm: string | null = null) {
    const dataset = getDataset(selection.model);
    const derived = isComparisonPanel(selection) ? selection : null;
    // A hurricane model's files are per storm, so its run listing waits for a storm and starts over when the storm changes.
    const needsStorm = dataset.about.category === 'hurricane';
    const runs = useModelRuns({ enabled: enabled && !derived && (!needsStorm || storm !== null), model: selection.model, run: selection.run, storm: needsStorm ? storm : null });
    const operandRuns = useCompareRuns(derived?.compare ?? null, enabled && !!derived);
    // A pinned run must never silently turn into a different cycle.
    const selected = enabled && !derived ? (selection.run === 'latest' ? runs.selected : runs.runs.find(run => run.initMs === selection.run && run.published > 0) ?? null) : null;
    const initMs = selected?.initMs ?? null;
    const published = selected?.published ?? 0;
    const aligned = useMemo(() => derived ? alignedCatalog(derived.compare, operandRuns.runs) : null,
        // The spec object changes only when the comparison is edited.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [derived?.compare, operandRuns.runs]);
    const steps: ViewerStep[] = useMemo(() => aligned ? aligned.steps : initMs === null ? [] : viewerSteps(dataset, { initMs, published }, selection.field), [aligned, dataset, initMs, published, selection.field]);
    /** Still looking up the run(s) the panel reads. */
    const finding = derived ? operandRuns.loading : !selected && !runs.error && runs.runs.length === 0;
    return { selection, dataset, runs, selected, steps, enabled, derived, operandRuns, aligned, finding };
}

type Catalog = ReturnType<typeof usePanelCatalog>;
interface Options {
    catalog: Catalog;
    map: MapLibreMap | null;
    validMs: number | null;
    preloadTimes: readonly number[];
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    playing: boolean;
    /** The storm a hurricane model reads; ignored by every other model. */
    storm: string | null;
    look: PanelLook;
    /** The 3D height view's scale for the panel's own field (its layers stay flat); null while the map is flat. */
    relief?: number | null;
    /** The map's camera never moves and each frame is drawn once (an export). */
    fixedView?: boolean;
}

/** The spacing a field is contoured or banded at: the one set for it, or a round step of its colour scale. */
function intervalFor(def: ModelFieldDef | null, set: number | undefined, colormaps: Colormap[], units: { tempUnit: 'C' | 'F'; windSpeedUnit: WindSpeedUnit }, product: EnsembleProduct): number {
    if (set !== undefined) return set;
    if (!def || !colormaps.length) return autoInterval(def, null);
    const [low, high] = resolveModelColormap(def, colormaps, units, product).stored.range;
    return autoInterval(def, high - low);
}

/** A field's contour labels: the value and the field's own units, which the lines are drawn in. */
const unitSuffix = (def: ModelFieldDef | null) => def?.units ? ` ${def.units}` : '';

/** Isobars and a field's automatic height contours belong to the panel's own field, never to a layer over it. */
interface OverlaySlot {
    slot: number;
    map: MapLibreMap | null;
    model: ModelId;
    layer: PanelLayer | null;
    /** The layer's frame at a valid time, or null when there is none. */
    frameAt: (fieldId: string, time: number) => ModelFrameRef | null;
    validMs: number | null;
    preloadTimes: readonly number[];
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    product: EnsembleProduct;
    playing: boolean;
    /** The model draws barbs at all. */
    barbs: boolean;
    look: PanelLook;
    fixedView: boolean;
}

/**
 * One layer over a panel's field, drawn as a fill, filled contours, contour lines, or a wind's barbs or streamlines.
 * Barbs sample the field's own grid, so it loads unseen under them. Every slot always runs, empty or not.
 */
function useOverlaySlot({ slot, map, model, layer, frameAt, validMs, preloadTimes, colormaps, tempUnit, windSpeedUnit, product, playing, barbs, look, fixedView }: OverlaySlot) {
    const def = layer ? getModelField(layer.field) : null;
    const draw: DrawStyle = layer ? allowedDraw(layer.draw, def, model, product) : 'fill';
    const interval = layer ? intervalFor(def, layer.interval, colormaps, { tempUnit, windSpeedUnit }, product) : 1;
    const frame = layer && validMs !== null ? frameAt(layer.field, validMs) : null;
    const preload = layer ? [...new Map(preloadTimes.map(t => frameAt(layer.field, t)).filter((f): f is ModelFrameRef => f !== null).map(f => [modelFrameId(f), f])).values()] : [];
    const filled = !!layer && (showsFill(draw) || draw === 'barbs');
    const fill = useModelFieldLayer({
        map: filled ? map : null, model, fieldId: filled ? layer.field : null, frame: filled ? frame : null, preloadFrames: filled ? preload : [],
        isobars: null, opacity: draw === 'barbs' ? 0 : look.opacity, colormaps, tempUnit, windSpeedUnit, showBarbs: barbs && draw === 'barbs', isPlaying: playing, backgroundPreload: true,
        strictFrames: true, retainPreviousFrame: true, fixedView, layerId: `model-layer-${slot + 1}`, bands: draw === 'bands' ? interval : null, autoHeightContours: false,
        barbSpacingPx: look.wind.barbPx,
    });
    const linesDrawn = useModelContours({
        kind: 'field', sourceId: `model-field-contours-${slot + 1}`, map, enabled: !!layer && draw === 'lines', frame: draw === 'lines' ? frame : null,
        preloadFrames: draw === 'lines' ? preload : [], strictFrames: false, interval, unit: unitSuffix(def), color: MODEL_CONTOUR_STYLE.fieldLines[slot + 1], look: look.contours, once: fixedView,
    });
    const drawableAt = (time: number) => {
        if (!filled) return true;
        const ref = frameAt(layer.field, time);
        return !ref || fill.drawable.has(modelFrameId(ref));
    };
    const readyAt = (time: number) => {
        if (!filled) return true;
        const ref = frameAt(layer.field, time);
        return !ref || fill.drawable.has(modelFrameId(ref)) || fill.failed.has(modelFrameId(ref));
    };
    return { layer, def, draw, interval, frame, fill, drawableAt, readyAt, contoursDrawn: linesDrawn && fill.contoursDrawn, legend: layer && showsFill(draw) ? fill.displayColormap : null };
}

export function useViewerPanel({ catalog, map, validMs, preloadTimes, colormaps, tempUnit, windSpeedUnit, playing, storm, look, relief = null, fixedView = false }: Options) {
    const { selection, selected, dataset, steps, runs, enabled, derived, aligned, operandRuns } = catalog;
    const { model, product, field, member, threshold, showIsobars, showBarbs } = selection;
    const index = latestPublishedStepIndex(steps, validMs);
    const step = steps[index] ?? null;
    // An exceedance product has no frame until it has a threshold, and the member product none until it has a member.
    const stormId = dataset.about.category === 'hurricane' ? storm : null;
    const incomplete = !derived && ((product === 'exceed' && !threshold) || (product === 'member' && member === undefined) || (dataset.about.category === 'hurricane' && !stormId));
    const withStorm = (ref: ModelFrameRef | null): ModelFrameRef | null => ref && stormId ? { ...ref, storm: stormId } : ref;
    /** A plain panel's frame of any field at a valid time; layers read the same run and step as the panel's own field. */
    const fieldFrameAt = (fieldId: string, time: number, ofProduct: EnsembleProduct = product): ModelFrameRef | null => {
        const match = steps[latestPublishedStepIndex(steps, time)];
        return selected && match && !incomplete ? withStorm(viewerFrame(model, ofProduct, fieldId, selected.initMs, match.minutes, { member, threshold })) : null;
    };
    const frameAtTime = (time: number): ModelFrameRef | null => {
        const match = steps[latestPublishedStepIndex(steps, time)];
        if (derived) {
            // A derived frame is addressed by its valid time; the worker reads each operand's own run and step.
            const at = match as AlignedStep | undefined;
            if (!at) return null;
            try {
                const job = resolveComparison(derived.compare, at.per, at.alignment);
                return { model: job.reference, product: 'mean', fieldId: field, initMs: at.validMs, minutes: 0, compare: job };
            } catch { return null; }
        }
        return fieldFrameAt(field, time);
    };
    const frame = validMs === null ? null : frameAtTime(validMs);
    // Several shared times may use the same slower-cadence forecast; load it only once.
    const preloadFrames = [...new Map(preloadTimes.map(frameAtTime)
        .filter((f): f is ModelFrameRef => f !== null)
        .map(f => [modelFrameId(f), f])).values()];
    // Pressure contours of a spread, a minimum or a chance would be meaningless; they follow a member, the mean or a deterministic model.
    const contourable = product === 'mean' || product === 'member' || !dataset.ensemble;
    const wantIsobars = enabled && showIsobars && dataset.capabilities.isobars && contourable;
    const isobars = wantIsobars ? {
        frame: frame ? withStorm(isobarFrameRef(model, product, frame.initMs, frame.minutes, member)) : null,
        preload: preloadFrames.map(f => withStorm(isobarFrameRef(model, product, f.initMs, f.minutes, member))).filter((f): f is ModelFrameRef => f !== null),
    } : null;
    const fieldDef = getModelField(field);
    // The panel's own field: a fill, filled contours, or contour lines, barbs or streamlines over the basemap
    // (the fill then stays loaded but unseen, for the readout and the barbs).
    const units = { tempUnit, windSpeedUnit };
    const draw: DrawStyle = derived ? 'fill' : allowedDraw(selection.draw, fieldDef, model, product);
    const interval = intervalFor(fieldDef, selection.interval, colormaps, units, product);
    // Layers over the field. An exceedance chance belongs to the panel's own threshold, so its layers read the ensemble mean.
    const overlayProduct = overlayProductOf(product);
    const stack = !derived && enabled && !incomplete ? (selection.layers ?? []).slice(0, MAX_PANEL_LAYERS) : [];
    // The automatic height contours step aside when the same heights are already drawn as lines, by the panel or a layer.
    const autoHeight = heightContourFieldForModel(field, model, product)?.id;
    const heightDrawn = !!autoHeight && ((draw === 'lines' && autoHeight === field)
        || stack.some(l => !l.hidden && l.field === autoHeight && allowedDraw(l.draw, getModelField(l.field), model, overlayProduct) === 'lines'));
    const layer = useModelFieldLayer({
        map: enabled ? map : null, model, fieldId: enabled ? field : null, frame, preloadFrames, autoHeightContours: look.heightContours && !heightDrawn,
        isobars, opacity: showsFill(draw) ? look.opacity : 0, colormaps, tempUnit, windSpeedUnit,
        // A link from before the barbs style may still ask for barbs over the fill.
        showBarbs: (draw === 'barbs' || showBarbs) && dataset.capabilities.barbs, isPlaying: playing, backgroundPreload: true, strictFrames: true, retainPreviousFrame: true, fixedView,
        bands: draw === 'bands' ? interval : null, contourLook: look.contours, barbSpacingPx: look.wind.barbPx, relief,
    });
    const linesDrawn = useModelContours({
        kind: 'field', sourceId: 'model-field-contours-0', map: enabled ? map : null, enabled: enabled && draw === 'lines', frame: draw === 'lines' ? frame : null,
        preloadFrames: draw === 'lines' ? preloadFrames : [], strictFrames: false, interval, unit: unitSuffix(fieldDef), color: MODEL_CONTOUR_STYLE.fieldLines[0], look: look.contours, once: fixedView,
    });
    const slotLayer = (i: number): PanelLayer | null => {
        const l = stack[i];
        return l && !l.hidden && modelHasField(l.field, model, overlayProduct) ? l : null;
    };
    const overlayAt = (fieldId: string, time: number) => fieldFrameAt(fieldId, time, overlayProduct);
    const slotOptions = { map: enabled ? map : null, model, frameAt: overlayAt, validMs, preloadTimes, colormaps, tempUnit, windSpeedUnit, product: overlayProduct, playing, barbs: dataset.capabilities.barbs, look, fixedView };
    const o0 = useOverlaySlot({ ...slotOptions, slot: 0, layer: slotLayer(0) });
    const o1 = useOverlaySlot({ ...slotOptions, slot: 1, layer: slotLayer(1) });
    const o2 = useOverlaySlot({ ...slotOptions, slot: 2, layer: slotLayer(2) });
    const overlays = [o0, o1, o2];
    const status = viewerStatus({ runsError: derived ? operandRuns.error : runs.error, hasRun: (derived ? true : selected !== null) && steps.length > 0,
        stepPublished: step?.published ?? false, nearestPublished: null, layer: layer.status, loadingMessage: layer.loadingMessage, members: layer.members, membersUsed: layer.membersUsed });
    const unavailable = derived
        ? aligned?.reason ?? (validMs !== null && steps.length > 0 && !step ? 'No comparison can be drawn at or before this valid time' : null)
        : !selected && selection.run !== 'latest' && !runs.loading && runs.runs.length > 0
            ? 'Selected run is unavailable'
            : selected !== null && validMs !== null && !step ? 'No published forecast at or before this valid time' : null;
    const readyAt = (time: number) => {
        const ref = frameAtTime(time);
        return (!ref || layer.drawable.has(modelFrameId(ref)) || layer.failed.has(modelFrameId(ref))) && overlays.every(o => o.readyAt(time));
    };
    const drawableAt = (time: number) => {
        const ref = frameAtTime(time);
        return (!ref || layer.drawable.has(modelFrameId(ref))) && overlays.every(o => o.drawableAt(time));
    };
    /** The colour scales on screen, the panel's own first: a field drawn only as lines has none. */
    const legends = [...(showsFill(draw) ? [layer.displayColormap] : []), ...overlays.map(o => o.legend)].filter((c): c is Colormap => c !== null);
    /** Every contour line of the frame is on screen: they load apart from the fields, so an export waits for them too. */
    const contoursDrawn = layer.contoursDrawn && linesDrawn && overlays.every(o => o.contoursDrawn);
    return { ...catalog, map, index, step, frame, layer, status, unavailable, readyAt, drawableAt, contoursDrawn, draw, interval, overlays, legends };
}
