import { formatRunId, parseRunId } from '@/utils/models/viewerParams';
import { DEFAULT_ARCHIVE_HOURS, isArchiveHours, type ArchiveHours } from '../archive/archiveModel.ts';
import { STORM_MOTION_MAX_KNOTS, type StormMotion } from '../../../utils/nexrad/velocity.ts';

/**
 * The interactive map's URL contract: the only place that names its query parameters.
 * Parsing never throws; a value that cannot be used is dropped with a note and the default stands,
 * so an old link still opens. See `README.md` in this folder for the parameter table.
 */

type Query = { get(name: string): string | null };

export interface MapUrlView { lat: number; lon: number; zoom: number }

export interface MapUrlNexrad {
    site: string;
    product: string | null;
    angle: number | null;
    /** Velocity is shown as measured, with dealiasing off. */
    raw?: boolean;
    /** The storm motion set by hand for storm-relative velocity. */
    motion?: StormMotion;
}

export interface MapUrlState {
    view: MapUrlView | null;
    /** The overlays the link asks for; null when the link says nothing about them. */
    overlays: { absolute: boolean; on: ReadonlySet<string> } | null;
    /** Legacy `layers=radar`: show MRMS radar only. */
    radarOnly: boolean;
    /** The one visible MRMS product, or `none`; null when the link says nothing. */
    mrms: string | null;
    goes: string | null;
    goesSatellite: string | null;
    goesSector: string | null;
    /** Raw `model`, `modelDataset` and `field`, checked by `parseModelParams` when applied. */
    model: string | null;
    modelDataset: string | null;
    field: string | null;
    run: 'latest' | number | null;
    product: string | null;
    nexrad: MapUrlNexrad | null;
    /** The cursor's `YYYYMMDD-HHMMSS`; absent means the newest frame. */
    time: string | null;
    /** Archive mode: the window's centre and its hours; null on a live map. */
    archive: MapUrlArchive | null;
    alertId: string | null;
    focusCell: string | null;
}

export interface MapUrlArchive { center: string; hours: ArchiveHours }

/** Overlay tokens and whether each is on in a fresh map. Order is the order they are written. */
const OVERLAYS: ReadonlyArray<readonly [token: string, on: boolean]> = [
    ['cells', true], ['stormprob', false], ['mcd', true], ['mpd', true], ['nws', true],
    ['spc1', false], ['spc2', false], ['spc3', false], ['spc4', false],
    ['spc5', false], ['spc6', false], ['spc7', false], ['spc8', false],
    ['spc-reports', false], ['cocorahs', false], ['lsr', false], ['wpc', false],
    ['ero1', false], ['ero2', false], ['ero3', false], ['ero4', false], ['ero5', false],
    ['tc', false], ['wssi1', false], ['wssi2', false], ['wssi3', false],
    ['nohrsc-depth', false], ['nohrsc-swe', false], ['sst', false], ['gauges', false], ['rivers', false],
    ['isobars', false], ['barbs', false], ['plots', false], ['reports', false], ['replay', false], ['lightning', false],
];

export const OVERLAY_TOKENS: readonly string[] = OVERLAYS.map(([token]) => token);
const KNOWN = new Set(OVERLAY_TOKENS);
export const DEFAULT_OVERLAYS: ReadonlySet<string> = new Set(OVERLAYS.filter(([, on]) => on).map(([token]) => token));

/** Tokens older links use, and what they mean now. `alerts` and `radar` are handled apart. */
const LEGACY: Readonly<Record<string, string>> = { spc: 'spc1', 'wpc-ero': 'ero1', 'wpc-winter': 'wssi1', metar: 'plots' };

/** The contract version written with an absolute `layers`; a link without it keeps the additive meaning. */
const CONTRACT = '1';
const NO_MRMS = 'none';

/** Every query key this contract owns. A write replaces these and leaves any other key alone. */
export const MAP_URL_KEYS: readonly string[] = [
    'lat', 'lon', 'zoom', 'v', 'layers', 'mrms', 'goes', 'sat', 'sector', 'model', 'modelDataset', 'field', 'run', 'product',
    'radar', 'rp', 'ra', 'rd', 'rm', 't', 'archive', 'aw', 'alertId', 'id', 'focusCell',
];

