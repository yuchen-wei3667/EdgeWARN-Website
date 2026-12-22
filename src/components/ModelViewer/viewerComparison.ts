import { getModelField } from '@edgewarn/web-utils/models';
import { getDataset, type EnsembleProduct } from '@edgewarn/web-utils/models';
import { firstMember, memberIds, isComputedProduct, membersRead, MEMBER_READ_MB } from '@edgewarn/web-utils/models';
import { parseViewerParams, serializeViewerParams, type ViewerState } from '../../utils/models/viewerParams.ts';
import type { ViewerStep } from '../../utils/models/viewerFrames.ts';
import { registerComparison } from '@edgewarn/web-utils/models';
import { parseComparisonParams, serializeComparison } from '../../utils/models/compare/serialize.ts';
import type { ComparisonSpec, OperandSpec } from '../../utils/models/compare/types.ts';
import { readLayerParams, writeLayerParams, type LayerSelection } from './layers/panelLayers.ts';

/** Surface fields open with isobars and the highs and lows on; the person can still turn them off. */
export const isobarsDefault = (fieldId: string): boolean => getModelField(fieldId)?.pane === 'surface';

export type PanelCount = 1 | 2 | 4;
/** Cap the estimated member transfers started together by the four-panel preset. */
export const COMPARISON_MEMBER_BUDGET_MB = 24;
export function memberPresetOverBudget(base: PanelSelection, count: 2 | 4): boolean {
    const dataset = getDataset(base.model);
    const preset = memberPreset(base, count);
    return !!preset && preset.reduce((total, panel) => total + (isComputedProduct(dataset, panel.product) ? membersRead(dataset, panel.product) * MEMBER_READ_MB : 0), 0) > COMPARISON_MEMBER_BUDGET_MB;
}
export type PanelSelection = Pick<ViewerState, 'model' | 'product' | 'run' | 'field' | 'member' | 'threshold'> & { showIsobars: boolean; showBarbs: boolean } & LayerSelection;
/**
 * A panel that draws a computed field. It is a selection of the reference dataset's registered `cmp~` field, so grid, factors,
 * attribution, the layer and the tooltip treat it like any other panel; `compare` says how the field is made.
 */
export interface ComparisonPanel extends PanelSelection {
    compare: ComparisonSpec;
    /** Half range of the difference colour scale, in stored units; absent means the default share of the operand's span. */
    half?: number;
}
export type PanelEntry = PanelSelection | ComparisonPanel;
export const isComparisonPanel = (panel: PanelEntry): panel is ComparisonPanel => 'compare' in panel && !!panel.compare;

/** Registers the comparison's field and wraps it as a panel. Throws when the spec cannot be drawn. */
export function makeComparisonPanel(compare: ComparisonSpec, half?: number): ComparisonPanel {
    const registered = registerComparison(compare, half);
    return { model: registered.reference, product: 'mean', run: 'latest', field: registered.def.id, showIsobars: false, showBarbs: false, compare, ...(half !== undefined ? { half } : {}) };
}

/** An operand as the plain panel that would show it on its own. A run offset has no panel form, so it reads as the latest run. */
export function selectionOf(o: OperandSpec): PanelSelection {
    return { model: o.model, product: o.product, run: o.run.kind === 'pin' ? o.run.initMs : 'latest', field: o.fieldId, showIsobars: false, showBarbs: false,
        ...(o.member !== undefined ? { member: o.member } : {}), ...(o.threshold ? { threshold: o.threshold } : {}) };
}

/** The panel as a plain selection: operand A for a derived panel (phones, one-panel links and "Exit comparison"). */
export function plainPanel(panel: PanelEntry): PanelSelection {
    return isComparisonPanel(panel) ? selectionOf(panel.compare.operands[0]) : panel;
}

const panelSelection = (state: ViewerState, isobars = true): PanelSelection => {
    const ens = getDataset(state.model).ensemble;
    // The member product always has a member; a link that names none opens on the first.
    const member = state.member ?? (state.product === 'member' && ens ? firstMember(ens) : undefined);
    return {
        model: state.model, product: state.product, run: state.run, field: state.field, showIsobars: isobars && isobarsDefault(state.field), showBarbs: false,
        ...(member !== undefined ? { member } : {}),
        ...(state.threshold ? { threshold: state.threshold } : {}),
    };
};

/**
 * "Compare members": the active panel's model, field and run laid out as the control, the ensemble mean, the
 * spread and one member, so what the members agree on and where they differ can be read side by side. Two
 * panels hold the control and the mean. Returns null for a model that is not an ensemble.
 */
export function memberPreset(base: PanelSelection, count: 2 | 4): PanelSelection[] | null {
    const ens = getDataset(base.model).ensemble;
    if (!ens) return null;
    const ids = memberIds(ens);
    const first = ids[0];
    const chosen = base.product === 'member' && base.member !== undefined && base.member !== first ? base.member : ids[Math.min(1, ids.length - 1)];
    const of = (product: EnsembleProduct, member?: number): PanelSelection => ({
        ...base, product, showIsobars: false,
        member: product === 'member' ? member : undefined,
        threshold: undefined,
    });
    const set = [of('member', first), of('mean'), of('sprd'), of('member', chosen)];
    return set.slice(0, count).map(({ member, threshold, ...rest }) => ({ ...rest, ...(member !== undefined ? { member } : {}), ...(threshold ? { threshold } : {}) }));
}

