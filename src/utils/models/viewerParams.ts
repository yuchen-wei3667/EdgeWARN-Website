import { fieldsForModel, resolveModelFieldId } from '@edgewarn/web-utils/models';
import { memberIds, offeredProducts, parseThreshold, thresholdKey, type ExceedThreshold } from '@edgewarn/web-utils/models';
import { getDataset, VIEWER_MODEL_IDS, type EnsembleProduct, type ModelId } from '@edgewarn/web-utils/models';

/** The `/models` page state that lives in its URL. */
export interface ViewerState {
    model: ModelId;
    product: EnsembleProduct;
    /** `latest`, or a run's init time in ms. */
    run: 'latest' | number;
    field: string;
    /** Ensemble member (0 = control), for the `member` product. */
    member?: number;
    /** Exceedance threshold in stored units, for the `exceed` product. */
    threshold?: ExceedThreshold;
    /** Lead time in minutes, or null for the first published step. */
    leadMinutes: number | null;
    view: { lat: number; lon: number; zoom: number } | null;
}

type ViewerParams =
    | { ok: true; state: ViewerState; /** What was ignored or replaced, one sentence each, for a notice. */ notes: string[] }
    | { ok: false; message: string };

type Query = { get(name: string): string | null };

const MAX_ZOOM = 22;

/** The viewer's models as the person would name them, for an error line: `GFS (gfs), HRRR (hrrr)`. */
const availableText = (): string => VIEWER_MODEL_IDS.map((id) => `${getDataset(id).label} (${id})`).join(', ');

/** `2026102512` (UTC, YYYYMMDDHH) to ms; null when it is not a real hour. */
export function parseRunId(text: string): number | null {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(text);
    if (!m) return null;
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4]);
    return new Date(ms).getUTCHours() === +m[4] && new Date(ms).getUTCDate() === +m[3] ? ms : null;
}

