import { ExpiringMap } from '../../helpers/expiringMap.ts';
/**
 * Jobs on a finished volume's Level III products. A volume is a file per moment and tilt (`TLX_N1G_2026_10_20_00_09_35`),
 * so a job first reads the 256-byte headers of the candidates to learn the tilt angles, then downloads the one file
 * it wants. The tilts are named N0 to N3 by position, not by angle, which is why the angles have to be read.
 *
 * SAILS scans the lowest tilt again during the volume; each extra scan publishes N0 products under its own start time
 * (`TLX_N0B_2026_10_20_00_10_59` inside the volume of 00:09:35). A job for one of them names that key in `source.scan`.
 */
import { NEXRAD_LEVEL3_PROBE_BYTES, NEXRAD_LEVEL3_PRODUCT_LAG_MS, NEXRAD_LEVEL3_TILTS, NEXRAD_LEVEL3_URL } from '../../../config/nexrad.ts';
import { level3Key, level3ObjectUrl } from '@edgewarn/web-utils/nexrad/feed';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { transferListOf } from '../protocol.ts';
import type { ElevationSummary, NexradJob, NexradWorkerMessage } from '../protocol.ts';
import { deriveVelocity } from '../velocityCuts.ts';
import { decodeLevel3Radial, parseLevel3Header, LEVEL3_PRODUCT_LETTER } from '@edgewarn/web-utils/nexrad';
import type { Level3Header } from '@edgewarn/web-utils/nexrad';

interface Level3JobDeps {
    fetcher?: typeof fetch;
    signal: AbortSignal;
    post: (message: NexradWorkerMessage, transfer?: ArrayBuffer[]) => void;
    level3Url?: string;
}

interface Level3Tilt {
    moment: string;
    product: string;
    header: Level3Header;
    /** When the product's cut started, ms since epoch. */
    startMs: number;
}

const MOMENT_ORDER = Object.keys(LEVEL3_PRODUCT_LETTER);
/** Headers by object key. A published product never changes; a missing one is not remembered, it may appear later. */
const HEADER_CACHE_LIMIT = 4000;
const headers = new ExpiringMap<string, { header: Level3Header; startMs: number }>();
const MS_PER_DAY = 86_400_000;

/**
 * When the product's cut started. The lowest tilt's "volume scan" time is its own start (the volume start for the first
 * scan, the extra scan's start under SAILS). Higher tilts only carry the volume start, so theirs comes from the
 * generation time (halfwords 24 to 26 of the message, ICD 2620001 table V) less the usual lag.
 */
function scanStartOf(bytes: Uint8Array, header: Level3Header, lowestTilt: boolean): number {
    if (lowestTilt) return header.volumeStartMs;
    const view = new DataView(bytes.buffer, bytes.byteOffset + header.messageStart);
    const generatedMs = (view.getUint16(2 * 23) - 1) * MS_PER_DAY + view.getUint32(2 * 24) * 1000;
    return Math.max(header.volumeStartMs, generatedMs - NEXRAD_LEVEL3_PRODUCT_LAG_MS);
}

/** `keyTime` is the volume id, or a SAILS scan's own start. */
async function readTilt(site: string, moment: string, product: string, keyTime: string, deps: Level3JobDeps): Promise<Level3Tilt | null> {
    const key = level3Key(site, product, keyTime);
    const held = headers.get(key);
    if (held) return { moment, product, ...held };
    const fetcher = deps.fetcher ?? globalThis.fetch;
    const response = await fetcher(level3ObjectUrl(key, deps.level3Url ?? NEXRAD_LEVEL3_URL), {
        signal: deps.signal, headers: { Range: `bytes=0-${NEXRAD_LEVEL3_PROBE_BYTES - 1}` },
    });
    if (response.status === 404 || response.status === 403) return null;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer()).subarray(0, NEXRAD_LEVEL3_PROBE_BYTES);
    const header = parseLevel3Header(bytes);
    if (!header) return null;
    const entry = { header, startMs: scanStartOf(bytes, header, product[1] === '0') };
    if (headers.size >= HEADER_CACHE_LIMIT) headers.clear();
    headers.set(key, entry);
    return { moment, product, ...entry };
}

/** Every product Level III has for the volume, with its header. */
async function probeTilts(site: string, volumeId: string, deps: Level3JobDeps): Promise<Level3Tilt[]> {
    const candidates = MOMENT_ORDER.flatMap((moment) => Array.from({ length: NEXRAD_LEVEL3_TILTS }, (_, tilt) => ({ moment, product: `N${tilt}${LEVEL3_PRODUCT_LETTER[moment]}` })));
    const found = await Promise.all(candidates.map(({ moment, product }) => readTilt(site, moment, product, volumeId, deps)));
    return found.filter((t): t is Level3Tilt => t !== null);
}

/**
 * The tilts as the card's elevations: the products of one cut (reflectivity, velocity, dual-pol) are one entry, keyed
 * by the header's elevation number, which counts a split cut's two sweeps as one, like the Level II elevation ids.
 */
