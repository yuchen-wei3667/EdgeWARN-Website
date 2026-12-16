import { listGlm, glmUrl, type GlmFrame } from '@edgewarn/web-utils/goes/feed';
import { listHour, mrmsUrl, timestampToDate } from '@edgewarn/web-utils/mrms';
import { LIGHTNING_NLDN_PRODUCT, LIGHTNING_REFRESH_MS, LIGHTNING_WINDOW_MS } from '../../config/obsLayers.ts';
import { ExpiringMap } from '../helpers/expiringMap.ts';
import type { Flash, GlmSlot } from './flashes.ts';
import type { LightningJob, LightningRequest, LightningResponse } from './protocol.ts';

type DecoderWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

const HOUR_MS = 3_600_000;
/** Decoded files and finished hours' listings are kept this long, so stepping through frames reuses them. */
const KEEP_MS = 15 * 60 * 1000;
/** An hour that ended less than this ago may still gain files. */
const SETTLE_MS = 10 * 60 * 1000;
const LISTING_TIMEOUT_MS = 20_000;

interface Pending { resolve: (flashes: Flash[]) => void; reject: (error: Error) => void }

/** Lists and decodes the GLM and NLDN files of a lightning window, each file once. */
export class LightningLoader {
    private worker: DecoderWorker;
    private fetcher: typeof fetch;
    private nextId = 0;
    private failure: Error | null = null;
    private pending = new Map<number, Pending>();
    private files = new ExpiringMap<string, Promise<Flash[]>>({ ttlMs: KEEP_MS });
    private listings = new ExpiringMap<string, Promise<unknown>>({ ttlMs: KEEP_MS });

    constructor(worker: DecoderWorker, fetcher: typeof fetch = (...args) => fetch(...args)) {
        this.worker = worker;
        this.fetcher = fetcher;
        worker.addEventListener('message', ((event: MessageEvent<LightningResponse>) => {
            const reply = event.data;
            const job = this.pending.get(reply.jobId);
            if (!job) return;
            this.pending.delete(reply.jobId);
            if ('error' in reply) job.reject(new Error(reply.error));
            else job.resolve(reply.flashes);
        }) as EventListener);
        worker.addEventListener('error', () => this.fail(new Error('Lightning decoder failed')));
    }

    private fail(error: Error): void {
        this.failure = error;
        for (const job of this.pending.values()) job.reject(error);
        this.pending.clear();
    }

    dispose(): void {
        this.fail(new Error('Lightning loader closed'));
        this.worker.terminate();
        this.files.clear();
        this.listings.clear();
    }

    /** A cached promise; a failed one is dropped so the next load asks again. */
    private once<T>(cache: ExpiringMap<string, Promise<T>>, key: string, make: () => Promise<T>, ttlMs?: number): Promise<T> {
        let promise = cache.get(key);
        if (!promise) {
            promise = make();
            cache.set(key, promise, ttlMs);
            promise.catch(() => cache.delete(key));
        }
        return promise;
    }

    private listing<T>(source: string, hourMs: number, list: () => Promise<T>): Promise<T> {
        const settled = Date.now() - (hourMs + HOUR_MS) > SETTLE_MS;
        return this.once(this.listings as ExpiringMap<string, Promise<T>>, `${source}:${hourMs}`, list, settled ? KEEP_MS : LIGHTNING_REFRESH_MS);
    }

    private decode(job: LightningJob): Promise<Flash[]> {
        return this.once(this.files, job.url, () => new Promise<Flash[]>((resolve, reject) => {
            if (this.failure) { reject(this.failure); return; }
            const jobId = ++this.nextId;
            this.pending.set(jobId, { resolve, reject });
            this.worker.postMessage({ ...job, jobId } satisfies LightningRequest);
        }));
    }

    private async glmJobs(slot: GlmSlot, startMs: number, endMs: number, hours: number[]): Promise<LightningJob[]> {
        const frames = await Promise.all(hours.map((hour) => this.listing<GlmFrame[]>(`glm-${slot}`, hour,
            () => listGlm(slot, new Date(hour), new Date(hour + HOUR_MS - 1), { fetcher: this.fetcher, signal: AbortSignal.timeout(LISTING_TIMEOUT_MS) }))));
        return frames.flat()
            .filter((frame) => frame.endMs > startMs && frame.startMs <= endMs)
            .map((frame) => ({ kind: 'glm', slot, url: glmUrl(frame) }));
    }

    private async nldnJobs(startMs: number, endMs: number, hours: number[]): Promise<LightningJob[]> {
        const stamps = await Promise.all(hours.map((hour) => this.listing('nldn', hour,
            () => listHour(LIGHTNING_NLDN_PRODUCT, new Date(hour), { fetcher: this.fetcher, signal: AbortSignal.timeout(LISTING_TIMEOUT_MS) }))));
        return stamps.flat().flatMap((stamp): LightningJob[] => {
            const timeMs = timestampToDate(stamp).getTime();
            return timeMs > startMs && timeMs <= endMs ? [{ kind: 'nldn', timeMs, url: mrmsUrl(LIGHTNING_NLDN_PRODUCT, stamp) }] : [];
        });
    }

    /** The flashes of the window ending at `timeMs`. A source or file that fails leaves the rest shown. */
    async load(timeMs: number): Promise<{ flashes: Flash[]; errors: string[] }> {
        const startMs = timeMs - LIGHTNING_WINDOW_MS;
        const hours: number[] = [];
        for (let hour = Math.floor(startMs / HOUR_MS) * HOUR_MS; hour <= timeMs; hour += HOUR_MS) hours.push(hour);
        const errors: string[] = [];
        const sources = await Promise.allSettled([
            this.glmJobs('east', startMs, timeMs, hours),
            this.glmJobs('west', startMs, timeMs, hours),
            this.nldnJobs(startMs, timeMs, hours),
        ]);
        const jobs = sources.flatMap((source) => {
            if (source.status === 'fulfilled') return source.value;
            errors.push(String(source.reason));
            return [];
        });
        const files = await Promise.allSettled(jobs.map((job) => this.decode(job)));
        const flashes: Flash[] = [];
        for (const file of files) {
            if (file.status === 'fulfilled') for (const flash of file.value) flashes.push(flash);
            else errors.push(String(file.reason));
        }
        return { flashes, errors };
    }
}
