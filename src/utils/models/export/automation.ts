/**
 * The `/automation/models` link: every Export setting as a flat query key. `AUTOMATION_PARAMS` is the one definition
 * of a key (name, type, values, default, meaning); the parser validates enums against it and the JSON guide prints it.
 * Unlike the studio's `parseExportSettings`, an unreadable value is an issue, never a silent default.
 */
import { EXPORT_IMAGE_FORMATS, EXPORT_LIMITS, EXPORT_REGIONS, EXPORT_SIZES, EXPORT_VIDEO_FORMATS, type ExportBounds } from '../../../config/models/export.ts';
import { getDataset, VIEWER_MODEL_IDS } from '@edgewarn/web-utils/models';
import { parseLeadHours } from '../viewerParams.ts';
import type { ViewerStep } from '../viewerFrames.ts';
import { isobarsDefault, type PanelSelection } from '../../../components/ModelViewer/viewerComparison.ts';
import { defaultFormat, formatFits, formatsFor, type ExportRegion, type ExportSettings } from './settings.ts';
import { parseBlendSource, parseModelSelection, REGION_BOX, REGION_DOMAIN, selectionParams, serializeExportSettings } from './settingsParams.ts';

interface AutomationParam {
    key: string;
    type: 'enum' | 'integer' | 'number' | 'string' | 'flag';
    /** Allowed values of an `enum`, or the accepted shapes of other types. */
    values?: readonly string[];
    default?: string;
    description: string;
}

const REGION_IDS = EXPORT_REGIONS.map(r => r.id);
const STORM_PATTERN = /^\d{2}[a-z]$/;

export const AUTOMATION_PARAMS: readonly AutomationParam[] = [
    { key: 'mode', type: 'enum', values: ['image', 'video'], default: 'image', description: 'A still image or a video.' },
    { key: 'format', type: 'enum', values: [...EXPORT_IMAGE_FORMATS.map(f => f.id), ...EXPORT_VIDEO_FORMATS], default: 'png for image, mp4 for video', description: 'File type. Images: png, jpeg, webp. Videos: mp4, webm. A browser that cannot encode the video format fails instead of switching.' },
    { key: 'src', type: 'enum', values: ['model', 'blend'], default: 'model', description: 'One model field, or a weighted blend of two to four models.' },
    { key: 'model', type: 'enum', values: VIEWER_MODEL_IDS, default: VIEWER_MODEL_IDS[0], description: 'Model id (src=model). Add ?model=<id> to the guide URL for its products and fields.' },
    { key: 'product', type: 'string', default: "the model's first product", description: 'Ensemble product, such as mean, member or exceed (src=model).' },
    { key: 'field', type: 'string', default: "the model's default field", description: 'Field id (src=model).' },
    { key: 'run', type: 'string', default: 'latest', description: 'Model run as latest or YYYYMMDDHH in UTC (src=model).' },
    { key: 'member', type: 'integer', description: 'Ensemble member for product=member (src=model).' },
    { key: 'threshold', type: 'string', description: 'Exceedance threshold for product=exceed, such as gt35.5 (src=model).' },
    { key: 'isobars', type: 'flag', values: ['0', '1'], default: '1 for surface fields, else 0', description: 'Draw isobars (src=model).' },
    { key: 'barbs', type: 'flag', values: ['0', '1'], default: '0', description: 'Draw wind barbs (src=model).' },
    { key: 'blend', type: 'string', description: 'The blend operands as a comparison query value (src=blend). Copy the link from the studio rather than writing it.' },
    { key: 'w', type: 'string', description: 'Blend weights, comma separated, one per operand (src=blend).' },
    { key: 'norm', type: 'flag', values: ['0', '1'], default: '1', description: 'Rescale blend weights where a model has no data (src=blend).' },
    { key: 'fh', type: 'string', default: 'the first published step', description: 'Image only: forecast hour from the run start, such as 6 or 6.5. Wins over t.' },
    { key: 't', type: 'integer', description: 'Image only: valid time as UTC milliseconds. It must be a published step.' },
    { key: 'from', type: 'integer', default: 'the first published step', description: 'Video only: first valid time, UTC milliseconds.' },
    { key: 'to', type: 'integer', default: 'the last published step', description: 'Video only: last valid time, UTC milliseconds.' },
    { key: 'fhFrom', type: 'string', description: 'Video only: first forecast hour. Wins over from.' },
    { key: 'fhTo', type: 'string', description: 'Video only: last forecast hour. Wins over to.' },
    { key: 'every', type: 'integer', default: '1', description: 'Video only: keep every Nth published step.' },
    { key: 'fps', type: 'enum', values: EXPORT_LIMITS.fpsChoices.map(String), default: String(EXPORT_LIMITS.defaultFps), description: 'Video only: frames per second.' },
    { key: 'region', type: 'enum', values: [REGION_DOMAIN, REGION_BOX, ...REGION_IDS], default: REGION_DOMAIN, description: 'The area shown. domain is the model domain; box needs the box key.' },
    { key: 'box', type: 'string', description: 'With region=box: west,south,east,north in degrees.' },
    { key: 'size', type: 'enum', values: EXPORT_SIZES.map(s => s.id), default: EXPORT_SIZES[0].id, description: 'Output size preset.' },
    { key: 'storm', type: 'string', description: 'Storm id such as 14l, for the hurricane models.' },
    { key: 'download', type: 'flag', values: ['0', '1'], default: '0', description: 'Start the browser download as soon as the file is ready.' },
    { key: 'autostart', type: 'flag', values: ['0', '1'], default: '1', description: 'Set 0 to wait for a Start button instead of running on load.' },
    { key: 'help', type: 'flag', values: ['1'], description: 'Return this guide as JSON instead of the page.' },
];