export function groupTilts(tilts: readonly Level3Tilt[]): Array<ElevationSummary & { members: readonly Level3Tilt[] }> {
    const byNumber = new Map<number, Level3Tilt[]>();
    for (const tilt of tilts) byNumber.set(tilt.header.elevationNumber, [...(byNumber.get(tilt.header.elevationNumber) ?? []), tilt]);
    return [...byNumber.entries()].sort(([a], [b]) => a - b).map(([elevationNumber, group]) => {
        const members = [...group].sort((a, b) => MOMENT_ORDER.indexOf(a.moment) - MOMENT_ORDER.indexOf(b.moment));
        return {
            id: elevationNumber - 1,
            nominalAngle: members[0].header.elevation,
            moments: MOMENT_ORDER.filter((m) => members.some((t) => t.moment === m)),
            paired: false,
            cuts: [elevationNumber],
            startMs: Math.min(...members.map((t) => t.startMs)),
            members,
        };
    });
}

const summaryOf = ({ id, nominalAngle, moments, paired, cuts, startMs }: ReturnType<typeof groupTilts>[number]): ElevationSummary => ({ id, nominalAngle, moments, paired, cuts, startMs });

/** Post the volume's elevations (the card's list). */
export async function readLevel3Vcp(job: NexradJob, deps: Level3JobDeps): Promise<void> {
    const tilts = await probeTilts(job.site, job.volumeId, deps);
    if (!tilts.length) throw new Error('Level III has no products for this volume');
    deps.post({ type: 'vcp', jobId: job.jobId, volumeId: job.volumeId, vcp: tilts[0].header.vcp, elevations: groupTilts(tilts).map(summaryOf), selected: null });
}

/** Download the product and post it as the elevation's one revision, stamped with the cut's start. */
async function postProduct(
    job: NexradJob, { product, elevationId, startMs }: { product: string; elevationId: number; startMs: number }, keyTime: string,
    deps: Level3JobDeps, state: { bytesRead: number },
) {
    const moment = job.moments[0];
    const fetcher = deps.fetcher ?? globalThis.fetch;
    const response = await fetcher(level3ObjectUrl(level3Key(job.site, product, keyTime), deps.level3Url ?? NEXRAD_LEVEL3_URL), { signal: deps.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    state.bytesRead += bytes.length;
    const field = deriveVelocity(decodeLevel3Radial(bytes, moment).field, job.derive);
    field.scanTimeMs = startMs;
    const message: NexradWorkerMessage = {
        type: 'revision', jobId: job.jobId, volumeId: job.volumeId, elevationId, moment,
        component: 'B', revision: 1, provisional: false, field,
    };
    deps.post(message, transferListOf(message));
}

const cutOf = ({ product, header, startMs }: Level3Tilt) => ({ product, elevationId: header.elevationNumber - 1, startMs });

/** Download and decode one named product: its tilt and time are known, so no headers are read first. */
export async function runLevel3Product(
    job: NexradJob, source: Extract<NexradJob['source'], { kind: 'level3-product' }>, deps: Level3JobDeps, state: { bytesRead: number },
): Promise<void> {
    const startMs = timestampToMs(source.scan);
    if (startMs === null) throw new Error(`Not a Level III key time: ${source.scan}`);
    await postProduct(job, { product: source.product, elevationId: source.elevationId, startMs }, source.scan, deps, state);
}

/** Download and decode the tilt of `job.moments[0]` nearest `job.elevation.angle`, or the SAILS scan `source.scan`. */
export async function runLevel3Job(job: NexradJob, deps: Level3JobDeps, state: { bytesRead: number }): Promise<void> {
    const moment = job.moments[0];
    if (!(moment in LEVEL3_PRODUCT_LETTER)) throw new Error(`Level III has no ${moment}`);
    const scan = job.source.kind === 'level3' ? job.source.scan : undefined;
    if (scan) {
        const tilt = await readTilt(job.site, moment, `N0${LEVEL3_PRODUCT_LETTER[moment]}`, scan, deps);
        if (!tilt) throw new Error(`Level III has no ${moment} for this scan`);
        await postProduct(job, cutOf(tilt), scan, deps, state);
        return;
    }
    const tilts = await probeTilts(job.site, job.volumeId, deps);
    const groups = groupTilts(tilts);
    const target = 'angle' in job.elevation ? job.elevation.angle : 0;
    let chosen: { group: (typeof groups)[number]; tilt: Level3Tilt } | null = null;
    for (const group of groups) {
        const tilt = group.members.find((t) => t.moment === moment);
        if (tilt && (!chosen || Math.abs(group.nominalAngle - target) < Math.abs(chosen.group.nominalAngle - target) - 1e-9)) chosen = { group, tilt };
    }
    if (!chosen) throw new Error(`Level III has no ${moment}`);
    deps.post({ type: 'vcp', jobId: job.jobId, volumeId: job.volumeId, vcp: chosen.tilt.header.vcp, elevations: groups.map(summaryOf), selected: chosen.group.id });
    await postProduct(job, cutOf(chosen.tilt), job.volumeId, deps, state);
}