const MOTION = /^(\d{1,3}(?:\.\d+)?),(\d{1,3}(?:\.\d+)?)$/;
const TIMESTAMP = /^\d{8}-\d{6}$/;
const SITE = /^[A-Za-z0-9]{4}$/;
const MAX_ZOOM = 22;

const text = (query: Query, name: string): string | null => {
    const value = query.get(name)?.trim();
    return value ? value : null;
};

const number = (query: Query, name: string): number | null => {
    const raw = text(query, name);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
};

/** `rm=225,35`: a storm moving from 225 degrees at 35 knots. */
function stormMotion(query: Query): StormMotion | null {
    const match = MOTION.exec(text(query, 'rm') ?? '');
    if (!match) return null;
    const [fromDeg, knots] = [Number(match[1]), Number(match[2])];
    return fromDeg <= 360 && knots <= STORM_MOTION_MAX_KNOTS ? { fromDeg: fromDeg % 360, knots } : null;
}

/** Round for the URL without trailing zeros: `40.7128`, not `40.712800`. */
const round = (value: number, places: number): string => String(Number(value.toFixed(places)));

/**
 * A camera as the URL would write it. Two cameras with the same key are the same view to a link, so a `moveend`
 * that leaves the key as it was (the map's own `resize()` on load, a drawer opening) is not a move.
 */
export function urlViewKey(view: MapUrlView): string {
    return `${round(view.lat, 4)},${round(view.lon, 4)},${round(view.zoom, 2)}`;
}

export function parseMapUrl(query: Query): { state: MapUrlState; notes: string[] } {
    const notes: string[] = [];

    const lat = number(query, 'lat');
    const lon = number(query, 'lon');
    const zoom = number(query, 'zoom');
    let view: MapUrlView | null = null;
    if (lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        view = { lat, lon, zoom: zoom === null ? 8 : Math.min(MAX_ZOOM, Math.max(0, zoom)) };
    } else if (lat !== null || lon !== null) notes.push('The map position in the link is not valid.');

    let overlays: MapUrlState['overlays'] = null;
    let radarOnly = false;
    const layersText = query.get('layers');
    if (layersText !== null) {
        const absolute = query.get('v') === CONTRACT;
        const on = new Set<string>();
        for (const raw of layersText.split(',')) {
            const token = raw.trim();
            if (!token) continue;
            if (token === 'radar') { radarOnly = true; continue; }
            if (token === 'alerts') continue;
            const resolved = LEGACY[token] ?? token;
            if (KNOWN.has(resolved)) on.add(resolved); else notes.push(`Unknown layer "${token}".`);
        }
        overlays = { absolute, on };
    }

    const runText = text(query, 'run');
    let run: MapUrlState['run'] = null;
    if (runText === 'latest') run = 'latest';
    else if (runText !== null) {
        run = parseRunId(runText);
        if (run === null) notes.push(`Model run "${runText}" is not a run time.`);
    }

    const siteText = text(query, 'radar');
    let nexrad: MapUrlNexrad | null = null;
    if (siteText !== null) {
        if (SITE.test(siteText)) {
            const motion = stormMotion(query);
            if (text(query, 'rm') !== null && !motion) notes.push(`Storm motion "${text(query, 'rm')}" is not a direction and a speed.`);
            nexrad = {
                site: siteText.toUpperCase(), product: text(query, 'rp'), angle: number(query, 'ra'),
                ...(text(query, 'rd') === '0' ? { raw: true } : {}), ...(motion ? { motion } : {}),
            };
        } else notes.push(`Radar station "${siteText}" is not a station id.`);
    }

    const timeText = text(query, 't');
    if (timeText !== null && !TIMESTAMP.test(timeText)) notes.push(`Time "${timeText}" is not a frame time.`);

    const archiveText = text(query, 'archive');
    const hoursValue = number(query, 'aw');
    let archive: MapUrlArchive | null = null;
    if (archiveText !== null) {
        if (!TIMESTAMP.test(archiveText)) notes.push(`Archive time "${archiveText}" is not a frame time.`);
        else {
            const hours = hoursValue !== null && isArchiveHours(hoursValue) ? hoursValue : DEFAULT_ARCHIVE_HOURS;
            if (hoursValue !== null && hours !== hoursValue) notes.push(`Archive window "${hoursValue}" h is not one of the offered lengths.`);
            archive = { center: archiveText, hours };
        }
    }

    return {
        state: {
            view,
            overlays,
            radarOnly,
            mrms: text(query, 'mrms'),
            goes: text(query, 'goes'),
            goesSatellite: text(query, 'sat'),
            goesSector: text(query, 'sector'),
            model: text(query, 'model'),
            modelDataset: text(query, 'modelDataset'),
            field: text(query, 'field'),
            run,
            product: text(query, 'product'),
            nexrad,
            time: timeText !== null && TIMESTAMP.test(timeText) ? timeText : null,
            archive,
            alertId: text(query, 'alertId') ?? text(query, 'id'),
            focusCell: text(query, 'focusCell'),
        },
        notes,
    };
}

