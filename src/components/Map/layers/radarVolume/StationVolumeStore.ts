import { ExpiringMap } from '../../../../utils/helpers/expiringMap.ts';
import { NEXRAD_VOLUME_BAND_MARGIN_M, NEXRAD_VOLUME_CACHE_BYTES, NEXRAD_VOLUME_REGRID_MS, NEXRAD_VOLUME_TOP_KM } from '../../../../config/nexrad.ts';
import type { CutField, SiteLocation, RangeBand, Sweep } from '@edgewarn/web-utils/nexrad';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';
import { NEXRAD_PRIORITY } from '../nexrad/NexradFramePipeline.ts';
import type { NexradFrameHandlers, NexradFramePipeline, NexradSubscription } from '../nexrad/NexradFramePipeline.ts';
import { bandCovers, buildSweeps, cropField } from '@edgewarn/web-utils/nexrad';

type Timer = ReturnType<typeof setTimeout>;

interface StationVolumeDeps {
    acquire: () => NexradFramePipeline;
    release: () => void;
    now?: () => number;
    setTimer?: (callback: () => void, ms: number) => Timer;
    clearTimer?: (handle: Timer) => void;
}

/**
 * Every elevation of one volume for the moments a tool needs, kept exactly as decoded (raw codes on their polar
 * grids). Nothing is regridded: the profile and the 3D view look gates up where they need them.
 */
export class StationVolumeSession {
    readonly key: string;
    readonly siteId: string;
    readonly site: SiteLocation;
    readonly volumeId: string;
    readonly moments: readonly string[];
    /** The ground distances this volume keeps; gates outside them (and above the top of the scene) are cropped away as they arrive. */
    readonly band: RangeBand;
    /** Bumps every time the set of received elevations changes (throttled while the volume is arriving). */
    version = 0;
    done = false;
    error: string | null = null;
    /** `Reading elevation 4 of 14`, while the volume is arriving. */
    detail: string | null = null;
    private fields = new Map<string, Map<number, { revision: number; field: CutField }>>();
    private built = new Map<string, { version: number; sweeps: Sweep[] }>();
    private expected = 0;
    private subscription: NexradSubscription | null = null;
    private changed = false;
    private lastNotify = Number.NEGATIVE_INFINITY;
    private timer: Timer | null = null;
    private readonly deps: Required<Pick<StationVolumeDeps, 'now' | 'setTimer' | 'clearTimer'>>;
    private readonly onChange: (session: StationVolumeSession) => void;

    constructor(siteId: string, site: SiteLocation, volume: NexradVolume, moments: readonly string[], band: RangeBand, deps: Required<Pick<StationVolumeDeps, 'now' | 'setTimer' | 'clearTimer'>>, onChange: (session: StationVolumeSession) => void) {
        this.siteId = siteId;
        this.site = site;
        this.volumeId = volume.id;
        this.moments = [...moments].sort();
        this.band = band;
        this.key = sessionKey(siteId, volume.id, this.moments, band);
        this.deps = deps;
        this.onChange = onChange;
        for (const moment of this.moments) this.fields.set(moment, new Map());
    }

    start(pipeline: NexradFramePipeline, volume: NexradVolume): void {
        const handlers: NexradFrameHandlers = {
            onVcp: (info) => {
                this.expected = info.elevations.filter((e) => this.moments[0] && e.moments.includes(this.moments[0])).length;
            },
            onRevision: (revision) => {
                const slot = this.fields.get(revision.moment);
                if (!slot) return;
                const held = slot.get(revision.elevationId);
                if (held && held.revision > revision.revision) return;
                const field = cropField(revision.field, this.band, this.site.elevationMeters ?? 0, NEXRAD_VOLUME_TOP_KM, NEXRAD_VOLUME_BAND_MARGIN_M);
                slot.set(revision.elevationId, { revision: revision.revision, field });
                this.detail = `Reading elevation ${this.received()} of ${this.expected || '?'}`;
                this.changed = true;
                this.notify(false);
            },
            onDone: () => {
                this.done = true;
                this.detail = null;
                this.changed = true;
                this.notify(true);
            },
            onError: (message) => {
                this.error = message;
                this.done = true;
                this.detail = null;
                this.changed = true;
                this.notify(true);
            },
        };
        this.subscription = pipeline.requestVolume({ site: this.siteId, volume, moments: [...this.moments], priority: NEXRAD_PRIORITY.shown }, handlers);
    }

    private received(): number {
        return this.fields.get(this.moments[0])?.size ?? 0;
    }

