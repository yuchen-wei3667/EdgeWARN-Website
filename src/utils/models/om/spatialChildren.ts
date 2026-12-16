import type { OmFileReader } from '@openmeteo/file-reader';
import { ExpiringMap } from '../../helpers/expiringMap.ts';

const SCAN_CONCURRENCY = 512;

/** Shared child lookup for point and grid reads: learn array positions once, verify names on every use. */
export class OmSpatialChildren {
    private childOrder = new ExpiringMap<string, ReadonlyMap<string, number>>();
    private learning = new Map<string, Promise<void>>();

    learned(model: string): boolean { return [...this.childOrder.keys()].some(key => key.startsWith(`${model}#`)); }

    /**
     * A child of a `data_spatial/` file by name: at its learned position when the name there still matches, else by
     * reading child metadata in a batch. The byte source merges nearby headers, skipping large gaps of unrelated
     * array data. Files read at the same time wait for one scan; the network pool bounds actual HTTP concurrency.
     */
    async find(reader: OmFileReader, model: string, name: string): Promise<OmFileReader | null> {
        const count = reader.numberOfChildren();
        const key = `${model}#${count}`;
        const hinted = async (): Promise<OmFileReader | null | 'unknown'> => {
            // Files of another shape (the analysis step lacks a few children) mostly share the order: try it, checked.
            const own = this.childOrder.get(key);
            const order = own ?? [...this.childOrder].find(([k]) => k.startsWith(`${model}#`))?.[1];
            if (!order) return 'unknown';
            const at = order.get(name);
            // Learned from a file of this shape without it: the variable is not in such files.
            if (at === undefined || at >= count) return own ? null : 'unknown';
            const child = await reader.getChild(at);
            if (child?.getName() === name) return child;
            child?.dispose();
            return 'unknown';
        };
        let got = await hinted();
        if (got !== 'unknown') return got;
        const pending = this.learning.get(key);
        if (pending) {
            await pending.catch(() => {});
            got = await hinted();
            if (got !== 'unknown') return got;
        }
        const scan = (async () => {
            const order = new Map<string, number>();
            await pool(Array.from({ length: count }, (_, k) => k), SCAN_CONCURRENCY, async (k) => {
                const child = await reader.getChild(k);
                const childName = child?.getName();
                if (childName) order.set(childName, k);
                child?.dispose();
            });
            this.childOrder.set(key, order);
        })();
        this.learning.set(key, scan);
        try { await scan; } finally { this.learning.delete(key); }
        // The scan's reads are cached, so this costs no request.
        got = await hinted();
        return got === 'unknown' ? null : got;
    }
}

/** Runs `fn` over the items with at most `limit` in flight; the first failure stops new work and is thrown. */
export async function pool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    let failed = false;
    const results = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, async () => {
        try { while (!failed && next < items.length) await fn(items[next++]); }
        catch (error) { failed = true; throw error; }
    }));
    const error = results.find((result) => result.status === 'rejected');
    if (error?.status === 'rejected') throw error.reason;
}
