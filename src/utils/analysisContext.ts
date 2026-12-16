import { formatRunId, parseRunId } from './models/viewerParams.ts';

/**
 * What `/models`, `/sounding` and the map hand each other: a point, a model and a time. Its query form is
 * `/sounding?lat=35.208&lon=-97.407&model=hrrr&run=2026102906&valid=2026102912&sm=rm&cmp=gfs,rrfs&from=map&field=HRRR_SBCAPE`.
 * Like `parseViewerParams`, a bad parameter is dropped with a note and never thrown, so a stale link still opens.
 */

/**
 * Direction the storm moves FROM, meteorological degrees, and its speed.
 * @public
 */
export type StormMotion =
    | { kind: 'bunkers-right' } | { kind: 'bunkers-left' } | { kind: 'mean-wind' }
    | { kind: 'user'; dirDeg: number; speedMs: number };

/** @public */
export interface AnalysisContext {
    v: 1;
    /** As requested; consumers snap to a cell. */
    lat: number;
    lon: number;
    /** A registry id, but only text here: the consumer validates it and never trusts it. */
    model: string;
    /** `latest`, or a run's init time in ms. */
    run: 'latest' | number;
    /** Valid time in ms; null is the run's first step. */
    validMs: number | null;
    /** The `/models` field it came from, for the way back. */
    field?: string;
    stormMotion?: StormMotion;
    /** Up to `MAX_COMPARE` more model ids. */
    compare?: string[];
    from?: 'models' | 'map';
}

type Query = { get(name: string): string | null };

const MAX_COMPARE = 3;
const MAX_STORM_SPEED_MS = 100;
const FULL_CIRCLE_DEG = 360;
const MODEL_ID = /^[a-z0-9-]{1,40}$/;
const FIELD_ID = /^[A-Za-z0-9_.-]{1,64}$/;
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const STORM_MOTION_CODES = { rm: 'bunkers-right', lm: 'bunkers-left', mw: 'mean-wind' } as const;
const FROM_VALUES: readonly NonNullable<AnalysisContext['from']>[] = ['models', 'map'];

/** `YYYYMMDDHH` or `YYYYMMDDHHmm` (UTC) to ms; null when it is not a real time. */
function parseValidTime(text: string): number | null {
    const m = /^(\d{10})(\d{2})?$/.exec(text);
    if (!m) return null;
    const hourMs = parseRunId(m[1]);
    if (hourMs === null) return null;
    const minutes = m[2] === undefined ? 0 : Number(m[2]);
    return minutes < MINUTES_PER_HOUR ? hourMs + minutes * MS_PER_MINUTE : null;
}

function formatValidTime(ms: number): string {
    const minutes = new Date(ms).getUTCMinutes();
    return formatRunId(ms) + (minutes ? String(minutes).padStart(2, '0') : '');
}

/** `rm`, `lm`, `mw` or `direction/speed` (degrees, m/s). */
function parseStormMotion(text: string): StormMotion | null {
    if (text in STORM_MOTION_CODES) return { kind: STORM_MOTION_CODES[text as keyof typeof STORM_MOTION_CODES] };
    const m = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(text);
    if (!m) return null;
    const dirDeg = Number(m[1]);
    const speedMs = Number(m[2]);
    return dirDeg <= FULL_CIRCLE_DEG && speedMs <= MAX_STORM_SPEED_MS ? { kind: 'user', dirDeg: dirDeg % FULL_CIRCLE_DEG, speedMs } : null;
}

function stormMotionCode(motion: StormMotion): string {
    switch (motion.kind) {
        case 'bunkers-right': return 'rm';
        case 'bunkers-left': return 'lm';
        case 'mean-wind': return 'mw';
        case 'user': return `${+motion.dirDeg.toFixed(1)}/${+motion.speedMs.toFixed(1)}`;
    }
}