/** `isobars` false (a setting) opens the top-level selection without them; a panel's own link always says what it had. */
export function parseComparison(query: URLSearchParams, initial: ViewerState, isobars = true) {
    const layout: PanelCount = query.get('layout') === '4' ? 4 : query.get('layout') === '2' ? 2 : 1;
    // One panel's draw style and layers sit in the top-level link; more panels carry their own.
    const panels: PanelEntry[] = [{ ...panelSelection(initial, isobars), ...readLayerParams(query) }];
    const notes: string[] = [];
    if (layout > 1) {
        for (let i = 0; i < 4; i++) {
            const text = query.get(`panel${i + 1}`);
            if (text === null) { if (i < layout) panels[i] = { ...panels[0] }; continue; }
            const params = new URLSearchParams(text);
            if (params.has('cmp')) {
                // A derived panel: a bad link falls back to a copy of the first panel instead of failing the page.
                const parsed = parseComparisonParams(params);
                try {
                    if (!parsed.ok) throw new Error(parsed.message);
                    panels[i] = makeComparisonPanel(parsed.spec, parsed.half);
                    notes.push(...parsed.notes.map(note => `Panel ${i + 1}: ${note}`));
                } catch (error) {
                    panels[i] = { ...panels[0] };
                    notes.push(`Panel ${i + 1}: ${(error as Error).message}`);
                }
                continue;
            }
            const parsed = parseViewerParams(params);
            if (parsed.ok) {
                panels[i] = { ...panelSelection(parsed.state), ...readLayerParams(params), showIsobars: params.has('isobars') ? params.get('isobars') === '1' : isobarsDefault(parsed.state.field), showBarbs: params.get('barbs') === '1' };
                notes.push(...parsed.notes.map(note => `Panel ${i + 1}: ${note}`));
            } else {
                panels[i] = { ...panels[0] };
                notes.push(`Panel ${i + 1}: ${parsed.message}`);
            }
        }
    }
    const requested = Number(query.get('active')) - 1;
    const active = Number.isInteger(requested) && requested >= 0 && requested < layout ? requested : 0;
    const rawTime = query.get('valid');
    const validMs = layout > 1 && rawTime !== null ? Number(rawTime) : NaN;
    return { layout, panels, active, validMs: Number.isFinite(validMs) && Math.abs(validMs) <= 8.64e15 ? validMs : null, notes };
}

export function comparisonParams(base: ViewerState, layout: PanelCount, panels: readonly PanelEntry[], active: number, validMs: number | null) {
    const query = serializeViewerParams(base);
    if (layout === 1) {
        const only = panels[active];
        if (only && !isComparisonPanel(only)) writeLayerParams(query, only);
        return query;
    }
    query.set('layout', String(layout));
    query.set('active', String(active + 1));
    if (validMs !== null) query.set('valid', String(validMs));
    panels.forEach((panel, i) => {
        if (isComparisonPanel(panel)) { query.set(`panel${i + 1}`, serializeComparison(panel.compare, panel.half).toString()); return; }
        const params = serializeViewerParams({ ...panel, leadMinutes: null, view: null });
        // Written whenever it differs from the field's default, so a link keeps the choice either way.
        if (panel.showIsobars !== isobarsDefault(panel.field)) params.set('isobars', panel.showIsobars ? '1' : '0');
        if (panel.showBarbs) params.set('barbs', '1');
        writeLayerParams(params, panel);
        query.set(`panel${i + 1}`, params.toString());
    });
    return query;
}

/** Copy new panels once; existing hidden selections survive layout changes. */
export function resizePanels(panels: readonly PanelEntry[], count: PanelCount, active: number) {
    const next = [...panels];
    for (let i = 0; i < Math.max(count, next.length); i++) if (!next[i]) next[i] = { ...panels[active] };
    return { panels: next, active: active < count ? active : 0 };
}

export function combinedSteps(lists: readonly (readonly ViewerStep[])[]): ViewerStep[] {
    const times = new Map<number, boolean>();
    for (const list of lists) for (const step of list) times.set(step.validMs, !!times.get(step.validMs) || step.published);
    const sorted = [...times].sort(([a], [b]) => a - b);
    const start = sorted[0]?.[0] ?? 0;
    return sorted.map(([validMs, published]) => ({ validMs, published, minutes: (validMs - start) / 60_000 }));
}

/** Hold the latest published forecast at or before the shared time; never show a future step. */
export function latestPublishedStepIndex(steps: readonly ViewerStep[], validMs: number | null): number {
    if (validMs === null) return -1;
    for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i].published && steps[i].validMs <= validMs) return i;
    }
    return -1;
}

export function timeIndex(steps: readonly ViewerStep[], validMs: number | null, publishedOnly = false): number {
    let best = -1;
    for (let i = 0; i < steps.length; i++) {
        if (publishedOnly && !steps[i].published) continue;
        if (validMs === null) { if (steps[i].published) return i; continue; }
        if (best < 0 || Math.abs(steps[i].validMs - validMs) < Math.abs(steps[best].validMs - validMs)) best = i;
    }
    return best;
}