export function formatRunId(initMs: number): string {
    const d = new Date(initMs);
    const p = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}`;
}

/**
 * A lead time as typed or linked: `24`, `24h`, `F24`, `F024`, `F+24h` (a `+` in a query string arrives as a space),
 * `6.25` for a quarter hour. Returns minutes, or null when it is not a non-negative number of hours.
 */
export function parseLeadHours(text: string): number | null {
    const m = /^F?[\s+]*(\d+(?:\.\d+)?)\s*h?$/i.exec(text.trim());
    if (!m) return null;
    const minutes = Math.round(Number(m[1]) * 60);
    return Number.isFinite(minutes) ? minutes : null;
}

/**
 * Read `model`, `product`, `run`, `field`, `fh`, `lat`, `lon` and `zoom`. An unknown or non-viewer model is an
 * error naming the ones there are. Anything else wrong is dropped with a note and the model's default stands,
 * so a stale link still opens.
 */
export function parseViewerParams(query: Query): ViewerParams {
    const notes: string[] = [];
    const modelText = query.get('model');
    const model = modelText === null ? VIEWER_MODEL_IDS[0] : VIEWER_MODEL_IDS.find((id) => id === modelText);
    if (!model) return { ok: false, message: `Unknown model "${modelText}". Available: ${availableText()}.` };
    const dataset = getDataset(model);

    let product: EnsembleProduct = dataset.ensembles[0];
    const productText = query.get('product');
    if (productText !== null) {
        const found = productText === 'nsprd' && dataset.products.some((p) => p.id === 'nsprd')
            ? 'nsprd'
            : offeredProducts(dataset).find((p) => p === productText);
        if (found) product = found; else notes.push(`${dataset.label} has no "${productText}" product.`);
    }

    let run: 'latest' | number = 'latest';
    const runText = query.get('run');
    if (runText !== null && runText !== 'latest') {
        const ms = parseRunId(runText);
        if (ms !== null && dataset.cycleHours.includes(new Date(ms).getUTCHours())) run = ms;
        else notes.push(`"${runText}" is not a ${dataset.label} run.`);
    }

    const spreadMode = query.get('spread');
    if (spreadMode !== null) {
        if (spreadMode === 'normalized' && product === 'sprd' && dataset.products.some((p) => p.id === 'nsprd')) product = 'nsprd';
        else if (spreadMode !== 'raw' || product !== 'sprd') notes.push(`"${spreadMode}" is not a spread mode for ${dataset.label}.`);
    }
    if (product === 'nsprd' && run !== 'latest') {
        const cycles = dataset.products.find((p) => p.id === 'nsprd')?.cycles;
        if (cycles && !cycles.includes(new Date(run).getUTCHours())) {
            notes.push(`Normalized spread is unavailable for this ${new Date(run).getUTCHours()} UTC cycle.`);
            product = 'sprd';
        }
    }

    let field = resolveModelFieldId(dataset.defaultField, model, product) ?? fieldsForModel(model, product)[0]?.id ?? dataset.defaultField;
    const fieldText = query.get('field');
    if (fieldText !== null) {
        const resolved = resolveModelFieldId(fieldText, model, product);
        if (resolved) field = resolved; else notes.push(`${dataset.label} has no field "${fieldText}".`);
    }

    let member: number | undefined;
    const memberText = query.get('member');
    if (memberText !== null) {
        const n = /^\d+$/.test(memberText) ? Number(memberText) : NaN;
        if (dataset.ensemble && memberIds(dataset.ensemble).includes(n)) member = n;
        else notes.push(dataset.ensemble ? `${dataset.label} has no member "${memberText}".` : `${dataset.label} is not an ensemble.`);
    }

    let threshold: ExceedThreshold | undefined;
    const thresholdText = query.get('threshold');
    if (thresholdText !== null) {
        threshold = parseThreshold(thresholdText) ?? undefined;
        if (!threshold) notes.push(`"${thresholdText}" is not a threshold; use gt35.5 or lt-5.`);
    }

    let leadMinutes: number | null = null;
    const fhText = query.get('fh');
    if (fhText !== null) {
        leadMinutes = parseLeadHours(fhText);
        if (leadMinutes === null) notes.push(`"${fhText}" is not a forecast hour.`);
    }

    let view: ViewerState['view'] = null;
    const [lat, lon, zoom] = ['lat', 'lon', 'zoom'].map((k) => (query.get(k) === null ? NaN : Number(query.get(k))));
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        view = { lat, lon, zoom: Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(0, zoom)) : 3 };
    } else if (query.get('lat') !== null || query.get('lon') !== null) notes.push('The map position in the link is not valid.');

    return { ok: true, state: {
        model, product, run, field, leadMinutes, view,
        ...(member !== undefined ? { member } : {}),
        ...(threshold ? { threshold } : {}),
    }, notes };
}

/** The query for a state, leaving out what is the default so links stay short. */
export function serializeViewerParams(state: ViewerState): URLSearchParams {
    const dataset = getDataset(state.model);
    const params = new URLSearchParams();
    params.set('model', state.model);
    const urlProduct = state.product === 'nsprd' ? 'sprd' : state.product;
    if (urlProduct !== dataset.ensembles[0]) params.set('product', urlProduct);
    if (state.product === 'nsprd') params.set('spread', 'normalized');
    if (state.run !== 'latest') params.set('run', formatRunId(state.run));
    if (state.field !== dataset.defaultField) params.set('field', state.field);
    // A member or threshold only means something to its own product; the others stay out of the link.
    if (state.member !== undefined && state.product === 'member') params.set('member', String(state.member));
    if (state.threshold && state.product === 'exceed') params.set('threshold', thresholdKey(state.threshold));
    if (state.leadMinutes !== null) params.set('fh', String(state.leadMinutes / 60));
    if (state.view) {
        params.set('lat', state.view.lat.toFixed(3));
        params.set('lon', state.view.lon.toFixed(3));
        params.set('zoom', state.view.zoom.toFixed(2));
    }
    return params;
}

/** A run as the pickers show it: `2026-11-02/12` (UTC date / cycle hour). */
export function formatRunStamp(initMs: number): string {
    const d = new Date(initMs);
    const p = (n: number, w = 2) => String(n).padStart(w, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}/${p(d.getUTCHours())}`;
}

/** A run as the pickers display it: `12Z · 2026-11-02` (cycle hour, then UTC date). */
export function formatRunDisplay(initMs: number): string {
    const stamp = formatRunStamp(initMs);
    return `${stamp.slice(11)}Z · ${stamp.slice(0, 10)}`;
}

/** A run as typed: `2026-11-02/12`, `2026-11-02 12z`, `2026110212`. Null when it is not a date and hour. */
export function parseRunStamp(text: string): number | null {
    const m = /^(\d{4})-?(\d{2})-?(\d{2})[/\s_T-]?(\d{2})\s*z?$/i.exec(text.trim());
    const ms = m ? parseRunId(m.slice(1, 5).join('')) : null;
    return ms !== null && formatRunId(ms) === m!.slice(1, 5).join('') ? ms : null;
}
