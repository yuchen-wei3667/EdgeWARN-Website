import { getDataset, getModelField, isPackedTypeField, isVectorField, type EnsembleProduct, type ModelFieldDef, type ModelId } from '@edgewarn/web-utils/models';
import { canTraceStreamlines } from '../fieldTools/streamlineView.ts';

/**
 * How a gridded field is drawn: a smooth colour fill, filled contours (the fill stepped into bands of one colour each),
 * labelled contour lines over whatever is under it, or for a wind its barbs or streamlines alone.
 */
export type DrawStyle = 'fill' | 'bands' | 'lines' | 'barbs' | 'streamlines';
const DRAW_STYLES: readonly DrawStyle[] = ['fill', 'bands', 'lines', 'barbs', 'streamlines'];
export const DRAW_LABELS: Record<DrawStyle, string> = {
    fill: 'Colour fill', bands: 'Filled contours', lines: 'Contour lines', barbs: 'Wind barbs', streamlines: 'Streamlines',
};

/** Styles that show the field's colour scale (the others draw over what is under them, with no legend). */
export const showsFill = (draw: DrawStyle) => draw === 'fill' || draw === 'bands';
/** Styles with a contour spacing. */
export const hasInterval = (draw: DrawStyle) => draw === 'bands' || draw === 'lines';

/** A field drawn over the panel's own: what, how, the contour spacing in the field's units, and whether it is hidden. */
export interface PanelLayer {
    field: string;
    draw: DrawStyle;
    interval?: number;
    hidden?: boolean;
}

/** Layers over the panel's own field. Each one more is another field to load every step. */
export const MAX_PANEL_LAYERS = 3;
/** Contour steps are rounded to one of these times a power of ten. */
const NICE_STEPS = [1, 2, 2.5, 5, 10];
/** The automatic spacing splits the colour scale's range into about this many bands. */
const AUTO_BANDS = 10;
/** Smallest and largest spacing a link or the interval box may set, in the field's units. */
const MIN_INTERVAL = 1e-4;
const MAX_INTERVAL = 1e6;

/**
 * The draw styles a field allows: only a fill for a category or a type packed with its rate; for a wind no lines (the contours read a scalar) but its
 * barbs where the model draws them and streamlines where its product is a flow.
 */
export function drawStylesFor(def: ModelFieldDef | null, model: ModelId, product: EnsembleProduct): DrawStyle[] {
    if (!def || def.kind === 'categorical' || isPackedTypeField(def)) return ['fill'];
    if (!isVectorField(def, model)) return ['fill', 'bands', 'lines'];
    return [
        'fill', 'bands',
        ...(getDataset(model).capabilities.barbs && !def.derived ? ['barbs' as const] : []),
        ...(canTraceStreamlines(def.id, model, product) ? ['streamlines' as const] : []),
    ];
}

/** The draw style to use: the asked one when the field allows it, else a fill. */
export function allowedDraw(draw: DrawStyle | undefined, def: ModelFieldDef | null, model: ModelId, product: EnsembleProduct): DrawStyle {
    return draw && drawStylesFor(def, model, product).includes(draw) ? draw : 'fill';
}

/** A new layer's style: a scalar as contour lines over the panel's fill, a wind as its barbs, anything else as a fill. */
export function defaultLayerDraw(def: ModelFieldDef | null, model: ModelId, product: EnsembleProduct): DrawStyle {
    const allowed = drawStylesFor(def, model, product);
    return allowed.includes('lines') ? 'lines' : allowed.includes('barbs') ? 'barbs' : 'fill';
}

/** A round step near `raw`: 1, 2, 2.5 or 5 times a power of ten. */
export function niceStep(raw: number): number {
    if (!(raw > 0) || !Number.isFinite(raw)) return 1;
    const power = 10 ** Math.floor(Math.log10(raw));
    const scaled = raw / power;
    const step = NICE_STEPS.find(n => n >= scaled - 1e-9) ?? 10;
    return Number((step * power).toPrecision(6));
}

/** The contour spacing a field opens with: its own, or a round tenth of its colour scale's span (stored and display units differ only by an offset). */
export function autoInterval(def: ModelFieldDef | null, span: number | null): number {
    if (def?.contourInterval) return def.contourInterval;
    return niceStep(span && span > 0 ? span / AUTO_BANDS : 1);
}

export function clampInterval(value: number): number | undefined {
    return Number.isFinite(value) && value > 0 ? Math.min(Math.max(value, MIN_INTERVAL), MAX_INTERVAL) : undefined;
}

