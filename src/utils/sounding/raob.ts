import { raobTimestamp } from '@edgewarn/web-utils/met';

const RAOB_SOUNDING_PATH = '/sounding/raob';

/** The page that draws one station's launch. */
export const raobSoundingHref = (stationId: string, ms: number): string =>
    `${RAOB_SOUNDING_PATH}?station=${encodeURIComponent(stationId)}&t=${raobTimestamp(ms)}`;

/** The station and launch time a `raobSoundingHref` carries, or null when either is missing or malformed. */
export function parseRaobSoundingParams(params: URLSearchParams): { stationId: string; ms: number } | null {
    const stationId = params.get('station');
    const stamp = /^(\d{4})(\d{2})(\d{2})(\d{2})00$/.exec(params.get('t') ?? '');
    if (!stationId || !/^_?[A-Z0-9]{3,4}$/.test(stationId) || !stamp) return null;
    const [, year, month, day, hour] = stamp.map(Number);
    const ms = Date.UTC(year, month - 1, day, hour);
    return Number.isFinite(ms) && hour < 24 ? { stationId, ms } : null;
}