    /** Tells listeners at most once per refresh interval while elevations arrive; the end always goes out at once. */
    private notify(force: boolean): void {
        const wait = this.lastNotify + NEXRAD_VOLUME_REGRID_MS - this.deps.now();
        if (force || wait <= 0) return this.flush();
        if (this.timer === null) this.timer = this.deps.setTimer(() => this.flush(), wait);
    }

    private flush(): void {
        if (this.timer !== null) { this.deps.clearTimer(this.timer); this.timer = null; }
        if (!this.changed) return;
        this.changed = false;
        this.lastNotify = this.deps.now();
        this.version++;
        this.onChange(this);
    }

    /** Stops the download. What arrived stays readable. */
    cancel(): void {
        this.subscription?.cancel();
        this.subscription = null;
        if (this.timer !== null) { this.deps.clearTimer(this.timer); this.timer = null; }
    }

    /** The moment's elevations, lowest first. The same array until the next revision arrives. */
    sweeps(moment: string): Sweep[] {
        const hit = this.built.get(moment);
        if (hit && hit.version === this.version) return hit.sweeps;
        const items = [...(this.fields.get(moment)?.entries() ?? [])].map(([elevationId, { field }]) => ({ elevationId, field }));
        const sweeps = buildSweeps(items);
        this.built.set(moment, { version: this.version, sweeps });
        return sweeps;
    }

    get bytes(): number {
        let total = 0;
        for (const slot of this.fields.values()) {
            for (const { field } of slot.values()) total += field.data.byteLength + field.azimuths.byteLength + field.azimuthLut.byteLength;
        }
        return total;
    }

    covers(moments: readonly string[], band: RangeBand): boolean {
        return moments.every((m) => this.moments.includes(m)) && bandCovers(this.band, band);
    }
}

export const sessionKey = (siteId: string, volumeId: string, moments: readonly string[], band: RangeBand) =>
    `${siteId}|${volumeId}|${[...moments].sort().join('+')}|${Math.round(band.nearM)}-${Math.round(band.farM)}`;

/**
 * The volumes the profile and 3D tools are reading: the one in use, and recent finished ones kept (by size) so
 * stepping back to a scan needs no download. A new request cancels a volume that is still arriving.
 */
export class StationVolumeStore {
    private sessions = new ExpiringMap<string, StationVolumeSession>({ onExpire: session => session.cancel() });
    private listeners = new Set<(session: StationVolumeSession) => void>();
    private pipeline: NexradFramePipeline | null = null;
    private readonly deps: StationVolumeDeps;
    private readonly timing: Required<Pick<StationVolumeDeps, 'now' | 'setTimer' | 'clearTimer'>>;

    constructor(deps: StationVolumeDeps) {
        this.deps = deps;
        this.timing = {
            now: deps.now ?? (() => Date.now()),
            setTimer: deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms)),
            clearTimer: deps.clearTimer ?? ((handle) => clearTimeout(handle)),
        };
    }

    get size(): number { return this.sessions.size; }

    subscribe(listener: (session: StationVolumeSession) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** The session that holds these moments of this volume: a kept one that covers them, or a new download. */
    open(siteId: string, site: SiteLocation, volume: NexradVolume, moments: readonly string[], band: RangeBand): StationVolumeSession {
        let found: StationVolumeSession | null = null;
        for (const session of this.sessions.values()) {
            if (session.siteId === siteId && session.volumeId === volume.id && session.covers(moments, band) && !session.error) found = session;
        }
        for (const session of [...this.sessions.values()]) {
            if (session !== found && !session.done) this.drop(session);
        }
        if (found) {
            this.sessions.touch(found.key);
            return found;
        }
        this.pipeline ??= this.deps.acquire();
        const session = new StationVolumeSession(siteId, site, volume, moments, band, this.timing, (changed) => {
            this.evict(changed);
            for (const listener of this.listeners) listener(changed);
        });
        this.sessions.set(session.key, session);
        session.start(this.pipeline, volume);
        return session;
    }

    private drop(session: StationVolumeSession): void {
        session.cancel();
        this.sessions.delete(session.key);
    }

    private evict(keep: StationVolumeSession): void {
        let total = 0;
        for (const session of this.sessions.values()) total += session.bytes;
        for (const session of [...this.sessions.values()]) {
            if (total <= NEXRAD_VOLUME_CACHE_BYTES) break;
            if (session === keep || !session.done) continue;
            total -= session.bytes;
            this.drop(session);
        }
    }

    /** Stops every download and forgets what was read; the shared pipeline is given back. */
    release(): void {
        for (const session of [...this.sessions.values()]) this.drop(session);
        if (this.pipeline) {
            this.pipeline = null;
            this.deps.release();
        }
    }
}