const enumValues = (key: string): readonly string[] => AUTOMATION_PARAMS.find(p => p.key === key)?.values ?? [];

interface AutomationLeads {
    /** Image forecast hour, minutes. */
    at: number | null;
    from: number | null;
    to: number | null;
}

interface AutomationRequest {
    settings: ExportSettings;
    /** Forecast hours that become valid times once the run's steps are known (`applyLeads`). */
    leads: AutomationLeads;
    storm: string | null;
    download: boolean;
    autostart: boolean;
    /** One sentence per unreadable value. Any issue means no export runs. */
    issues: string[];
}

export function defaultModelSelection(): PanelSelection {
    const dataset = getDataset(VIEWER_MODEL_IDS[0]);
    return { model: dataset.id, product: dataset.ensembles[0], run: 'latest', field: dataset.defaultField, showIsobars: isobarsDefault(dataset.defaultField), showBarbs: false };
}

const orList = (values: readonly string[]) => (values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`);

/** Reads a link's query into settings and the problems with it. Unknown keys are ignored. */
export function parseAutomationParams(query: URLSearchParams): AutomationRequest {
    const issues: string[] = [];
    const choose = <T extends string>(key: string, fallback: T): T => {
        const value = query.get(key);
        if (value === null) return fallback;
        const values = enumValues(key);
        if (values.includes(value)) return value as T;
        issues.push(`Unknown ${key} '${value}'. Use ${orList(values)}.`);
        return fallback;
    };
    const integer = (key: string, min: number, fallback: number | null): number | null => {
        const text = query.get(key);
        if (text === null) return fallback;
        const value = Number(text);
        if (text.trim() !== '' && Number.isInteger(value) && value >= min && Math.abs(value) <= 8.64e15) return value;
        issues.push(`${key} '${text}' is not a whole number${min > 0 ? ` of ${min} or more` : ''}.`);
        return fallback;
    };
    const lead = (key: string): number | null => {
        const text = query.get(key);
        if (text === null) return null;
        const minutes = parseLeadHours(text);
        if (minutes === null) issues.push(`${key} '${text}' is not a forecast hour. Use hours such as 6 or 6.5.`);
        return minutes;
    };
    const flag = (key: string, fallback: boolean): boolean => {
        const text = query.get(key);
        if (text === null) return fallback;
        if (text === '0' || text === '1') return text === '1';
        issues.push(`${key} '${text}' must be 0 or 1.`);
        return fallback;
    };

    const mode = choose<'image' | 'video'>('mode', 'image');
    const formatText = query.get('format');
    let format = defaultFormat(mode);
    if (formatText !== null) {
        if (formatFits(mode, formatText)) format = formatText;
        else issues.push(`Format '${formatText}' does not fit mode ${mode}. Use ${orList(formatsFor(mode) as readonly string[])}.`);
    }

    const sourceKind = query.get('src') ?? 'model';
    let source: ExportSettings['source'] = { kind: 'model', selection: defaultModelSelection() };
    if (sourceKind === 'model') {
        // `fh` is the image time here, not the viewer's lead; the map position keys do not apply.
        const viewerQuery = new URLSearchParams(query);
        for (const key of ['fh', 'lat', 'lon', 'zoom']) viewerQuery.delete(key);
        const parsed = parseModelSelection(viewerQuery);
        if (parsed.ok) {
            source = { kind: 'model', selection: parsed.selection };
            issues.push(...parsed.notes);
        } else issues.push(parsed.message);
    } else if (sourceKind === 'blend') {
        const blend = parseBlendSource(query);
        if (blend) source = blend;
        else issues.push("src=blend needs a readable blend and one weight per model in w (for example w=50,50). Copy the link from the studio's Copy automation link button.");
    } else if (sourceKind === 'active' || sourceKind === 'compare') {
        issues.push("src '" + sourceKind + "' is not available here: there is no Compare state on this page. Use model or blend.");
    } else issues.push(`Unknown src '${sourceKind}'. Use ${orList(enumValues('src'))}.`);

    const regionText = query.get('region');
    let region: ExportRegion = { kind: 'model-domain' };
    if (regionText === REGION_BOX) {
        const parts = (query.get('box') ?? '').split(',').map(Number);
        const [west, south, east, north] = parts;
        if (parts.length === 4 && parts.every(Number.isFinite) && south >= -90 && north <= 90 && south < north && Math.abs(west) <= 360 && Math.abs(east) <= 360) {
            region = { kind: 'box', bounds: parts as unknown as ExportBounds };
        } else issues.push("region=box needs box=west,south,east,north in degrees, with south below north and latitudes within 90 (for example box=-100,30,-90,40).");
    } else if (regionText !== null && regionText !== REGION_DOMAIN) {
        const preset = EXPORT_REGIONS.find(r => r.id === regionText);
        if (preset) region = { kind: 'preset', id: preset.id };
        else issues.push(`Unknown region '${regionText}'. Use ${orList(enumValues('region'))}.`);
    }

    const sizeId = choose('size', EXPORT_SIZES[0].id);
    const fps = Number(choose('fps', String(EXPORT_LIMITS.defaultFps)));
    const stormText = query.get('storm');
    if (stormText !== null && !STORM_PATTERN.test(stormText)) issues.push(`storm '${stormText}' is not a storm id such as 14l.`);

    const settings: ExportSettings = {
        mode, format, source,
        validMs: integer('t', Number.MIN_SAFE_INTEGER, null),
        range: { startMs: integer('from', Number.MIN_SAFE_INTEGER, null), endMs: integer('to', Number.MIN_SAFE_INTEGER, null), every: integer('every', 1, 1) ?? 1 },
        fps, region, sizeId,
    };
    return {
        settings,
        leads: { at: lead('fh'), from: lead('fhFrom'), to: lead('fhTo') },
        storm: stormText !== null && STORM_PATTERN.test(stormText) ? stormText : null,
        download: flag('download', false),
        autostart: flag('autostart', true),
        issues,
    };
}

/**
 * Settles the times a link leaves open once the run's steps are known: forecast hours become valid times, and an
 * image with no time takes the first published step. Returns the problem when a named hour or time is not a step.
 */
export function applyLeads(settings: ExportSettings, leads: AutomationLeads, steps: readonly ViewerStep[]): { settings: ExportSettings; error: string | null } {
    const published = steps.filter(step => step.published);
    const hours = (minutes: number) => `${Number((minutes / 60).toFixed(2))}`;
    if (settings.mode === 'image') {
        if (leads.at !== null) {
            const step = published.find(s => s.minutes === leads.at);
            return step ? { settings: { ...settings, validMs: step.validMs }, error: null } : { settings, error: `No published forecast step at hour ${hours(leads.at)}.` };
        }
        if (settings.validMs === null) return { settings: published.length ? { ...settings, validMs: published[0].validMs } : settings, error: null };
        if (!steps.some(s => s.validMs === settings.validMs)) return { settings, error: `No forecast step at ${new Date(settings.validMs).toISOString()}. t must be one of the run's valid times.` };
        return { settings, error: null };
    }
    let { startMs, endMs } = settings.range;
    if (leads.from !== null) {
        const from = leads.from;
        const step = published.find(s => s.minutes >= from);
        if (!step) return { settings, error: `No published forecast step at or after hour ${hours(from)}.` };
        startMs = step.validMs;
    }
    if (leads.to !== null) {
        const to = leads.to;
        const step = [...published].reverse().find(s => s.minutes <= to);
        if (!step) return { settings, error: `No published forecast step at or before hour ${hours(to)}.` };
        endMs = step.validMs;
    }
    return { settings: { ...settings, range: { ...settings.range, startMs, endMs } }, error: null };
}

