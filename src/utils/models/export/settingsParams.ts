import { EXPORT_LIMITS, EXPORT_REGIONS, EXPORT_SIZES, type ExportBounds } from '../../../config/models/export.ts';
import { blendSpec } from '@edgewarn/web-utils/models';
import { parseComparisonParams, serializeComparison } from '../compare/serialize.ts';
import type { OperandSpec } from '../compare/types.ts';
import { parseViewerParams, serializeViewerParams } from '../viewerParams.ts';
import { isobarsDefault, type PanelSelection } from '../../../components/ModelViewer/viewerComparison.ts';
import { defaultFormat, formatFits, type ExportRegion, type ExportSettings } from './settings.ts';

/** The query key that holds the open Export studio. Its value is itself a query string, like a comparison panel's. */
export const EXPORT_PARAM = 'export';

const OPERAND_IDS = ['a', 'b', 'c', 'd'] as const;
export const REGION_DOMAIN = 'domain';
export const REGION_BOX = 'box';

const numberOrNull = (text: string | null): number | null => {
    if (text === null || text === '') return null;
    const value = Number(text);
    return Number.isFinite(value) && Math.abs(value) <= 8.64e15 ? value : null;
};

export function selectionParams(selection: PanelSelection): URLSearchParams {
    const params = serializeViewerParams({ ...selection, leadMinutes: null, view: null });
    if (selection.showIsobars !== isobarsDefault(selection.field)) params.set('isobars', selection.showIsobars ? '1' : '0');
    if (selection.showBarbs) params.set('barbs', '1');
    return params;
}

/** The settings as the value of the `export` query key. */
export function serializeExportSettings(settings: ExportSettings): string {
    const params = new URLSearchParams();
    params.set('mode', settings.mode);
    if (settings.format !== defaultFormat(settings.mode)) params.set('format', settings.format);
    const { source } = settings;
    params.set('src', source.kind);
    if (source.kind === 'model') params.set('m', selectionParams(source.selection).toString());
    else if (source.kind === 'blend') {
        try {
            const operands: OperandSpec[] = source.operands.map((o, i) => ({ ...o, id: OPERAND_IDS[i] }));
            params.set('blend', serializeComparison(blendSpec(operands, source.weights, source.renormalize)).toString());
            params.set('w', source.weights.join(','));
            params.set('norm', source.renormalize ? '1' : '0');
        } catch { /* a blend that cannot be built has nothing to keep */ }
    }
    if (settings.validMs !== null) params.set('t', String(settings.validMs));
    const { startMs, endMs, every } = settings.range;
    if (startMs !== null) params.set('from', String(startMs));
    if (endMs !== null) params.set('to', String(endMs));
    params.set('every', String(every));
    params.set('fps', String(settings.fps));
    const { region } = settings;
    params.set('region', region.kind === 'preset' ? region.id : region.kind === 'box' ? REGION_BOX : REGION_DOMAIN);
    if (region.kind === 'box') params.set('box', region.bounds.join(','));
    params.set('size', settings.sizeId);
    return params.toString();
}

function parseRegion(params: URLSearchParams, fallback: ExportRegion): ExportRegion {
    const id = params.get('region');
    if (id === REGION_DOMAIN) return { kind: 'model-domain' };
    if (id === REGION_BOX) {
        const parts = (params.get('box') ?? '').split(',').map(Number);
        return parts.length === 4 && parts.every(Number.isFinite) ? { kind: 'box', bounds: parts as unknown as ExportBounds } : fallback;
    }
    const preset = EXPORT_REGIONS.find(r => r.id === id);
    return preset ? { kind: 'preset', id: preset.id } : fallback;
}

type BlendSource = Extract<ExportSettings['source'], { kind: 'blend' }>;

/** A model selection from viewer params (`model`, `product`, `field`, `run`, `member`, `threshold`) plus `isobars` and `barbs`. */
export function parseModelSelection(query: URLSearchParams): { ok: true; selection: PanelSelection; notes: string[] } | { ok: false; message: string } {
    const parsed = parseViewerParams(query);
    if (!parsed.ok) return parsed;
    const { state } = parsed;
    const selection: PanelSelection = {
        model: state.model, product: state.product, run: state.run, field: state.field,
        showIsobars: query.has('isobars') ? query.get('isobars') === '1' : isobarsDefault(state.field),
        showBarbs: query.get('barbs') === '1',
        ...(state.member !== undefined ? { member: state.member } : {}),
        ...(state.threshold ? { threshold: state.threshold } : {}),
    };
    return { ok: true, selection, notes: parsed.notes };
}

/** A blend from `blend`, `w` and `norm`, or null when they do not describe one. */
export function parseBlendSource(params: URLSearchParams): BlendSource | null {
    const parsed = parseComparisonParams(new URLSearchParams(params.get('blend') ?? ''));
    const weights = (params.get('w') ?? '').split(',').map(Number);
    if (!parsed.ok || weights.length !== parsed.spec.operands.length || !weights.every(Number.isFinite)) return null;
    return { kind: 'blend', operands: parsed.spec.operands.map(o => ({ model: o.model, product: o.product, fieldId: o.fieldId, run: o.run, ...(o.member !== undefined ? { member: o.member } : {}), ...(o.threshold ? { threshold: o.threshold } : {}) })), weights, renormalize: params.get('norm') !== '0' };
}

function parseSource(params: URLSearchParams, fallback: ExportSettings['source']): ExportSettings['source'] {
    const kind = params.get('src');
    if (kind === 'active') return { kind };
    if (kind === 'model') {
        const parsed = parseModelSelection(new URLSearchParams(params.get('m') ?? ''));
        return parsed.ok ? { kind, selection: parsed.selection } : fallback;
    }
    if (kind === 'blend') return parseBlendSource(params) ?? fallback;
    return fallback;
}

/** Reads the `export` query value over the seeded defaults; anything unreadable keeps the default for that setting. */
export function parseExportSettings(text: string, defaults: ExportSettings): ExportSettings {
    const params = new URLSearchParams(text);
    const every = Number(params.get('every'));
    const fps = Number(params.get('fps'));
    const mode = params.get('mode') === 'video' ? 'video' : 'image';
    const format = params.get('format') ?? '';
    return {
        mode,
        format: formatFits(mode, format) ? format : defaultFormat(mode),
        source: parseSource(params, defaults.source),
        validMs: numberOrNull(params.get('t')) ?? defaults.validMs,
        range: {
            startMs: numberOrNull(params.get('from')),
            endMs: numberOrNull(params.get('to')),
            every: Number.isInteger(every) && every >= 1 ? every : defaults.range.every,
        },
        fps: (EXPORT_LIMITS.fpsChoices as readonly number[]).includes(fps) ? fps : defaults.fps,
        region: parseRegion(params, defaults.region),
        sizeId: EXPORT_SIZES.find(s => s.id === params.get('size'))?.id ?? defaults.sizeId,
    };
}
