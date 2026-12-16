import { ExpiringMap } from '../../../../utils/helpers/expiringMap.ts';

/**
 * Decoded tiles held for the renderer, counted against a byte budget, shared
 * by the MRMS, GOES and model tile pipelines. Pinned tiles are protected from budget eviction; all tiles expire after six hours;
 * the rest go least recently used first, and listeners hear about every
 * eviction so the renderer can delete the matching texture.
 *
 * Neutral on purpose: it imports only a generic expiry helper (see tests/shared-neutral-modules.test.mjs).
 */

interface ResidentTile {
    data: ArrayBuffer | null;
    bytes: number;
    pinned: boolean;
    lastUsed: number;
}

export class ResidentTileCache<TTile extends ResidentTile> {
    readonly tiles = new ExpiringMap<string, TTile>({ onExpire: tile => {
        this.resident -= tile.bytes;
        tile.data = null;
        for (const listener of this.listeners) listener(tile);
    } });
    private resident = 0;
    private listeners = new Set<(tile: TTile) => void>();

    get residentBytes(): number { this.tiles.prune(); return this.resident; }

    onEvict(listener: (tile: TTile) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** Store a tile, replacing (and un-counting) any earlier record under the same id. */
    add(id: string, tile: TTile): void {
        const previous = this.tiles.get(id);
        if (previous) this.resident -= previous.bytes;
        this.tiles.set(id, tile);
        this.resident += tile.bytes;
    }

    /** Forget a tile; `notify` tells the eviction listeners. */
    remove(id: string, tile: TTile, notify: boolean): void {
        this.tiles.delete(id);
        this.resident -= tile.bytes;
        tile.data = null;
        if (notify) for (const listener of this.listeners) listener(tile);
    }

    /** Forget every tile that matches. */
    removeWhere(match: (tile: TTile) => boolean, notify: boolean): void {
        for (const [id, tile] of [...this.tiles]) if (match(tile)) this.remove(id, tile, notify);
    }

    /** Over `budgetBytes`: evict unpinned tiles, least recently used first. Returns how many went. */
    enforceBudget(budgetBytes: number): number {
        this.tiles.prune();
        if (this.resident <= budgetBytes) return 0;
        const candidates = [...this.tiles.entries()].filter(([, tile]) => !tile.pinned).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
        let evicted = 0;
        for (const [id, tile] of candidates) {
            if (this.resident <= budgetBytes) break;
            evicted++;
            this.remove(id, tile, true);
        }
        return evicted;
    }

    clear(): void {
        this.tiles.clear();
        this.resident = 0;
    }
}