/**
 * The fields that may be drawn over a panel: the model's, less overlay-only ones and those already drawn. The panel's own
 * field is one only when it is a wind, so its fill can carry its own barbs or streamlines.
 */
export function layerChoices(fields: readonly ModelFieldDef[], baseField: string, layers: readonly PanelLayer[], model: ModelId): ModelFieldDef[] {
    const taken = new Set(layers.map(l => l.field));
    return fields.filter(f => !f.overlay && !taken.has(f.id) && (f.id !== baseField || isVectorField(f, model)));
}

/** The product a panel's layers read: an exceedance chance belongs to the panel's own threshold, so its layers read the mean. */
export const overlayProductOf = (product: EnsembleProduct): EnsembleProduct => product === 'exceed' ? 'mean' : product;

/** Why a field cannot be added over `baseField` (shown on it in the field browser), or null when it can; `choices` is `layerChoices`. */
export function layerBlockReason(fieldId: string, choices: readonly ModelFieldDef[], baseField: string, layers: readonly PanelLayer[]): string | null {
    if (layers.some(l => l.field === fieldId)) return 'already a layer';
    if (choices.some(f => f.id === fieldId)) return null;
    return fieldId === baseField ? 'the panel field' : 'not available as a layer';
}

const parseDraw = (text: string | null | undefined): DrawStyle | undefined => (DRAW_STYLES as readonly string[]).includes(text ?? '') ? text as DrawStyle : undefined;
const FIELD_ID = /^[A-Za-z0-9_]+$/;

/** One layer per comma: `FIELD~draw~interval~off`, with the last two optional. */
export function serializeLayers(layers: readonly PanelLayer[]): string {
    return layers.map(l => [l.field, l.draw, l.interval ?? '', l.hidden ? 'off' : ''].join('~').replace(/~+$/, '')).join(',');
}

export function parseLayers(text: string | null): PanelLayer[] {
    if (!text) return [];
    const out: PanelLayer[] = [];
    for (const part of text.split(',')) {
        const [field, draw, interval, hidden] = part.split('~');
        if (!field || !FIELD_ID.test(field) || !getModelField(field) || out.some(l => l.field === field)) continue;
        const step = interval ? clampInterval(Number(interval)) : undefined;
        out.push({ field, draw: parseDraw(draw) ?? 'fill', ...(step !== undefined ? { interval: step } : {}), ...(hidden === 'off' ? { hidden: true } : {}) });
        if (out.length === MAX_PANEL_LAYERS) break;
    }
    return out;
}

/** What a panel adds to a link: its own field's draw style and spacing, and its layers. */
export interface LayerSelection { draw?: DrawStyle; interval?: number; layers?: PanelLayer[] }

export function writeLayerParams(params: URLSearchParams, panel: LayerSelection): void {
    if (panel.draw && panel.draw !== 'fill') params.set('draw', panel.draw);
    if (panel.interval !== undefined) params.set('step', String(panel.interval));
    if (panel.layers?.length) params.set('layers', serializeLayers(panel.layers));
}

export function readLayerParams(params: URLSearchParams): LayerSelection {
    const draw = parseDraw(params.get('draw'));
    const step = params.has('step') ? clampInterval(Number(params.get('step'))) : undefined;
    const layers = parseLayers(params.get('layers'));
    return { ...(draw && draw !== 'fill' ? { draw } : {}), ...(step !== undefined ? { interval: step } : {}), ...(layers.length ? { layers } : {}) };
}

/** One field as the legend lists it: drawn as contour lines, its spacing and the line colour. */
interface LineEntry { def: ModelFieldDef | null; field: string; draw: DrawStyle; interval: number; hidden?: boolean }

/**
 * The contour lines on screen, top layer first, for the legend: lines have no colour scale, so each shows its colour and spacing.
 * `entries` lists the panel's own field first, then its layers in drawing order; `colors` matches that order.
 */
export function legendLines(entries: readonly LineEntry[], colors: readonly string[]): { name: string; detail: string; color: string }[] {
    return entries
        .map((entry, i) => ({ entry, color: colors[i] ?? colors[0] }))
        .filter(({ entry }) => entry.draw === 'lines' && !entry.hidden)
        .reverse()
        .map(({ entry, color }) => ({
            name: entry.def?.label ?? entry.field,
            detail: `every ${Number(entry.interval.toPrecision(6))}${entry.def?.units ? ` ${entry.def.units}` : ''}`,
            color,
        }));
}