/** What the map is showing, in the terms of the URL. `null` means "nothing to say", so the key is left out. */
export interface MapUrlSnapshot {
    view: MapUrlView | null;
    on: ReadonlySet<string>;
    /** The visible MRMS product, or null for none. */
    mrms: string | null;
    defaultMrms: string;
    goes: string | null;
    goesSatellite: string;
    defaultGoesSatellite: string;
    goesSector: string | null;
    defaultGoesSector: string;
    /** The dataset and field when a field is on or the dataset is not the default; null otherwise. */
    model: { dataset: string; field: string | null } | null;
    run: number | null;
    product: string | null;
    nexrad: MapUrlNexrad | null;
    time: string | null;
    archive: MapUrlArchive | null;
    alertId: string | null;
    focusCell: string | null;
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((value) => b.has(value));

/** The URL's own keys for a snapshot. Defaults are left out, so the default view has no query. */
export function serializeMapUrl(snapshot: MapUrlSnapshot): URLSearchParams {
    const query = new URLSearchParams();
    if (snapshot.view) {
        query.set('lat', round(snapshot.view.lat, 4));
        query.set('lon', round(snapshot.view.lon, 4));
        query.set('zoom', round(snapshot.view.zoom, 2));
    }
    if (!sameSet(snapshot.on, DEFAULT_OVERLAYS)) {
        query.set('v', CONTRACT);
        query.set('layers', OVERLAY_TOKENS.filter((token) => snapshot.on.has(token)).join(','));
    }
    if (snapshot.mrms !== snapshot.defaultMrms) query.set('mrms', snapshot.mrms ?? NO_MRMS);
    if (snapshot.goes) {
        query.set('goes', snapshot.goes);
        if (snapshot.goesSatellite !== snapshot.defaultGoesSatellite) query.set('sat', snapshot.goesSatellite);
        if (snapshot.goesSector && snapshot.goesSector !== snapshot.defaultGoesSector) query.set('sector', snapshot.goesSector);
    }
    if (snapshot.model) {
        query.set('model', snapshot.model.dataset);
        if (snapshot.model.field) query.set('field', snapshot.model.field);
        if (snapshot.run !== null) query.set('run', formatRunId(snapshot.run));
        if (snapshot.product && snapshot.product !== 'mean') query.set('product', snapshot.product);
    }
    if (snapshot.nexrad) {
        query.set('radar', snapshot.nexrad.site);
        if (snapshot.nexrad.product && snapshot.nexrad.product !== 'DBZH') query.set('rp', snapshot.nexrad.product);
        if (snapshot.nexrad.angle !== null && snapshot.nexrad.angle !== 0.5) query.set('ra', round(snapshot.nexrad.angle, 2));
        if (snapshot.nexrad.raw) query.set('rd', '0');
        if (snapshot.nexrad.motion) query.set('rm', `${round(snapshot.nexrad.motion.fromDeg, 0)},${round(snapshot.nexrad.motion.knots, 1)}`);
    }
    if (snapshot.time) query.set('t', snapshot.time);
    if (snapshot.archive) {
        query.set('archive', snapshot.archive.center);
        if (snapshot.archive.hours !== DEFAULT_ARCHIVE_HOURS) query.set('aw', String(snapshot.archive.hours));
    }
    if (snapshot.alertId) query.set('alertId', snapshot.alertId);
    if (snapshot.focusCell) query.set('focusCell', snapshot.focusCell);
    return query;
}

/** `current` with this contract's keys replaced by `written`; keys it does not own stay. */
export function mergeMapUrl(current: string, written: URLSearchParams): URLSearchParams {
    const merged = new URLSearchParams(current);
    for (const key of MAP_URL_KEYS) merged.delete(key);
    written.forEach((value, key) => merged.append(key, value));
    return merged;
}

export { NO_MRMS };
