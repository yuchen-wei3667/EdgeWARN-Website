import type { GoesTileKey } from '../../../../utils/goes/protocol.ts';
import { GpuTileStore, type GpuRecord } from '../tiles/GpuTileStore.ts';
import type { GoesPipelineTile } from './GoesTilePipeline.ts';
import { frameTileId } from '../../../../utils/helpers/tiles.ts';

/** GOES tile textures, keyed by frame and tile. */
export class GoesGpuTileStore<TTexture> extends GpuTileStore<GoesPipelineTile, TTexture> {
    constructor() {
        super((tile) => frameTileId(tile.frame, tile.key));
    }

    get(frame: string, key: GoesTileKey): GpuRecord<GoesPipelineTile, TTexture> | undefined {
        return this.getById(frameTileId(frame, key));
    }

    has(frame: string, key: GoesTileKey): boolean {
        return this.hasId(frameTileId(frame, key));
    }

    evict(tile: Pick<GoesPipelineTile, 'frame' | 'key'>): void {
        this.evictId(frameTileId(tile.frame, tile.key));
    }

    /** Forget every tile whose frame starts with `prefix` (a sector switch); textures are queued for deletion. */
    evictFrames(prefix: string): void {
        this.evictWhere((tile) => tile.frame.startsWith(prefix));
    }
}
