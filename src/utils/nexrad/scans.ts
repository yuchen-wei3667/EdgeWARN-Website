/**
 * The scans of one elevation across a station's volumes: what the radar-mode timeline lists. A storm VCP scans the
 * lowest tilt two to four times a volume (SAILS), and a higher tilt minutes after the volume starts, so the timeline
 * steps through scans, each at its own time, rather than through volumes.
 *
 * A scan's time comes from the best source at hand: a decoded Level II cut's first radial, a Level III product (its
 * key for the lowest tilt, its generation time for the others), else an estimate from the VCP's waveforms or from the
 * same elevation in another volume of the same VCP.
 */
import { msToTimestamp, timestampToMs } from '@edgewarn/web-utils/time';
import { sameTilt } from '@edgewarn/web-utils/nexrad';
import type { ElevationSummary } from './protocol.ts';
import { usesLevel3 } from '@edgewarn/web-utils/nexrad/feed';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';
import { isTdwrVolume, tdwrSweepsOf } from './tdwrVolumes.ts';

export type ScanTimeSource = 'radial' | 'product' | 'estimate';

export interface NexradScan {
    /** Scan start as `YYYYMMDD-HHMMSS`: its place on the timeline. Unique and rising along the list. */
    time: string;
    startMs: number;
    timeSource: ScanTimeSource;
    volumeId: string;
    /** k of `count` scans of this tilt in the volume, 0-based. */
    occurrence: number;
    count: number;
    /** The unified elevation id, when known (a SAILS repeat read from Level III learns its own when decoded). */
    elevationId: number | null;
    /** `scan`: taken or being received. `expected`: a later cut of the live volume (estimated time, not playable). `missing`: no volume. */
    kind: 'scan' | 'missing' | 'expected';
    /** Level III key time of a SAILS repeat's products, or of a TDWR sweep. */
    level3Scan?: string;
    /** The product that holds the scan, when it is known without reading headers (a TDWR sweep). */
    level3Product?: string;
}

/** A volume's elevations once read, and its VCP number. */
export interface NexradVolumeVcp {
    vcp: number;
    elevations: ElevationSummary[];
}

/** A scan time learned from the data (a decoded cut, a Level III product). */
export interface KnownScanTime {
    ms: number;
    source: Exclude<ScanTimeSource, 'estimate'>;
}

export const scanTimeKey = (volumeId: string, elevationId: number) => `${volumeId}|${elevationId}`;
/** Identity of a scan for frames and the frame log: stable while its time is refined. */
export const scanKeyOf = (scan: Pick<NexradScan, 'volumeId' | 'occurrence'>) => `${scan.volumeId}#${scan.occurrence}`;

/** The elevation whose nominal angle is nearest `angle` among those carrying `moment`; ties to the earlier one. */
export function pickSummaryElevation(elevations: readonly ElevationSummary[], moment: string, angle: number): ElevationSummary | null {
    let best: ElevationSummary | null = null;
    for (const e of elevations) {
        if (!e.moments.includes(moment)) continue;
        if (!best || Math.abs(e.nominalAngle - angle) < Math.abs(best.nominalAngle - angle) - 1e-9) best = e;
    }
    return best;
}

/**
 * The waveform schedule is stretched to the volume's real length (clear-air VCPs sweep slower), never shrunk: a volume
 * shorter than its schedule ended early (AVSET skips the top tilts), which says nothing about the cuts that ran. Past
 * MAX_STRETCH the next volume is beyond a gap.
 */
const MAX_STRETCH = 3;
const SECOND_MS = 1000;

interface ScanInput {
    volumes: readonly NexradVolume[];
    vcps: Readonly<Record<string, NexradVolumeVcp>>;
    times: Readonly<Record<string, KnownScanTime>>;
    moment: string;
    angle: number;
    /** The cut being received on the live volume. */
    receiving: { volumeId: string; elevationId: number } | null;
    nowMs: number;
}

interface Planned {
    elevationId: number | null;
    ms: number;
    source: ScanTimeSource;
    level3Scan?: string;
}

