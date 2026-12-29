/**
 * The volumes of a TDWR, from its Level III products. A volume lasts six minutes and opens with the long-range sweep
 * (`TZL`), whose key time is the volume's id. The other sweeps have one product each: reflectivity `TZ0` to `TZ2` and
 * velocity `TV0` to `TV2`. In clear air they all carry the volume's time. In hazardous weather each has its own: the
 * lowest tilt comes about once a minute and the higher ones twice a volume, so a volume lists every sweep of every tilt.
 */
import { parseLevel3Header } from '@edgewarn/web-utils/nexrad';
import { fillGaps, level3Key, level3ObjectUrl, listLevel3ProductDay, NEXRAD_LIMITS, usesLevel3 } from '@edgewarn/web-utils/nexrad/feed';
import type { NexradListingOptions, NexradVolume } from '@edgewarn/web-utils/nexrad/feed';
import { msToTimestamp, timestampToMs } from '@edgewarn/web-utils/time';
import { NEXRAD_LEVEL3_PROBE_BYTES, TDWR_PAIRED_SWEEP_MS } from '../../config/nexrad.ts';
import { ExpiringMap } from '../helpers/expiringMap.ts';
import { ARCHIVE_LEAD_MS, windowDays } from './archiveVolumes.ts';
import type { NexradVolumeVcp } from './scans.ts';
import { TDWR_LONG_RANGE_MOMENT } from './tdwr.ts';

interface TdwrTilt {
    angle: number;
    /** The digit of its products: `TZ1` and `TV1` for 1. Two tilts share digit 2 at the sites that scan both. */
    digit: number;
    /** Start of each of its sweeps in the volume, oldest first; the time in their product keys. */
    sweeps: string[];
}

interface TdwrVolume extends NexradVolume {
    /** The station's tilts, lowest first: the same ones in every volume, with no sweeps where it did not scan one. */
    tilts: TdwrTilt[];
}

export const isTdwrVolume = (volume: NexradVolume): volume is TdwrVolume => 'tilts' in volume;

/** Whether the frame of `moment` is read from Level III. Every TDWR moment is, the long-range one included. */
export const readsLevel3 = (volume: NexradVolume, moment: string): boolean => isTdwrVolume(volume) || usesLevel3(volume, moment);

const VOLUME_PRODUCT = 'TZL';
/** Both moments of a sweep are published together, so listing reflectivity finds the velocity too. */
const SWEEP_PRODUCTS = ['TZ0', 'TZ1', 'TZ2'] as const;
const PRODUCT_PREFIX: Readonly<Record<string, string>> = { REF: 'TZ', VEL: 'TV' };

interface TdwrSweeps {
    elevationId: number;
    product: string;
    sweeps: readonly string[];
}

/** The sweeps of `moment` at the tilt nearest `angle` in one volume, and the product that holds them. */
export function tdwrSweepsOf(volume: TdwrVolume, moment: string, angle: number): TdwrSweeps | null {
    if (moment === TDWR_LONG_RANGE_MOMENT) return { elevationId: 0, product: VOLUME_PRODUCT, sweeps: [volume.id] };
    const prefix = PRODUCT_PREFIX[moment];
    if (!prefix || !volume.tilts.length) return null;
    const distance = (tilt: TdwrTilt) => Math.abs(tilt.angle - angle);
    const elevationId = volume.tilts.reduce((best, tilt, id) => (distance(tilt) < distance(volume.tilts[best]) - 1e-9 ? id : best), 0);
    const { digit, sweeps } = volume.tilts[elevationId];
    return { elevationId, product: `${prefix}${digit}`, sweeps };
}

/** Each volume's elevations, in the terms of the station card. */
export function tdwrVcps(volumes: readonly NexradVolume[]): Record<string, NexradVolumeVcp> {
    return Object.fromEntries(volumes.filter(isTdwrVolume).map((volume) => [volume.id, {
        vcp: 0,
        elevations: volume.tilts.map(({ angle }, id) => ({
            id, nominalAngle: angle, paired: false, cuts: [id + 1],
            moments: id === 0 ? ['REF', 'VEL', TDWR_LONG_RANGE_MOMENT] : ['REF', 'VEL'],
        })),
    }]));
}

/**
 * Some sites scan two tilts under the third product, the higher one 13 s after the lower. The keys do not say which is
 * which, so the gap does: checked against the headers of a day of files at five sites, without one exception.
 */
