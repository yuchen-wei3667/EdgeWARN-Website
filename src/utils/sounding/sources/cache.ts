import type { Column, ColumnSeries } from '../types.ts';

/**
 * L1 of the sounding worker: the columns already read, keyed by source, model, run and snapped cell. A hit
 * needs no request at all; the reader's own byte cache (`sources/rangeSource.ts`) is L2. Least recently used series leave first.
 */
export class ColumnCache {
    private readonly entries = new Map<string, ColumnSeries>();
    private readonly max: number;

    constructor(max: number) { this.max = max; }

    static keyOf(series: Pick<ColumnSeries, 'type' | 'model' | 'initMs' | 'cell'>): string {
        return ColumnCache.key(series.type, series.model, series.initMs, series.cell.i, series.cell.j);
    }

    static key(type: string, model: string, initMs: number, i: number, j: number): string {
        return `${type}|${model}|${initMs}|${i},${j}`;
    }

    get size(): number { return this.entries.size; }

    get(key: string): ColumnSeries | undefined {
        const hit = this.entries.get(key);
        if (hit) { this.entries.delete(key); this.entries.set(key, hit); }
        return hit;
    }

    /** The cached column at a valid time, if that time was read. */
    columnAt(key: string, validMs: number): Column | undefined {
        return this.get(key)?.columns.find((c) => c.validMs === validMs);
    }

    /** Adds a series, keeping the columns an earlier read of the same key already had. Returns the stored whole. */
    put(series: ColumnSeries): ColumnSeries {
        const key = ColumnCache.keyOf(series);
        const old = this.entries.get(key);
        const byTime = new Map<number, Column>();
        for (const column of old?.columns ?? []) byTime.set(column.validMs, column);
        for (const column of series.columns) byTime.set(column.validMs, column);
        const merged: ColumnSeries = {
            ...series,
            columns: [...byTime.values()].sort((a, b) => a.validMs - b.validMs),
            provenance: old
                ? { ...series.provenance, urls: [...new Set([...old.provenance.urls, ...series.provenance.urls])], bytes: old.provenance.bytes + series.provenance.bytes }
                : series.provenance,
        };
        this.entries.delete(key);
        this.entries.set(key, merged);
        while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value as string);
        return merged;
    }
}
