'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Colormap } from '@/types';
import { loadBundledColormaps } from '@/utils/colormaps/bundle';
import { resolveModelColormap } from '../Map/layers/models/modelColormap';
import { canReduce } from '@/utils/models/ensembleOptions';
import { storedFromDisplay, thresholdPresets } from './ensemble/threshold';
import { parseViewerParams, type ViewerState } from '@/utils/models/viewerParams';
import { nearestStepIndex, stepFrom } from '@/utils/models/viewerFrames';
import { VIEWER_SHORTCUTS } from '../Map/keyboard/shortcutRegistry';
import { useShortcuts } from '../Map/keyboard/useShortcuts';
import { CONUS_CENTER, MIN_ZOOM } from '../Map/maplibre/engine';
import { useFloatingWindows } from '../Map/ui/floating';
import { clampRect, defaultRect, type FloatMetrics, type Rect, type FloatingWindowId } from '../Map/ui/floating/floatingGeometry';
import { stepCells, stepChip } from './forecastStepBar';
import { runIsPublishing } from './viewerRuns';
import { hostUnreachable } from './viewerStatus';
import type { ViewerRailState, ViewerWindowId } from './viewerRail';
import type { AnalysisPoint } from './pointAnalysis';
import { usePointAnalysis } from './usePointAnalysis';
import { usePointHold } from './usePointHold';
import { EXPORT_PARAM } from '@/utils/models/export/settingsParams';
import { viewerSounding } from './viewerSounding';
import { useViewerLocations } from './locations/useViewerLocations';
import { useLocationValues } from './locations/useLocationValues';
import { useLocationMarkers } from './locations/useLocationMarkers';
import {
    combinedSteps, comparisonParams, isComparisonPanel, isobarsDefault, makeComparisonPanel, memberPreset, memberPresetOverBudget, parseComparison, plainPanel, selectionOf, resizePanels, timeIndex,
    type ComparisonPanel, type PanelCount, type PanelEntry, type PanelSelection,
} from './viewerComparison';
import { alignmentMarks, comparePlayback, comparePreset, compareOverBudget, linkedPanels, type PresetKind } from './compare/comparePanels';
import { COMPARE_PRELOAD_FRAMES } from '@/config/models';
import { describeSpec, hafsTrackModel, fieldsForModel, getModelField, resolveModelFieldId, getDataset, VIEWER_MODEL_IDS, type EnsembleProduct, type ModelId, familyFieldModel, familyProduct, firstMember, isComputedProduct, memberIds, stepMemberId, type ExceedThreshold } from '@edgewarn/web-utils/models';
import type { ComparisonSpec } from '@/utils/models/compare/types';
import { readCamera, syncViewerCameras, type ViewerCamera } from './viewerCameras';
import { parseRunSet, writeRunSet, type RunSetMode } from './runSets/runSets';
import { usePanelCatalog, useViewerPanel } from './useViewerPanel';
import { clampInterval, defaultLayerDraw, MAX_PANEL_LAYERS, overlayProductOf, type DrawStyle, type PanelLayer } from './layers/panelLayers';
import { useStormTracks } from './tracks/useStormTracks';
import { useAreaStats } from './fieldTools/useAreaStats';
import type { HafsModel } from '@edgewarn/web-utils/models';
import type { AppSettings } from '@/hooks/useSettings';
import { panelLook } from './settings/panelLook';
import { bootQuery, readLastView, rememberView } from './settings/startupView';
import { formatReliefParam, nextReliefView, parseReliefParam, reliefScaleOf, RELIEF_OFF, type ReliefView } from '../Map/layers/models/modelRelief';
import { useReliefCamera } from '../Map/maplibre/useReliefCamera';

/** The 3D height view's link key: its height scale while it is on, absent while the map is flat. */
const RELIEF_PARAM = 'relief';
const VIEW_SETTLE_MS = 400;
/** Runs longer than this many hours (30 days) are seasonal and step in their own cadence. */
const SEASONAL_RUN_HOURS = 720;
const PRELOAD_COMPUTED = 1;
const OVER_BUDGET = 'This comparison would read too many ensemble members at once. Use a published ensemble statistic or fewer operands.';
/** Decimals kept when a threshold is converted back to stored units, so 20 °C is not stored as 19.99999. */
const MAX_THRESHOLD_DECIMALS = 4;
/** Models opens at the left, the rest at the right, as on the map. */
function viewerPlacement(id: FloatingWindowId, m: FloatMetrics): Rect {
    const { w, h } = m.sizes[id];
    const fit = Math.min(h, m.boundsH - 2 * m.inset);
    if (id === 'models') return clampRect({ x: m.inset, y: m.inset, w, h: fit }, m);
    return defaultRect(id, m);
}