export function splitThirdTilt(times: readonly string[]): { lower: string[]; upper: string[] } {
    const lower: string[] = [];
    const upper: string[] = [];
    times.forEach((time, i) => {
        const gap = i ? (timestampToMs(time) ?? 0) - (timestampToMs(times[i - 1]) ?? 0) : Infinity;
        (gap <= TDWR_PAIRED_SWEEP_MS ? upper : lower).push(time);
    });
    return { lower, upper };
}

/** Tilt angles by product key: a published product never changes. */
const angles = new ExpiringMap<string, number>();

async function readAngle(site: string, product: string, time: string, opts: NexradListingOptions): Promise<number> {
    const key = level3Key(site, product, time);
    const held = angles.get(key);
    if (held !== undefined) return held;
    const response = await (opts.fetcher ?? globalThis.fetch)(level3ObjectUrl(key, opts.level3Url), {
        signal: opts.signal, headers: { Range: `bytes=0-${NEXRAD_LEVEL3_PROBE_BYTES - 1}` },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const header = parseLevel3Header(new Uint8Array(await response.arrayBuffer()));
    if (!header) throw new Error(`${key} is not a radial product`);
    angles.set(key, header.elevation);
    return header.elevation;
}

/** Key times on some UTC days: the volume starts, then the sweeps of each product. */
type Listing = [starts: string[], ...sweeps: string[][]];

async function listDays(site: string, days: readonly Date[], opts: NexradListingOptions): Promise<Listing> {
    return Promise.all([VOLUME_PRODUCT, ...SWEEP_PRODUCTS].map(async (product) =>
        (await Promise.all(days.map((day) => listLevel3ProductDay(site, product, day, opts)))).flat().map((file) => msToTimestamp(file.timeMs)),
    )) as Promise<Listing>;
}

/** Volumes from their starts and the sweeps inside them. A tilt's angle is read from the header of its newest sweep. */
async function assemble(site: string, starts: readonly string[], sweeps: readonly string[][], opts: NexradListingOptions): Promise<NexradVolume[]> {
    if (!starts.length) return [];
    const [low, middle, third] = sweeps.map((times) => times.filter((time) => time >= starts[0]));
    const { lower, upper } = splitThirdTilt(third);
    const scanned = [{ digit: 0, times: low }, { digit: 1, times: middle }, { digit: 2, times: lower }, { digit: 2, times: upper }]
        .filter(({ times }) => times.length);
    const tilts = await Promise.all(scanned.map(async ({ digit, times }) => (
        { digit, times, angle: await readAngle(site, SWEEP_PRODUCTS[digit], times[times.length - 1], opts) }
    )));
    const volumes = starts.map((id, i): TdwrVolume => {
        const next = starts[i + 1];
        const inside = (time: string) => time >= id && (next === undefined || time < next);
        return {
            id, source: 'level3', complete: true,
            tilts: tilts.map(({ digit, times, angle }) => ({ digit, angle, sweeps: times.filter(inside) })),
        };
    });
    return fillGaps(volumes, opts.limits);
}

/** The newest `count` volumes of a TDWR, oldest first, with `missing` ones where there is a gap. */
export async function listTdwrVolumes(site: string, now: Date, count: number, opts: NexradListingOptions = {}): Promise<NexradVolume[]> {
    let [starts, ...sweeps] = await listDays(site, [now], opts);
    const maxDays = opts.limits?.maxArchiveDays ?? NEXRAD_LIMITS.maxArchiveDays;
    for (let back = 1; back < maxDays && starts.length < count; back++) {
        const [earlier, ...before] = await listDays(site, [new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back))], opts);
        starts = [...earlier, ...starts];
        sweeps = sweeps.map((times, i) => [...before[i], ...times]);
    }
    return (await assemble(site, starts.slice(-count), sweeps, opts)).slice(-count);
}

/** The volumes of a TDWR in a past window (archive mode), oldest first. */
export async function listTdwrWindow(site: string, fromMs: number, toMs: number, opts: NexradListingOptions = {}): Promise<NexradVolume[]> {
    const first = msToTimestamp(fromMs - ARCHIVE_LEAD_MS);
    const last = msToTimestamp(toMs);
    const [starts, ...sweeps] = (await listDays(site, windowDays(fromMs, toMs), opts)).map((times) => times.filter((time) => time >= first && time <= last));
    return assemble(site, starts, sweeps, opts);
}
