import { ExpiringMap } from '../../../../utils/helpers/expiringMap.ts';

/**
 * Texture bookkeeping for the tiled raster layers (MRMS, GOES, models), free
 * of GL so it can be tested: which tiles are waiting for upload, which
 * textures exist, which must be deleted at the next render, and the reset
 * after a lost context. Each stack subclasses it with its own tile id.
 *
 * Neutral on purpose: it imports only a generic expiry helper, so the stacks share it without
 * importing each other (see tests/shared-neutral-modules.test.mjs).
 */

export interface GpuRecord<TTile, TTexture> {
    tile: TTile;
    texture: TTexture;
}

export class GpuTileStore<TTile, TTexture> {
    private records = new ExpiringMap<string, GpuRecord<TTile, TTexture>>({ onExpire: record => { this.deletes.push(record.texture); } });
    /** Tiles waiting for upload by id, in arrival order (a Map keeps insertion order), so a duplicate is found without a scan. */
    private uploads = new Map<string, TTile>();
    private deletes: TTexture[] = [];
    private readonly idOf: (tile: TTile) => string;

    /** `idOf` names a tile across frames: the renderer keeps textures for every resident frame. */
    constructor(idOf: (tile: TTile) => string) {
        this.idOf = idOf;
    }

    get size(): number { return this.records.size; }
    get pendingUploads(): number { return this.uploads.size; }
    get pendingDeletes(): number { return this.deletes.length; }

    enqueue(tile: TTile): void {
        const id = this.idOf(tile);
        if (this.records.has(id) || this.uploads.has(id)) return;
        this.uploads.set(id, tile);
    }

    /**
     * Take up to `max` tiles waiting for upload (the caller creates textures and calls `uploaded`); the rest wait.
     * With `prefer`, the tiles it accepts go first, each group in arrival order.
     */
    drainUploads(max = Infinity, prefer?: (tile: TTile) => boolean): TTile[] {
        const out: Array<[string, TTile]> = [];
        if (prefer) for (const entry of this.uploads) { if (out.length >= max) break; if (prefer(entry[1])) out.push(entry); }
        for (const entry of this.uploads) {
            if (out.length >= max) break;
            if (!prefer || !prefer(entry[1])) out.push(entry);
        }
        for (const [id] of out) this.uploads.delete(id);
        return out.map(([, tile]) => tile);
    }

    uploaded(tile: TTile, texture: TTexture): void {
        const id = this.idOf(tile);
        const previous = this.records.get(id);
        if (previous) this.deletes.push(previous.texture);
        this.records.set(id, { tile, texture });
    }

    protected getById(id: string): GpuRecord<TTile, TTexture> | undefined {
        return this.records.get(id);
    }

    protected hasId(id: string): boolean {
        return this.records.has(id);
    }

    /** Every record whose tile matches. */
    protected recordsWhere(match: (tile: TTile) => boolean): GpuRecord<TTile, TTexture>[] {
        const out: GpuRecord<TTile, TTexture>[] = [];
        for (const record of this.records.values()) if (match(record.tile)) out.push(record);
        return out;
    }

    /** The pipeline evicted a tile (budget) or the frame was dropped. */
    protected evictId(id: string): void {
        const record = this.records.get(id);
        if (record) { this.deletes.push(record.texture); this.records.delete(id); }
        this.uploads.delete(id);
    }

    /** Forget every tile that matches; textures are queued for deletion. */
    protected evictWhere(match: (tile: TTile) => boolean): void {
        for (const [id, record] of [...this.records]) {
            if (match(record.tile)) { this.deletes.push(record.texture); this.records.delete(id); }
        }
        for (const [id, tile] of [...this.uploads]) if (match(tile)) this.uploads.delete(id);
    }

    takeDeletes(): TTexture[] {
        const out = this.deletes;
        this.deletes = [];
        return out;
    }

    /** All textures, for onRemove cleanup. */
    allTextures(): TTexture[] {
        return [...this.records.values()].map((r) => r.texture).concat(this.deletes);
    }

    /** The GL context was lost and restored: every texture is gone. Drop records without deleting; return the tiles. */
    resetAfterContextLoss(): TTile[] {
        const tiles = [...this.records.values()].map((r) => r.tile);
        this.records.clear();
        this.deletes = [];
        this.uploads.clear();
        return tiles;
    }

    clear(): void {
        this.records.clear();
        this.uploads.clear();
        this.deletes = [];
    }
}
