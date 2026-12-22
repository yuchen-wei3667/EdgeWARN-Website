import { EXPORT_IMAGE_FORMATS, EXPORT_LIMITS, EXPORT_SIZES, EXPORT_VIDEO_FORMATS, type ExportBounds, type ExportFormat, type ExportRegionId, type ExportSizeId } from '../../../config/models/export.ts';
import { blendSpec } from '@edgewarn/web-utils/models';
import type { OperandId, OperandSpec } from '../compare/types.ts';
import type { ViewerStep } from '../viewerFrames.ts';
import { makeComparisonPanel, type ComparisonPanel, type PanelEntry, type PanelSelection } from '../../../components/ModelViewer/viewerComparison.ts';

/** What the Export studio makes. Nothing here is a model name: the source is the viewer's own selection types. */
export type ExportSource =
    | { kind: 'model'; selection: PanelSelection }
    | { kind: 'blend'; operands: Omit<OperandSpec, 'id'>[]; weights: number[]; renormalize: boolean }
    | { kind: 'active' };

export type ExportRegion = { kind: 'preset'; id: ExportRegionId } | { kind: 'model-domain' } | { kind: 'box'; bounds: ExportBounds };

export interface ExportSettings {
    mode: 'image' | 'video';
    /** The file type; an image format for `image`, a container for `video` (see `formatFits`). */
    format: ExportFormat;
    source: ExportSource;
    /** The image's valid time; for a video, the time the studio opened on. */
    validMs: number | null;
    /** Video range, inclusive, keeping every `every`-th published step. */
    range: { startMs: number | null; endMs: number | null; every: number };
    fps: number;
    region: ExportRegion;
    sizeId: ExportSizeId;
}

/** What the studio is seeded from: the viewer's active panel, its time and its comparison (when it shows one). */
interface ExportSeed {
    selection: PanelSelection;
    validMs: number | null;
    activeCompare: ComparisonPanel | null;
}

const MIN_BLEND_OPERANDS = 2;
const MAX_BLEND_OPERANDS = 4;
const OPERAND_IDS: readonly OperandId[] = ['a', 'b', 'c', 'd'];

/** The file types a mode can save, default first. */
export const formatsFor = (mode: ExportSettings['mode']): readonly ExportFormat[] => (mode === 'image' ? EXPORT_IMAGE_FORMATS.map(f => f.id) : EXPORT_VIDEO_FORMATS);
export const defaultFormat = (mode: ExportSettings['mode']): ExportFormat => formatsFor(mode)[0];
export const formatFits = (mode: ExportSettings['mode'], format: string): format is ExportFormat => (formatsFor(mode) as readonly string[]).includes(format);

/** What a new export starts with, from Settings › Export. */
export type ExportPreferences = Pick<ExportSettings, 'format' | 'sizeId' | 'fps'>;
const STANDARD: ExportPreferences = { format: defaultFormat('image'), sizeId: EXPORT_SIZES[0].id, fps: EXPORT_LIMITS.defaultFps };

export function defaultSettings({ selection, validMs, activeCompare }: ExportSeed, prefer: ExportPreferences = STANDARD): ExportSettings {
    return {
        mode: 'image',
        format: prefer.format,
        source: activeCompare ? { kind: 'active' } : { kind: 'model', selection },
        validMs,
        range: { startMs: validMs, endMs: null, every: 1 },
        fps: prefer.fps,
        region: { kind: 'model-domain' },
        sizeId: prefer.sizeId,
    };
}

export const exportSize = (id: ExportSizeId) => EXPORT_SIZES.find(size => size.id === id) ?? EXPORT_SIZES[0];

/**
 * The panel the export draws, in the form `usePanelCatalog` reads. Throws an Error whose message the studio shows
 * as the reason Generate is disabled.
 */
export function toPanelEntry(settings: Pick<ExportSettings, 'source'>, activeCompare: ComparisonPanel | null): PanelEntry {
    const { source } = settings;
    if (source.kind === 'model') return source.selection;
    if (source.kind === 'active') {
        if (!activeCompare) throw new Error('Set up a comparison in Compare first.');
        return activeCompare;
    }
    const count = source.operands.length;
    if (count < MIN_BLEND_OPERANDS || count > MAX_BLEND_OPERANDS) throw new Error(`A blend needs ${MIN_BLEND_OPERANDS} to ${MAX_BLEND_OPERANDS} models.`);
    if (source.weights.length !== count) throw new Error('Give every model in the blend a weight.');
    const operands: OperandSpec[] = source.operands.map((o, i) => ({ ...o, id: OPERAND_IDS[i] }));
    let spec;
    try {
        spec = blendSpec(operands, source.weights, source.renormalize);
    } catch {
        throw new Error('Blend weights must be zero or more, with at least one above zero.');
    }
    return makeComparisonPanel(spec);
}

/** Valid times to render, and why there are none to render when the settings cannot be exported. */
export function exportTimes(steps: readonly ViewerStep[], settings: Pick<ExportSettings, 'mode' | 'validMs' | 'range'>): { times: number[]; error: string | null } {
    if (settings.mode === 'image') {
        const at = steps.find(step => step.validMs === settings.validMs);
        if (settings.validMs === null || !at) return { times: [], error: 'Choose a valid time.' };
        if (!at.published) return { times: [], error: 'This forecast step is not published yet.' };
        return { times: [settings.validMs], error: null };
    }
    const { startMs, endMs, every } = settings.range;
    if (!Number.isInteger(every) || every < 1) return { times: [], error: 'Keep every step must be a whole number of 1 or more.' };
    const lo = startMs ?? -Infinity, hi = endMs ?? Infinity;
    if (lo > hi) return { times: [], error: 'The start is after the end.' };
    const inRange = steps.filter(step => step.published && step.validMs >= lo && step.validMs <= hi);
    const times = inRange.filter((_, i) => i % every === 0).map(step => step.validMs);
    if (times.length === 0) return { times, error: 'No published forecast step falls in this range.' };
    if (times.length > EXPORT_LIMITS.maxFrames) return { times, error: `${times.length} frames is over the limit of ${EXPORT_LIMITS.maxFrames}. Shorten the range or keep fewer steps.` };
    return { times, error: null };
}
