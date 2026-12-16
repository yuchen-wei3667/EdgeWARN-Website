import { ExpiringMap } from '../helpers/expiringMap.ts';
import { listHour, mrmsUrl, timestampToDate } from '@edgewarn/web-utils/mrms';
import { LIGHTNING_PRODUCTS, LIGHTNING_SENTINELS, lightningIsFresh, lightningWindow, sampleLightning } from '@edgewarn/web-utils/mrms';
import type { LightningLocation, LightningReading, LightningStage } from '@edgewarn/web-utils/mrms';
import type { MrmsRequest, MrmsResponse, WindowMessage } from './protocol.ts';

type DecoderWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'removeEventListener' | 'terminate'>;
interface PendingJob { resolve: (message: WindowMessage) => void; reject: (error: Error) => void; cleanup: () => void }

/** Small location windows decoded by the interactive map's existing MRMS worker. */
export class LightningClient {
    private worker: DecoderWorker;
    private location: LightningLocation;
    private fetcher: typeof fetch;
    private nextId = 0;
    private failed = false;
    private pending = new Map<number, PendingJob>();
    private cache = new ExpiringMap<LightningStage, { timestamp: string; reading: LightningReading }>();
    private onMessage = (event: MessageEvent<MrmsResponse>) => {
        const message = event.data;
        const job = this.pending.get(message.jobId);
        if (!job || (message.type !== 'window' && message.type !== 'error')) return;
        this.pending.delete(message.jobId);
        job.cleanup();
        if (message.type === 'error') job.reject(new Error(message.message));
        else job.resolve(message);
    };
    private onError = () => {
        this.failed = true;
        this.rejectPending(new Error('Lightning decoder failed'));
    };

    constructor(worker: DecoderWorker, location: LightningLocation, fetcher: typeof fetch = fetch) {
        this.worker = worker;
        this.location = location;
        this.fetcher = fetcher;
        worker.addEventListener('message', this.onMessage as EventListener);
        worker.addEventListener('error', this.onError);
    }

    private rejectPending(error: Error): void {
        for (const [jobId, job] of this.pending) {
            this.worker.postMessage({ type: 'cancel', jobId } satisfies MrmsRequest);
            job.cleanup();
            job.reject(error);
        }
        this.pending.clear();
    }

    dispose(): void {
        this.rejectPending(new Error('Lightning client closed'));
        this.worker.removeEventListener('message', this.onMessage as EventListener);
        this.worker.removeEventListener('error', this.onError);
        this.worker.terminate();
        this.cache.clear();
    }

    private decode(url: string, signal: AbortSignal): Promise<WindowMessage> {
        if (this.failed) return Promise.reject(new Error('Lightning decoder failed'));
        const window = lightningWindow(this.location);
        if (!window) return Promise.reject(new Error('Outside MRMS lightning coverage'));
        return new Promise((resolve, reject) => {
            if (signal.aborted) { reject(new Error('Lightning request cancelled')); return; }
            const jobId = ++this.nextId;
            const abort = () => {
                this.pending.delete(jobId);
                this.worker.postMessage({ type: 'cancel', jobId } satisfies MrmsRequest);
                signal.removeEventListener('abort', abort);
                reject(new Error('Lightning request cancelled'));
            };
            this.pending.set(jobId, { resolve, reject, cleanup: () => signal.removeEventListener('abort', abort) });
            signal.addEventListener('abort', abort, { once: true });
            this.worker.postMessage({ type: 'window', jobId, url, ...window, sentinels: LIGHTNING_SENTINELS } satisfies MrmsRequest);
        });
    }

    /** All stages are independent: missing probability data never suppresses observed lightning. */
    async refresh(nowMs: number, signal: AbortSignal): Promise<{ readings: LightningReading[]; errors: string[] }> {
        if (this.failed) throw new Error('Lightning decoder failed');
        const results = await Promise.allSettled(LIGHTNING_PRODUCTS.map(async product => {
            const hour = new Date(nowMs);
            hour.setUTCMinutes(0, 0, 0);
            const previous = new Date(hour.getTime() - 3600_000);
            const opts = { signal, fetcher: this.fetcher };
            // Include the previous hour only near the boundary; a scan older than six minutes cannot qualify.
            const hours = nowMs - hour.getTime() <= product.maxAgeMs ? [previous, hour] : [hour];
            const lists = await Promise.all(hours.map(time => listHour(product.id, time, opts)));
            const timestamp = lists.flat().filter(ts => {
                const age = nowMs - timestampToDate(ts).getTime();
                return age >= -60_000 && age <= product.maxAgeMs;
            }).sort().at(-1);
            if (!timestamp) throw new Error(`${product.stage}: no fresh scan`);
            const cached = this.cache.get(product.stage);
            if (cached?.timestamp === timestamp) return cached.reading;
            const message = await this.decode(mrmsUrl(product.id, timestamp), signal);
            const reading = sampleLightning(product.stage, this.location, message);
            if (!lightningIsFresh(reading, nowMs)) throw new Error(`${product.stage}: stale scan`);
            this.cache.set(product.stage, { timestamp, reading });
            return reading;
        }));
        if (this.failed) throw new Error('Lightning decoder failed');
        const errors = results.flatMap(result => result.status === 'rejected' ? [String(result.reason)] : []);
        // Retain a failed stage's last sample only while its actual source timestamp remains fresh.
        const readings = [...this.cache.values()].map(value => value.reading).filter(reading => lightningIsFresh(reading, nowMs));
        return { readings, errors };
    }
}
