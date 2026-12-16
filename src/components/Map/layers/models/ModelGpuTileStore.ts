import type { ModelTileKey } from '../../../../utils/models/protocol.ts';
import { GpuTileStore, type GpuRecord } from '../tiles/GpuTileStore.ts';
import type { ModelPipelineTile } from './ModelTilePipeline.ts';
import { frameTileId } from '../../../../utils/helpers/tiles.ts';

/** Model tile textures, keyed by frame and tile. */
export class ModelGpuTileStore<TTexture> extends GpuTileStore<ModelPipelineTile, TTexture> {
    constructor() {
        super((tile) => frameTileId(tile.frame, tile.key));
    }

    get(frame: string, key: ModelTileKey): GpuRecord<ModelPipelineTile, TTexture> | undefined {
        return this.getById(frameTileId(frame, key));
    }

    has(frame: string, key: ModelTileKey): boolean {
        return this.hasId(frameTileId(frame, key));
    }

    /** Every record whose frame is `frame`. */
    recordsOf(frame: string): GpuRecord<ModelPipelineTile, TTexture>[] {
        return this.recordsWhere((tile) => tile.frame === frame);
    }

    evict(tile: Pick<ModelPipelineTile, 'frame' | 'key'>): void {
        this.evictId(frameTileId(tile.frame, tile.key));
    }

    /** Forget every tile whose frame starts with `prefix` (a field or run switch); textures are queued for deletion. */
    evictFrames(prefix: string, keepFrame: string | null = null): void {
        this.evictWhere((tile) => tile.frame.startsWith(prefix) && tile.frame !== keepFrame);
    }
}