/** The settings as an automation link's query (no leading `?`), or null for a source a link cannot carry (the active comparison). */
export function toAutomationQuery(settings: ExportSettings, { storm = null, download = true }: { storm?: string | null; download?: boolean } = {}): string | null {
    const { source } = settings;
    if (source.kind === 'active') return null;
    const params = new URLSearchParams();
    params.set('mode', settings.mode);
    if (settings.format !== defaultFormat(settings.mode)) params.set('format', settings.format);
    if (source.kind === 'model') {
        for (const [key, value] of selectionParams(source.selection)) params.set(key, value);
        if (storm) params.set('storm', storm);
    } else {
        params.set('src', 'blend');
        const nested = new URLSearchParams(serializeExportSettings(settings));
        for (const key of ['blend', 'w', 'norm']) { const value = nested.get(key); if (value !== null) params.set(key, value); }
    }
    if (settings.mode === 'image') {
        if (settings.validMs !== null) params.set('t', String(settings.validMs));
    } else {
        const { startMs, endMs, every } = settings.range;
        if (startMs !== null) params.set('from', String(startMs));
        if (endMs !== null) params.set('to', String(endMs));
        params.set('every', String(every));
        params.set('fps', String(settings.fps));
    }
    const { region } = settings;
    params.set('region', region.kind === 'preset' ? region.id : region.kind === 'box' ? REGION_BOX : REGION_DOMAIN);
    if (region.kind === 'box') params.set('box', region.bounds.join(','));
    params.set('size', settings.sizeId);
    if (download) params.set('download', '1');
    return params.toString();
}