/** The point is required: without a usable `lat`, `lon` and `model` there is no context and the notes say why. */
export function parseAnalysisContext(query: Query): { ctx: AnalysisContext | null; notes: string[] } {
    const notes: string[] = [];

    const coordinate = (name: 'lat' | 'lon', limit: number): number | null => {
        const text = query.get(name);
        const value = text === null || text.trim() === '' ? NaN : Number(text);
        if (!Number.isFinite(value)) {
            notes.push(text === null ? `The link has no ${name}.` : `"${text}" is not a ${name}.`);
            return null;
        }
        const clamped = Math.min(limit, Math.max(-limit, value));
        if (clamped !== value) notes.push(`The ${name} ${text} is outside the map and was moved to ${clamped}.`);
        return clamped;
    };
    const lat = coordinate('lat', 90);
    const lon = coordinate('lon', 180);

    const modelText = query.get('model')?.trim().toLowerCase() ?? null;
    if (modelText === null || !MODEL_ID.test(modelText)) notes.push(modelText === null ? 'The link names no model.' : `"${modelText}" is not a model id.`);
    if (lat === null || lon === null || modelText === null || !MODEL_ID.test(modelText)) return { ctx: null, notes };

    let run: AnalysisContext['run'] = 'latest';
    const runText = query.get('run');
    if (runText !== null && runText !== 'latest') {
        const ms = parseRunId(runText);
        if (ms !== null) run = ms; else notes.push(`"${runText}" is not a run time.`);
    }

    let validMs: number | null = null;
    const validText = query.get('valid');
    if (validText !== null) {
        validMs = parseValidTime(validText);
        if (validMs === null) notes.push(`"${validText}" is not a valid time; use YYYYMMDDHH.`);
    }

    const ctx: AnalysisContext = { v: 1, lat, lon, model: modelText, run, validMs };

    const fieldText = query.get('field');
    if (fieldText !== null) {
        if (FIELD_ID.test(fieldText)) ctx.field = fieldText; else notes.push(`"${fieldText}" is not a field id.`);
    }

    const motionText = query.get('sm');
    if (motionText !== null) {
        const motion = parseStormMotion(motionText);
        if (motion) ctx.stormMotion = motion; else notes.push(`"${motionText}" is not a storm motion; use rm, lm, mw or direction/speed.`);
    }

    const compareText = query.get('cmp');
    if (compareText !== null) {
        const ids: string[] = [];
        for (const part of compareText.split(',')) {
            const id = part.trim().toLowerCase();
            if (!MODEL_ID.test(id)) notes.push(`"${part}" is not a model id to compare.`);
            else if (id !== modelText && !ids.includes(id)) ids.push(id);
        }
        if (ids.length > MAX_COMPARE) notes.push(`Only ${MAX_COMPARE} models can be compared; the rest were left out.`);
        if (ids.length) ctx.compare = ids.slice(0, MAX_COMPARE);
    }

    const fromText = query.get('from');
    if (fromText !== null) {
        const from = FROM_VALUES.find((v) => v === fromText);
        if (from) ctx.from = from; else notes.push(`"${fromText}" is not a place a link comes from.`);
    }

    return { ctx, notes };
}

/** The query for a context, leaving out what is the default so links stay short. */
export function analysisContextParams(ctx: AnalysisContext): URLSearchParams {
    const params = new URLSearchParams();
    params.set('lat', ctx.lat.toFixed(3));
    params.set('lon', ctx.lon.toFixed(3));
    params.set('model', ctx.model);
    if (ctx.run !== 'latest') params.set('run', formatRunId(ctx.run));
    if (ctx.validMs !== null) params.set('valid', formatValidTime(ctx.validMs));
    if (ctx.stormMotion) params.set('sm', stormMotionCode(ctx.stormMotion));
    if (ctx.compare?.length) params.set('cmp', ctx.compare.join(','));
    if (ctx.from) params.set('from', ctx.from);
    if (ctx.field) params.set('field', ctx.field);
    return params;
}
