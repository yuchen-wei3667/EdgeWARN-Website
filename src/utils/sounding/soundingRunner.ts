import { SOUNDING_COLUMN_CACHE_SERIES } from '../../config/sounding.ts';
import type { SoundingRequest, SoundingResponse } from './protocol.ts';
import { ColumnCache } from './sources/cache.ts';
import { OmColumnSource, profileTarget, roundValidTime } from './sources/omPointReader.ts';
import { ColumnError, type ColumnSource } from './sources/types.ts';
import type { ColumnSeries } from './types.ts';

/**
 * The message loop of the sounding worker, kept out of the worker file so a test can drive it with a fake `fetch`.
 * One request at a time per id; a cancelled request posts nothing.
 */
export class SoundingRunner {
    private readonly post: (message: SoundingResponse) => void;
    private readonly source: ColumnSource;
    private readonly cache = new ColumnCache(SOUNDING_COLUMN_CACHE_SERIES);
    private readonly active = new Map<number, AbortController>();

    constructor(options: { post: (message: SoundingResponse) => void; source?: ColumnSource; fetch?: typeof fetch }) {
        this.post = options.post;
        this.source = options.source ?? new OmColumnSource({ fetch: options.fetch });
    }

    async handle(message: SoundingRequest): Promise<void> {
        if (message.type === 'cancel') { this.active.get(message.id)?.abort(); return; }
        const controller = new AbortController();
        this.active.set(message.id, controller);
        try {
            await this.column(message, controller.signal);
        } catch (error) {
            if (controller.signal.aborted) return;
            this.post({
                type: 'error', id: message.id, message: error instanceof Error ? error.message : String(error),
                kind: error instanceof ColumnError ? error.kind : 'network',
            });
        } finally {
            this.active.delete(message.id);
        }
    }

    private async column(req: Extract<SoundingRequest, { type: 'column' }>, signal: AbortSignal): Promise<void> {
        const { id } = req;
        // An explicit run and valid times name their cache entry before any request, so a hit costs nothing.
        let validTimes = req.validTimes;
        let missing = validTimes;
        if (req.run !== 'latest' && validTimes) {
            const target = profileTarget(req.model, req.lat, req.lon);
            const key = ColumnCache.key('open-meteo', target.dataset.id, req.run, target.cell.i, target.cell.j);
            const wanted = target.roundMinutes === null ? validTimes : validTimes.map((t) => roundValidTime(t, target.roundMinutes as number));
            missing = wanted.filter((t) => !this.cache.columnAt(key, t));
            validTimes = wanted;
            if (!missing.length) {
                const hit = this.cache.get(key) as ColumnSeries;
                this.post({ type: 'column', id, series: { ...hit, columns: hit.columns.filter((c) => wanted.includes(c.validMs)), notes: [...hit.notes] }, cached: true });
                return;
            }
        }
        const fresh = await this.source.readSeries(
            { model: req.model, lat: req.lat, lon: req.lon, run: req.run, validTimes: missing, vertical: req.vertical, nearest: req.nearest },
            { signal, progress: (p) => { if (!signal.aborted) this.post({ type: 'progress', id, phase: p.phase, done: p.done, total: p.total }); } },
        );
        if (signal.aborted) return;
        const stored = this.cache.put(fresh);
        // A nearest read may answer with other times than the ones asked, so what it read is the answer.
        const answered = validTimes && !req.nearest ? stored.columns.filter((c) => validTimes.includes(c.validMs)) : fresh.columns;
        // The notes and the bytes belong to this read; the stored whole keeps the columns of earlier reads.
        this.post({
            type: 'column', id,
            series: { ...stored, columns: answered, notes: fresh.notes, provenance: fresh.provenance }, cached: false,
        });
    }
}