interface Options {
    settings: AppSettings;
    isPhone: boolean;
}

/** One controller for windows, URL, camera and clock; catalogs and renderers are panel-local. */
export function useModelViewer({ settings, isPhone }: Options) {
    const { tempUnit, windSpeedUnit, modelsStepMs, modelsRepeat, modelsPreload, modelsIsobars } = settings;
    const boot = useMemo(() => {
        const query = new URLSearchParams(typeof window === 'undefined' ? '' : bootQuery(window.location.search, settings, readLastView()));
        const parsed = parseViewerParams(query);
        const dataset = getDataset(VIEWER_MODEL_IDS[0]);
        const initial: ViewerState = parsed.ok ? parsed.state : {
            model: dataset.id, product: dataset.ensembles[0], run: 'latest', field: dataset.defaultField, leadMinutes: null, view: null,
        };
        const storm = query.get('storm');
        const reliefScale = parseReliefParam(query.get(RELIEF_PARAM));
        const relief: ReliefView = reliefScale === null ? RELIEF_OFF : { on: true, scale: reliefScale };
        return { parsed, initial, relief, comparison: parseComparison(query, initial, modelsIsobars), storm: storm && /^\d{2}[a-z]$/.test(storm) ? storm : null, exportText: query.get(EXPORT_PARAM), runSet: parseRunSet(query) };
        // The page boots once; a setting changed later does not reopen it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const [layout, setLayoutState] = useState<PanelCount>(boot.comparison.layout);
    const [selections, setSelections] = useState<PanelEntry[]>(boot.comparison.panels);
    const [active, setActive] = useState(boot.comparison.active);
    /** Bumps on every Compare launch, so the sidebar editor restarts on the chosen preset even when the active panel stays put. */
    const [compareStarts, setCompareStarts] = useState(0);
    const [valid, setValid] = useState<number | null>(boot.comparison.validMs);
    const [maps, setMaps] = useState<readonly (MapLibreMap | null)[]>([null, null, null, null]);
    const [playing, setPlaying] = useState(false);
    const [colormaps, setColormaps] = useState<Colormap[]>([]);
    const [sheet, setSheet] = useState<ViewerWindowId | null>(null);
    /** The export studio is an overlay, not a floating window or a sheet tab. */
    const [exportOpen, setExportOpen] = useState(boot.exportText !== null);
    /** The studio's settings as they sit in the link; the studio reports every change, the link carries them while it is open. */
    const [exportText, setExportText] = useState<string | null>(boot.exportText);
    // New defaults in Settings are for the next export, so what the last one left behind goes.
    const exportDefaults = `${settings.modelsExportFormat}|${settings.modelsExportSize}|${settings.modelsExportFps}`;
    const [seenExportDefaults, setSeenExportDefaults] = useState(exportDefaults);
    if (seenExportDefaults !== exportDefaults) { setSeenExportDefaults(exportDefaults); if (!exportOpen) setExportText(null); }
    const [point, setPoint] = useState<AnalysisPoint | null>(null);
    /** Locations and Settings dock at the left, in the place the Models panel takes; opening one closes the others. */
    const [dock, setDock] = useState<'locations' | 'settings' | null>(null);
    /** The panel a layer is being picked for in the field browser, or null. */
    const [addingFor, setAddingFor] = useState<number | null>(null);
    /** The 3D height view, shared by every panel (they share one camera). */
    const [relief, setReliefView] = useState<ReliefView>(boot.relief);
    const setRelief = useCallback((patch: Partial<ReliefView>) => setReliefView(view => nextReliefView(view, patch)), []);
    const reliefScale = reliefScaleOf(relief);
    const savedLocations = useViewerLocations();
    const cameraRef = useRef<ViewerCamera | null>(null);
    const viewRef = useRef(boot.initial.view);
    /** dprog/dt or postage stamps in place of the panels; a desktop feature, like comparisons. */
    const [runSetState, setRunSetState] = useState<RunSetMode | null>(boot.runSet);
    const runSet = isPhone ? null : runSetState;
    // A run set reads the active panel alone, so the timeline is that panel's and the others stop loading.
    const visibleIds = useMemo(() => isPhone || runSet ? [active] : Array.from({ length: layout }, (_, i) => i), [isPhone, runSet, active, layout]);
    const enabled = (id: number) => visibleIds.includes(id);
    // Comparisons are a desktop feature: a phone shows a derived panel's first operand.
    const selection = (id: number): PanelEntry => {
        const found = selections[id] ?? selections[0];
        return isPhone ? plainPanel(found) : found;
    };
    // The hurricane models on screen decide which tracks are drawn: HAFS-A is hfsa, HAFS-B is hfsb.
    const trackModelsKey = [...new Set(visibleIds.flatMap(i => {
        const s = selection(i);
        const track = isComparisonPanel(s) ? null : hafsTrackModel(s.model);
        return track ? [track] : [];
    }))].join(',');
    const trackModels = useMemo(() => trackModelsKey ? trackModelsKey.split(',') as HafsModel[] : [], [trackModelsKey]);
    const stormTracks = useStormTracks(boot.storm, trackModels);
    const storm = stormTracks.selected;
    const c0 = usePanelCatalog(selection(0), enabled(0), storm);
    const c1 = usePanelCatalog(selection(1), enabled(1), storm);
    const c2 = usePanelCatalog(selection(2), enabled(2), storm);
    const c3 = usePanelCatalog(selection(3), enabled(3), storm);
    const catalogs = [c0, c1, c2, c3];
    // Screens 2 and 3 show the first two operands of a comparison in screen 1, so a change of model, field or run there
    // changes them too. Screen 4 is the person's own.
    const lead = selections[0];
    const leadRuns = c0.operandRuns.runs;
    const linkKey = isComparisonPanel(lead) ? JSON.stringify([lead.compare.operands, lead.compare.operands.map(o => leadRuns[o.id]?.initMs)]) : '';
    useEffect(() => {
        if (!isComparisonPanel(lead)) return;
        const linked = linkedPanels(lead.compare, leadRuns);
        setSelections(current => {
            let changed = false;
            const next = current.map((item, i) => {
                const wanted = linked[i - 1];
                if (!wanted) return item;
                // The linked panel keeps the person's own layers and drawing over whatever operand it now shows.
                const own = isComparisonPanel(item) ? {} : { draw: item.draw, interval: item.interval, layers: item.layers };
                const merged: PanelSelection = { ...wanted, ...own, showIsobars: item.showIsobars, showBarbs: item.showBarbs };
                if (JSON.stringify(merged) === JSON.stringify(item)) return item;
                changed = true;
                return merged;
            });
            return changed ? next : current;
        });
        // The key stands for the operands and the runs they resolved to; nothing else of the comparison changes what is linked.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [linkKey]);
    const steps = useMemo(() => visibleIds.length === 1 ? catalogs[visibleIds[0]].steps : combinedSteps(visibleIds.map(i => catalogs[i].steps)),
        // Catalog steps are memoized independently of the renderers.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [visibleIds, c0.steps, c1.steps, c2.steps, c3.steps]);
    const initialLeadTime = boot.initial.leadMinutes !== null && catalogs[active].steps.length
        ? catalogs[active].steps[nearestStepIndex(catalogs[active].steps, boot.initial.leadMinutes)]?.validMs ?? null : null;
    const requestedTime = valid ?? initialLeadTime;
    const exactIndex = steps.findIndex(s => s.validMs === requestedTime);
    const findingRuns = visibleIds.some(i => catalogs[i].finding);
    const index = exactIndex >= 0 ? exactIndex : requestedTime !== null && findingRuns ? -1 : timeIndex(steps, requestedTime, true);
    const validMs = steps[index]?.validMs ?? requestedTime;
    useEffect(() => { if (validMs !== null) setValid(validMs); }, [validMs]);
    useEffect(() => { void loadBundledColormaps().then(setColormaps, () => setColormaps([])); }, []);
    // A computed ensemble frame reads dozens of members, so such a panel loads one frame ahead instead of six.
    const readsMembers = visibleIds.some(i => {
        const s = selection(i);
        return isComparisonPanel(s) ? s.compare.operands.some(o => isComputedProduct(getDataset(o.model), o.product)) : isComputedProduct(getDataset(s.model), s.product);
    });
    // Every frame of a derived panel reads several fields, so such a layout loads fewer frames ahead and none behind.
    const hasDerived = visibleIds.some(i => isComparisonPanel(selection(i)));
    const preloadTimes = useMemo(() => {
        const published = steps.filter(s => s.published);
        const after = published.filter(s => validMs === null || s.validMs > validMs);
        const before = published.filter(s => validMs !== null && s.validMs < validMs);
        const limit = readsMembers ? PRELOAD_COMPUTED : hasDerived ? COMPARE_PRELOAD_FRAMES : modelsPreload;
        const behind = readsMembers || hasDerived;
        return [...after, ...published].slice(0, limit).map(s => s.validMs).concat(behind ? [] : before.slice(-1).map(s => s.validMs));
    }, [steps, validMs, readsMembers, hasDerived, modelsPreload]);
    const options = { validMs, preloadTimes, colormaps, tempUnit, windSpeedUnit, playing, storm, look: panelLook(settings), relief: reliefScale };
    const p0 = useViewerPanel({ ...options, catalog: c0, map: maps[0] });
    const p1 = useViewerPanel({ ...options, catalog: c1, map: maps[1] });
    const p2 = useViewerPanel({ ...options, catalog: c2, map: maps[2] });
    const p3 = useViewerPanel({ ...options, catalog: c3, map: maps[3] });
    const panels = [p0, p1, p2, p3];
    const panel = panels[active];
    const { dataset, runs, selected, layer, status } = panel;
    const { model, product, field, run: runPin, showIsobars, showBarbs, member, threshold } = selection(active);
    const activeEntry = selection(active);
    const activeCompare: ComparisonPanel | null = isComparisonPanel(activeEntry) ? activeEntry : null;
    const map = maps[active];
    const firstPublished = steps.findIndex(s => s.published);
    const lastPublished = steps.reduce((last, s, i) => s.published ? i : last, -1);
    const isDrawable = (k: number) => !!steps[k] && visibleIds.every(i => panels[i].drawableAt(steps[k].validMs));
    const seek = (k: number) => { if (steps[k]?.published) setValid(steps[k].validMs); };
    const stepBy = (direction: 1 | -1) => { const next = stepFrom(steps, index, direction); if (next !== null) seek(next); };
    // Play is gated while a derived panel is visible; a heads-up is shown once per layout before a cheap comparison animates.
    const [acknowledged, setAcknowledged] = useState<ReadonlySet<PanelCount>>(() => new Set());
    const [headsUp, setHeadsUp] = useState(false);
    const [playNote, setPlayNote] = useState<string | null>(null);
    const playGate = comparePlayback(visibleIds.map(selection), acknowledged.has(layout));
    const togglePlay = () => {
        if (playing) { setPlaying(false); return; }
        if (lastPublished <= firstPublished || runSet) return;
        if (playGate === 'allowed') {
            // Without repeat, Play at the end of the run starts it over.
            if (!modelsRepeat && index >= lastPublished) seek(firstPublished);
            setPlayNote(null);
            setPlaying(true);
        }
        else if (playGate === 'warn') setHeadsUp(true);
        else setPlayNote(playGate.disabled);
    };
    const acknowledgeHeadsUp = () => {
        setAcknowledged(current => new Set(current).add(layout));
        setHeadsUp(false);
        setPlaying(true);
    };
    useEffect(() => {
        // A layout change can make a running animation not allowed; the clock stops rather than finishing the loop.
        if (playing && playGate !== 'allowed') setPlaying(false);
    }, [playing, playGate]);
    useEffect(() => { if (playGate === 'allowed') { setHeadsUp(false); setPlayNote(null); } }, [playGate]);
    // The member product always has a member.
    const normalize = (item: PanelEntry): PanelEntry => {
        const ens = getDataset(item.model).ensemble;
        return item.product === 'member' && ens && item.member === undefined ? { ...item, member: firstMember(ens) } : item;
    };
    const update = (patch: Partial<PanelSelection>) => {
        setPlaying(false);
        // A derived panel is edited through the comparison controls, never by the single-model pickers.
        // Moving between a field that opens with isobars and one that does not carries the new field's default.
        setSelections(current => current.map((item, i) => {
            if (i !== active || isComparisonPanel(item)) return item;
            const crossed = patch.field !== undefined && patch.showIsobars === undefined && isobarsDefault(patch.field) !== isobarsDefault(item.field);
            // A contour spacing belongs to the field it was set for; a new field starts on its own.
            const respaced = patch.field !== undefined && patch.field !== item.field && !('interval' in patch);
            return normalize({ ...item, ...patch, ...(crossed ? { showIsobars: modelsIsobars && isobarsDefault(patch.field!) } : {}), ...(respaced ? { interval: undefined } : {}) });
        }));
    };
    // The isobars setting is what surface fields open with; changing it also changes the ones already open.
    const appliedIsobars = useRef(modelsIsobars);
    useEffect(() => {
        if (appliedIsobars.current === modelsIsobars) return;
        appliedIsobars.current = modelsIsobars;
        setSelections(current => current.map(item => isComparisonPanel(item) || !isobarsDefault(item.field) ? item : { ...item, showIsobars: modelsIsobars }));
    }, [modelsIsobars]);
    const replaceActive = (next: PanelEntry) => {
        setPlaying(false);
        setSelections(current => current.map((item, i) => i === active ? next : item));
    };
    /** Opens a comparison from the active panel. The first panel keeps what it showed; the derived one is selected. */
    const startComparison = (kind: PresetKind): string | null => {
        const base = plainPanel(selections[active]);
        const preset = comparePreset(base, kind);
        if ('error' in preset) return preset.error;
        if (preset.panels.some(p => isComparisonPanel(p) && compareOverBudget(p.compare))) return OVER_BUDGET;
        setPlaying(false);
        setSelections(current => {
            const next = [...current];
            preset.panels.forEach((item, i) => { next[i] = item; });
            for (let i = 0; i < 4; i++) next[i] ??= next[0];
            return next;
        });
        setActive(preset.active);
        setLayoutState(preset.layout);
        setCompareStarts(count => count + 1);
        return null;
    };
    /** Replaces the active derived panel's comparison. Returns the reason when it cannot be drawn, and changes nothing then. */
    const setComparison = (spec: ComparisonSpec, half?: number): string | null => {
        if (compareOverBudget(spec)) return OVER_BUDGET;
        try { replaceActive(makeComparisonPanel(spec, half)); return null; }
        catch (error) { return (error as Error).message; }
    };
    /** Back to one model: operand `keep` (A unless told otherwise) of the comparison. */
    const exitComparison = (keep = 0) => { if (activeCompare) replaceActive(selectionOf(activeCompare.compare.operands[keep] ?? activeCompare.compare.operands[0])); };
    const units = useMemo(() => ({ tempUnit, windSpeedUnit }), [tempUnit, windSpeedUnit]);
    const areaStats = useAreaStats({ map, frame: panel.frame, units, product: activeCompare ? 'mean' : product });
    /** A middling threshold for the field, in stored units, to open the exceedance product on. */
    const presetThreshold = (fieldId: string): ExceedThreshold | undefined => {
        const def = getModelField(fieldId);
        if (!def || !colormaps.length) return undefined;
        const presets = thresholdPresets(def, units, resolveModelColormap(def, colormaps, units).display);
        const shown = presets[1] ?? presets[0];
        return shown === undefined ? undefined : { op: '>', value: Number(storedFromDisplay(def, units, shown).toFixed(MAX_THRESHOLD_DECIMALS)) };
    };
    useEffect(() => {
        if (!colormaps.length) return;
        setSelections(current => {
            let changed = false;
            const next = current.map(item => {
                if (item.product !== 'exceed' || item.threshold) return item;
                const threshold = presetThreshold(item.field);
                if (!threshold) return item;
                changed = true;
                return { ...item, threshold };
            });
            return changed ? next : current;
        });
    // The preset reads the colormaps and units; nothing else it closes over matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selections, colormaps, units]);
    const setModel = (next: ModelId) => {
        const d = getDataset(next);
        update({ model: next, product: d.ensembles[0], field: d.defaultField, run: 'latest', member: undefined, threshold: undefined });
    };
    const setProduct = (next: EnsembleProduct) => {
        const nextField = resolveModelFieldId(field, model, next) ?? fieldsForModel(model, next)[0]?.id ?? dataset.defaultField;
        update({ product: next, field: nextField, ...(next === 'exceed' && !threshold ? { threshold: presetThreshold(nextField) } : {}) });
    };
    const setField = (next: string) => {
        const target = familyFieldModel(model, next);
        if (target !== model) {
            const nextProduct = familyProduct(target, product);
            update({ model: target, product: nextProduct, field: next, threshold: nextProduct === 'exceed' ? presetThreshold(next) : undefined });
            return;
        }
        const resolved = resolveModelFieldId(next, model, product) ?? dataset.defaultField;
        // A wind or a category cannot be reduced over members, so such a field falls back to the model's first product.
        const falls = isComputedProduct(dataset, product) && !canReduce(resolved, model);
        update({
            field: resolved,
            ...(falls ? { product: dataset.ensembles[0] } : {}),
            ...(product === 'exceed' && !falls ? { threshold: presetThreshold(resolved) } : {}),
        });
    };
    const setMember = (next: number) => { if (dataset.ensemble && memberIds(dataset.ensemble).includes(next)) update({ product: 'member', member: next }); };
    const stepMember = (by: 1 | -1) => {
        if (product !== 'member' || !dataset.ensemble) return;
        update({ member: stepMemberId(dataset.ensemble, member ?? firstMember(dataset.ensemble), by) });
    };
    const setThreshold = (next: ExceedThreshold) => update({ product: 'exceed', threshold: next });
    /** Control, mean, spread and one member side by side. */
    const compareMembers = (count: 2 | 4) => {
        const set = memberPreset(selections[active], count);
        if (!set || memberPresetOverBudget(selections[active], count)) return;
        setPlaying(false);
        setSelections(current => {
            const next = [...current];
            set.forEach((item, i) => { next[i] = item; });
            for (let i = 0; i < 4; i++) next[i] ??= next[0];
            return next;
        });
        setActive(0);
        setLayoutState(count);
    };
    const pickRun = (run: 'latest' | number) => update({ run });
    // ---- the panel's layer stack ----
    const stack = isComparisonPanel(activeEntry) ? [] : activeEntry.layers ?? [];
    const setStack = (next: PanelLayer[]) => update({ layers: next.length ? next : undefined });
    /** How the panel's own field is drawn, and its contour spacing (undefined goes back to the automatic one). */
    const setDraw = (draw: DrawStyle) => update({ draw: draw === 'fill' ? undefined : draw });
    const setInterval = (value: number | null) => update({ interval: value === null ? undefined : clampInterval(value) });
    /** "Add layer" turns the Models field browser into a picker for a layer of this panel, until a pick or Cancel. */
    const addingLayer = addingFor === active && !isComparisonPanel(activeEntry) && stack.length < MAX_PANEL_LAYERS;
    const startAddLayer = () => {
        setAddingFor(active);
        if (!isWindowOpen('models')) toggleWindow('models');
    };
    const addLayer = (fieldId: string) => {
        setAddingFor(null);
        if (stack.length >= MAX_PANEL_LAYERS || stack.some(l => l.field === fieldId)) return;
        setStack([...stack, { field: fieldId, draw: defaultLayerDraw(getModelField(fieldId), model, overlayProductOf(product)) }]);
    };
    /** Change one layer; an interval of null goes back to the automatic spacing. */
    const updateLayer = (i: number, patch: { draw?: DrawStyle; interval?: number | null; hidden?: boolean }) => setStack(stack.map((l, k) => {
        if (k !== i) return l;
        const step = patch.interval === undefined ? l.interval : patch.interval === null ? undefined : clampInterval(patch.interval);
        const hidden = patch.hidden ?? l.hidden;
        return { field: l.field, draw: patch.draw ?? l.draw, ...(step !== undefined ? { interval: step } : {}), ...(hidden ? { hidden: true } : {}) };
    }));
    const removeLayer = (i: number) => setStack(stack.filter((_, k) => k !== i));
    const setRunSet = (next: RunSetMode | null) => { setPlaying(false); setRunSetState(next); };
    const setLayout = (next: PanelCount) => {
        setPlaying(false);
        const resized = resizePanels(selections, next, active);
        setSelections(resized.panels);
        setActive(resized.active);
        setLayoutState(next);
    };
    const selectPanel = (id: number) => { if (visibleIds.includes(id)) setActive(id); };
    const bindMap = useCallback((id: number, instance: MapLibreMap | null) => {
        setMaps(current => current[id] === instance ? current : current.map((item, i) => i === id ? instance : item));
    }, []);

    const canAdvance = (k: number) => !!steps[k] && visibleIds.every(i => panels[i].readyAt(steps[k].validMs));
    const live = useRef({ steps, index, isDrawable: canAdvance, firstPublished });
    useEffect(() => { live.current = { steps, index, isDrawable: canAdvance, firstPublished }; });
    useEffect(() => {
        if (!playing) return;
        let raf = 0;
        let since = performance.now();
        const tick = (now: number) => {
            raf = requestAnimationFrame(tick);
            if (now - since < modelsStepMs) return;
            const current = live.current;
            const next = stepFrom(current.steps, current.index, 1) ?? (modelsRepeat ? current.firstPublished : -1);
            if (next < 0 || next === current.index) { setPlaying(false); return; }
            if (!current.isDrawable(next)) return;
            since = now;
            setValid(current.steps[next].validMs);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [playing, modelsStepMs, modelsRepeat]);
    useEffect(() => { setPlaying(false); }, [isPhone]);

    const writeLink = useCallback(() => {
        // The top-level link keeps the active panel as a plain selection, so an older reader of the link still opens it.
        const current = plainPanel(selections[active]);
        const leadMinutes = validMs !== null && selected ? (validMs - selected.initMs) / 60_000 : boot.initial.leadMinutes;
        const base: ViewerState = { ...current, leadMinutes: leadMinutes !== null && leadMinutes >= 0 ? leadMinutes : null, view: viewRef.current };
        const query = comparisonParams(base, layout, selections, active, validMs);
        // The model id in the link says which hurricane model; the storm only matters while one is picked.
        if (stormTracks.active && stormTracks.selected) query.set('storm', stormTracks.selected);
        if (exportOpen) query.set(EXPORT_PARAM, exportText ?? '');
        writeRunSet(query, runSet);
        if (relief.on) query.set(RELIEF_PARAM, formatReliefParam(relief.scale));
        rememberView(query);
        try { window.history.replaceState(null, '', `?${query.toString()}`); } catch { /* history unavailable */ }
    }, [selections, active, validMs, selected, layout, boot.initial.leadMinutes, stormTracks.active, stormTracks.selected, exportOpen, exportText, runSet, relief]);
    const writeLinkRef = useRef(writeLink);
    useEffect(() => { writeLinkRef.current = writeLink; writeLink(); }, [writeLink]);
    // A run set's maps join the shared camera in place of the panels'.
    const [runSetMaps, setRunSetMaps] = useState<readonly MapLibreMap[]>([]);
    const visibleMaps = useMemo(() => runSet ? [...runSetMaps] : visibleIds.map(i => maps[i]).filter((m): m is MapLibreMap => m !== null), [runSet, runSetMaps, visibleIds, maps]);
    useEffect(() => {
        if (!visibleMaps.length) return;
        const first = visibleMaps[0];
        if (!cameraRef.current) {
            if (viewRef.current) first.jumpTo({ center: [viewRef.current.lon, viewRef.current.lat], zoom: viewRef.current.zoom });
            else {
                const initialDataset = getDataset(boot.initial.model);
                const { coverage, bounds: [west, south, east, north] } = initialDataset.capabilities;
                if (coverage === 'global') first.jumpTo({ center: CONUS_CENTER, zoom: MIN_ZOOM });
                else {
                    first.fitBounds([[west, south], [east, north]], { duration: 0, padding: 24, maxZoom: MIN_ZOOM + 3 });
                    // A grid across the antimeridian has east above 180; keep the centre in -180..180 so the shared camera and the link stay valid.
                    first.jumpTo({ center: first.getCenter().wrap() });
                }
            }
            cameraRef.current = readCamera(first);
        }
        let timer: ReturnType<typeof setTimeout> | null = null;
        const stop = syncViewerCameras(visibleMaps, cameraRef.current, camera => {
            cameraRef.current = camera;
            viewRef.current = { lat: camera.center[1], lon: camera.center[0], zoom: camera.zoom };
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => writeLinkRef.current(), VIEW_SETTLE_MS);
        });
        return () => { stop(); if (timer) clearTimeout(timer); };
    }, [visibleMaps, boot.initial.model]);
    useReliefCamera(visibleMaps, relief.on && !runSet);
    // ---- windows and keys ----
    const windows = useFloatingWindows(['models'], viewerPlacement);
    const openWindow = windows.open;
    const openPoint = useCallback((location: AnalysisPoint) => {
        setPoint(location);
        setPlaying(false);
        if (isPhone) setSheet('point');
        else openWindow('point');
    }, [isPhone, openWindow]);
    usePointHold(map, openPoint);
    // A derived frame is fixed to one valid time, so it cannot be re-addressed per step for a meteogram yet.
    const analysis = usePointAnalysis({ map, point, frame: activeCompare ? null : panel.frame, steps: panel.steps, enabled: isPhone ? sheet === 'point' : windows.isOpen('point'),
        opensFull: settings.modelsMeteogramRange === 'full', opensPlume: settings.modelsPlume });
    const toggleWindow = useCallback((id: ViewerWindowId) => {
        if (id === 'export') {
            setSheet(null);
            setDock(null);
            windows.closeAll();
            setPlaying(false);
            setExportOpen(open => !open);
        } else {
            setExportOpen(false);
            // On a phone Settings is a sheet of its own over the page, opened from this one.
            if (isPhone && id !== 'settings') setSheet((current) => (current === id ? null : id));
            else if (id === 'locations' || id === 'settings') {
                setSheet(null);
                if (dock !== id) windows.close('models');
                setDock(dock === id ? null : id);
            } else {
                if (id === 'models') setDock(null);
                windows.toggle(id);
            }
        }
    }, [isPhone, windows, dock]);
    const isWindowOpen = (id: ViewerWindowId) => (id === 'export' ? exportOpen : id === 'settings' ? dock === id : isPhone ? sheet === id : id === 'locations' ? dock === id : windows.isOpen(id));
    // Each saved place reads the active panel's frame; a comparison has no single point value.
    const locationValues = useLocationValues({ locations: savedLocations.locations, frame: activeCompare ? null : panel.frame, colormaps, units, enabled: savedLocations.locations.length > 0 });
    useLocationMarkers(map, savedLocations.locations, locationValues, settings.modelsPins && savedLocations.locations.length > 0);

    // The sounding for the held point, as a link (the Meteogram's button) and as the K key. A derived comparison has no single model.
    const sounding = activeCompare ? null : viewerSounding({ model, run: runPin, field, initMs: selected?.initMs ?? null }, point, validMs);

    useShortcuts({
        'viewer.sounding': () => {
            if (!sounding?.ok) return false;
            window.location.assign(sounding.href);
        },
        'viewer.models': () => { toggleWindow('models'); },
        'viewer.export': () => { toggleWindow('export'); },
        'viewer.locations': () => { toggleWindow('locations'); },
        'viewer.member.prev': () => { stepMember(-1); },
        'viewer.member.next': () => { stepMember(1); },
        'timeline.play': () => { togglePlay(); },
        'timeline.back': () => { stepBy(-1); },
        'timeline.forward': () => { stepBy(1); },
        'general.help': () => { toggleWindow('help'); },
    }, VIEWER_SHORTCUTS);

    useEffect(() => {
        if (!isPhone || sheet === null) return;
        const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setSheet(null); };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [isPhone, sheet]);

    const localClock = useMemo(() => settings.modelsLocalTime ? { timeZone: 'local' as const, clockFormat: settings.clockFormat } : null, [settings.modelsLocalTime, settings.clockFormat]);
    const comparison = visibleIds.length > 1;
    // A seasonal run (CFS, 6-hourly for months) draws one cell per step, not six hourly widths per step.
    const seasonal = !comparison && dataset.capabilities.maxLeadHours > SEASONAL_RUN_HOURS && steps.length > 1;
    const cadence = comparison ? Math.min(...visibleIds.map(i => panels[i].dataset.capabilities.stepMinutes))
        : seasonal ? steps[1].minutes - steps[0].minutes : dataset.capabilities.stepMinutes;
    const marks = alignmentMarks(visibleIds.filter(i => isComparisonPanel(selection(i))).map(i => catalogs[i].steps));
    const cells = stepCells(steps, cadence).map(cell => {
        const alignment = marks.get(cell.hour.time);
        const base = comparison ? { ...cell, lead: new Date(cell.hour.time).toISOString().slice(11, 16) + 'Z' } : cell;
        return alignment ? { ...base, alignment } : base;
    });
    const chip = stepChip(activeCompare ? describeSpec(activeCompare.compare).chip : dataset.shortLabel, selected?.initMs ?? null, panel.step?.minutes ?? null, validMs);
    const railState: ViewerRailState = { runPublishing: runIsPublishing(selected, dataset), hostUnreachable: hostUnreachable(runs.error),
        membersPartial: !!panel.layer.membersUsed && panel.layer.membersUsed.used < panel.layer.membersUsed.expected,
        locationCount: savedLocations.locations.length };
    return {
        dataset, model, product, field, runPin, member, threshold, units, isPhone,
        /** The clock for the local time beside UTC, or null when Settings leaves it out. */
        localClock,
        setMember, stepMember, setThreshold, compareMembers, compareOverBudget: memberPresetOverBudget(selections[active], layout === 4 ? 4 : 2), membersProgress: panel.layer.members, membersUsed: panel.layer.membersUsed, runs, selected, steps, cells, index, lastPublished, status, chip, railState,
        // The export draws barbs over the fill: a panel drawn as barbs, or one from an older link that asked for them.
        layer, isDrawable, colormaps, playing, showIsobars, showBarbs: showBarbs || panel.draw === 'barbs', windows, sheet,
        notes: [...(boot.parsed.ok ? boot.parsed.notes : []), ...boot.comparison.notes],
        parseError: boot.parsed.ok ? null : boot.parsed.message,
        setModel, setProduct, setField, pickRun, seek,
        layerStack: { layers: stack, draw: panel.draw, interval: panel.interval, overlays: panel.overlays, legends: panel.legends, setDraw, setInterval, addLayer, updateLayer, removeLayer,
            adding: addingLayer, startAdding: startAddLayer, cancelAdding: () => setAddingFor(null) }, stepBy, togglePlay, toggleWindow, isWindowOpen,
        exportOpen, closeExport: () => setExportOpen(false), exportText, setExportText,
        closeSheet: () => setSheet(null), toggleIsobars: () => update({ showIsobars: !showIsobars }),
        areaStats,
        locations: { list: savedLocations.locations, values: locationValues, add: savedLocations.add, remove: savedLocations.remove },
        point, openPoint, clearPoint: () => setPoint(null), sounding, analysis, stormTracks, map,
        layout, setLayout, active, selectPanel, panels, visibleIds, visibleMaps, bindMap, validMs,
        runSet, setRunSet, bindRunSetMaps: setRunSetMaps,
        relief: { view: relief, set: setRelief, supported: layer.reliefSupported },
        activeCompare, compareRuns: panel.operandRuns.runs, compareStarts, startComparison, setComparison, exitComparison,
        playGate, playNote, headsUp, acknowledgeHeadsUp, dismissHeadsUp: () => setHeadsUp(false),
        compareReason: panel.unavailable,
        activeSteps: panel.steps, activeIndex: panel.index,
        seekPanelStep: (k: number) => { const at = panel.steps[k]; if (at?.published) setValid(at.validMs); },
    };
}
