/**
 * The NWS storm track of a station: the average motion of the storms its radar is tracking. The radar's own
 * storm-relative velocity product (code 56) carries it in its header, so 256 bytes are read and the image is not.
 */
import { NEXRAD_LEVEL3_PROBE_BYTES, NEXRAD_STORM_MOTION_PRODUCT } from '../../config/nexrad.ts';
import { level3Key, level3ObjectUrl } from '@edgewarn/web-utils/nexrad/feed';
import { ExpiringMap } from '../helpers/expiringMap.ts';
import type { StormMotion } from './velocity.ts';

export interface StormTrack {
    /** Start of the volume the track comes from, `YYYYMMDD-HHMMSS`. */
    volumeId: string;
    /** Null when the radar is tracking no storms. */
    motion: StormMotion | null;
}

const PRODUCT_CODE = 56;
/** Halfwords of the message (ICD 2620001 table V): storm speed and direction, in tenths of a knot and of a degree. */
const SPEED_HALFWORD = 51;
const DIRECTION_HALFWORD = 52;
const TENTHS = 10;
const MAX_KNOTS = 200;
const FULL_CIRCLE = 360;

/** The motion in a storm-relative product's header. `undefined` when the bytes are not that product. */
export function parseStormMotion(bytes: Uint8Array): StormMotion | null | undefined {
    // The message starts after a WMO header of two lines, each ending CR CR LF, when the file has one.
    let start = 0;
    if (bytes[0] >= 0x20) {
        for (let i = 2, lines = 0; i < bytes.length && lines < 2; i++) {
            if (bytes[i] === 10 && bytes[i - 1] === 13 && bytes[i - 2] === 13) { start = i + 1; lines++; }
        }
    }
    if (bytes.length < start + 2 * DIRECTION_HALFWORD) return undefined;
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.byteLength - start);
    const halfword = (n: number) => view.getInt16(2 * (n - 1));
    if (halfword(1) !== PRODUCT_CODE) return undefined;
    const knots = halfword(SPEED_HALFWORD) / TENTHS;
    const fromDeg = halfword(DIRECTION_HALFWORD) / TENTHS;
    if (knots < 0 || knots > MAX_KNOTS || fromDeg < 0 || fromDeg > FULL_CIRCLE) return undefined;
    return knots > 0 ? { fromDeg: fromDeg % FULL_CIRCLE, knots } : null;
}

/** Tracks by object key: a published product never changes. */
const CACHE_LIMIT = 200;
const cache = new ExpiringMap<string, StormTrack>();

/** The track of the first of `volumeIds` (newest first) that has one published. Null when none has. */
export async function readStormTrack(
    site: string, volumeIds: readonly string[], { signal, fetcher = globalThis.fetch }: { signal?: AbortSignal; fetcher?: typeof fetch } = {},
): Promise<StormTrack | null> {
    for (const volumeId of volumeIds) {
        const key = level3Key(site, NEXRAD_STORM_MOTION_PRODUCT, volumeId);
        const held = cache.get(key);
        if (held) return held;
        const response = await fetcher(level3ObjectUrl(key), { signal, headers: { Range: `bytes=0-${NEXRAD_LEVEL3_PROBE_BYTES - 1}` } });
        if (response.status === 404 || response.status === 403) continue;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const motion = parseStormMotion(new Uint8Array(await response.arrayBuffer()));
        if (motion === undefined) continue;
        const track = { volumeId, motion };
        if (cache.size >= CACHE_LIMIT) cache.clear();
        cache.set(key, track);
        return track;
    }
    return null;
}
