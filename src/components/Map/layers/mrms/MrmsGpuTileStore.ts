import { GpuTileStore, type GpuRecord } from '../tiles/GpuTileStore';
import type { PipelineTile } from './MrmsTilePipeline';

type TileRef = Pick<PipelineTile, 'product' | 'timestamp' | 'key'>;

/** MRMS tile textures, keyed by product, scan and tile. */
export class MrmsGpuTileStore<TTexture> extends GpuTileStore<PipelineTile, TTexture> {
    /** Id of a tile across frames: the renderer keeps textures for every resident frame. */
    static id(tile: TileRef): string {
        return `${tile.product}|${tile.timestamp}|${tile.key.level}/${tile.key.tx}/${tile.key.ty}`;
    }

    constructor() {
        super(MrmsGpuTileStore.id);
    }

    get(product: string, timestamp: string, key: PipelineTile['key']): GpuRecord<PipelineTile, TTexture> | undefined {
        return this.getById(MrmsGpuTileStore.id({ product, timestamp, key }));
    }

    has(product: string, timestamp: string, key: PipelineTile['key']): boolean {
        return this.hasId(MrmsGpuTileStore.id({ product, timestamp, key }));
    }

    evict(tile: TileRef): void {
        this.evictId(MrmsGpuTileStore.id(tile));
    }

    /** Forget every tile of a product (product toggled off); textures are queued for deletion. */
    evictProduct(product: string): void {
        this.evictWhere((tile) => tile.product === product);
    }
}