/** Every scan of the chosen tilt, oldest first, with missing volumes and the live volume's cuts still to come. */
export function buildScans({ volumes, vcps, times, moment, angle, receiving, nowMs }: ScanInput): NexradScan[] {
    const learned = learnOffsets(volumes, vcps, times);
    const stretchByVcp = new Map<number, number>();
    const real = volumes.filter((v) => v.source !== 'missing');
    const out: NexradScan[] = [];
    let lastMs = -Infinity;
    const push = (scan: Omit<NexradScan, 'time'>) => {
        // Rounding and estimates may tie or cross: keep the list rising by whole seconds.
        const startMs = Math.max(Math.floor(scan.startMs / SECOND_MS) * SECOND_MS, lastMs + SECOND_MS);
        lastMs = startMs;
        out.push({ ...scan, startMs, time: msToTimestamp(startMs) });
    };

    for (const v of volumes) {
        const start = timestampToMs(v.id) ?? 0;
        if (v.source === 'missing') {
            push({ startMs: start, timeSource: 'estimate', volumeId: v.id, occurrence: 0, count: 1, elevationId: null, kind: 'missing' });
            continue;
        }
        if (isTdwrVolume(v)) {
            // Its listing already names every sweep: nothing to estimate, and none for a tilt it has not scanned (yet).
            const found = tdwrSweepsOf(v, moment, angle);
            found?.sweeps.forEach((sweep, occurrence) => push({
                startMs: timestampToMs(sweep) ?? start, timeSource: 'product', volumeId: v.id, occurrence, count: found.sweeps.length,
                elevationId: found.elevationId, kind: 'scan', level3Scan: sweep, level3Product: found.product,
            }));
            continue;
        }
        const level3 = usesLevel3(v, moment);
        const own = vcps[v.id];
        const entry = own ?? standIn(volumes, vcps, v, level3, moment);
        const target = entry ? pickSummaryElevation(entry.elevations, moment, angle) : null;
        if (!entry || !target) {
            push({ startMs: start, timeSource: 'estimate', volumeId: v.id, occurrence: 0, count: 1, elevationId: null, kind: 'scan' });
            continue;
        }

        const next = real[real.indexOf(v) + 1];
        const stretch = stretchOf(entry, start, next ? timestampToMs(next.id) : null) ?? stretchByVcp.get(entry.vcp) ?? 1;
        if (next) stretchByVcp.set(entry.vcp, stretch);
        const known = (e: ElevationSummary): Planned => {
            const held = times[scanTimeKey(v.id, e.id)];
            if (held) return { elevationId: e.id, ms: held.ms, source: held.source };
            if (own && e.startMs !== undefined) return { elevationId: e.id, ms: e.startMs, source: 'product' };
            const offset = learned.get(`${entry.vcp}|${e.id}`);
            if (offset !== undefined) return { elevationId: e.id, ms: start + offset, source: 'estimate' };
            return { elevationId: e.id, ms: start + (e.offsetMs ?? 0) * stretch, source: 'estimate' };
        };

        let planned: Planned[];
        if (level3) {
            const lowest = Math.min(...entry.elevations.map((e) => e.id));
            planned = target.id === lowest
                ? [{ elevationId: target.id, ms: start, source: 'product' },
                    ...(v.repeats ?? []).map((t): Planned => ({ elevationId: null, ms: timestampToMs(t) ?? start, source: 'product', level3Scan: t }))]
                : [known(target)];
        } else {
            planned = entry.elevations
                .filter((e) => e.moments.includes(moment) && sameTilt(e.nominalAngle, target.nominalAngle))
                .map(known);
        }

        const live = !v.complete;
        const receivingIndex = live && receiving?.volumeId === v.id ? entry.elevations.findIndex((e) => e.id === receiving.elevationId) : -1;
        planned.forEach((p, occurrence) => {
            const index = p.elevationId === null ? -1 : entry.elevations.findIndex((e) => e.id === p.elevationId);
            const expected = live && (receivingIndex >= 0 ? index > receivingIndex : p.source === 'estimate' && p.ms > nowMs);
            push({
                startMs: p.ms, timeSource: p.source, volumeId: v.id, occurrence, count: planned.length, elevationId: p.elevationId,
                kind: expected ? 'expected' : 'scan', ...(p.level3Scan ? { level3Scan: p.level3Scan } : {}),
            });
        });
    }
    return out;
}

/** The timeline's frames: every scan but those still to come. */
export const playableScans = (scans: readonly NexradScan[]): NexradScan[] => scans.filter((s) => s.kind !== 'expected');

/** The newest `count` playable scans, and the cuts still to come after them. */
export function newestScans(scans: readonly NexradScan[], count: number): NexradScan[] {
    let kept = 0;
    for (let i = scans.length - 1; i >= 0; i--) {
        if (scans[i].kind !== 'expected' && ++kept > count) return scans.slice(i + 1);
    }
    return [...scans];
}

/** The volume's own VCP is unknown until a frame of it is read: borrow the nearest one read from the same kind of source. */
function standIn(volumes: readonly NexradVolume[], vcps: Readonly<Record<string, NexradVolumeVcp>>, v: NexradVolume, level3: boolean, moment: string) {
    const at = volumes.indexOf(v);
    for (let d = 1; d < volumes.length; d++) {
        for (const other of [volumes[at - d], volumes[at + d]]) {
            if (other && other.source !== 'missing' && vcps[other.id] && usesLevel3(other, moment) === level3) return vcps[other.id];
        }
    }
    return null;
}

/** How much longer the volume ran than its waveform schedule says, from the next volume's start. Null without one. */
function stretchOf(entry: NexradVolumeVcp, startMs: number, nextMs: number | null): number | null {
    if (nextMs === null) return null;
    const last = entry.elevations[entry.elevations.length - 1];
    const scheduled = last?.offsetMs !== undefined ? last.offsetMs + (last.durationMs ?? 0) : 0;
    if (scheduled <= 0) return null;
    const stretch = (nextMs - startMs) / scheduled;
    return stretch <= MAX_STRETCH ? Math.max(1, stretch) : null;
}

/** Offset from the volume start of each elevation of each VCP, from the newest volume whose time is known. */
function learnOffsets(volumes: readonly NexradVolume[], vcps: Readonly<Record<string, NexradVolumeVcp>>, times: Readonly<Record<string, KnownScanTime>>) {
    const learned = new Map<string, number>();
    for (const v of volumes) {
        const entry = vcps[v.id];
        const start = timestampToMs(v.id);
        if (!entry || start === null) continue;
        for (const e of entry.elevations) {
            const ms = times[scanTimeKey(v.id, e.id)]?.ms ?? e.startMs;
            if (ms !== undefined && e.id > 0) learned.set(`${entry.vcp}|${e.id}`, ms - start);
        }
    }
    return learned;
}
