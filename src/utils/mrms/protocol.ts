import type { PoolMode, TileKey } from './tiling/types.ts';

export type { TileKey } from './tiling/types.ts';

/** Geometry and packing from the file's own Sections 3 and 5. The catalog is never trusted for these. */
export interface WireGridInfo {
    ni: number; nj: number; lat1: number; lon1: number; lat2: number; lon2: number; di: number; dj: number;
    R: number; E: number; D: number; nbits: number; refTime: string;
}

// main -> worker
export interface DecodeRequest {
    type: 'decode';
    jobId: number;
    url: string;
    product: string;
    timestamp: string;
    tiles: TileKey[];
    pool: PoolMode;
    /** Physical values that mean "no data". */
    sentinels: number[];
    /**
     * Precipitation-type reflectivity only: PrecipFlag files to try, best first. The first one that
     * exists is decoded for the same tiles and fused into each reflectivity tile.
     */
    precipFlagUrls?: string[];
}
export interface CancelRequest { type: 'cancel'; jobId: number }
/** Ask a running job to also collect these tiles (accepted only if their rows have not passed). */
export interface ExtendRequest { type: 'extend'; jobId: number; seq: number; tiles: TileKey[] }
export interface ConfigRequest { type: 'config'; gzCacheBytes: number; gzCacheMaxAgeMs: number }
/** Read one rectangle (inclusive rows and columns) of a level, for the radar volume tools. */
export interface WindowRequest {
    type: 'window';
    jobId: number;
    url: string;
    rows: [number, number];
    cols: [number, number];
    /** Physical values that mean "no data". */
    sentinels: number[];
}
export type MrmsRequest = DecodeRequest | CancelRequest | ExtendRequest | ConfigRequest | WindowRequest;

// worker -> main
export interface TileMessage {
    type: 'tile';
    jobId: number;
    key: TileKey;
    grid: WireGridInfo;
    /** Includes the 1-texel halo on each side. 1 x 1 for a tile with nothing to draw (`isBlankTile`). */
    width: number;
    height: number;
    codeBits: 8 | 16 | 32;
    base: number;
    /** Transferred, never copied. */
    data: ArrayBuffer;
}
export interface JobDone {
    type: 'done';
    jobId: number;
    rowsRead: number;
    bytesRead: number;
    ms: number;
    fromCache: boolean;
}
export interface JobError { type: 'error'; jobId: number; message: string; retryable: boolean }
export interface ExtendReply { type: 'extended'; jobId: number; seq: number; accepted: TileKey[]; rejected: TileKey[] }
export interface WindowMessage {
    type: 'window';
    jobId: number;
    grid: WireGridInfo;
    rows: [number, number];
    cols: [number, number];
    /** Float32 physical values (NaN = no data), row-major over the rectangle. Transferred, never copied. */
    data: ArrayBuffer;
}
export type MrmsResponse = TileMessage | JobDone | JobError | ExtendReply | WindowMessage;

export { tileId } from '../helpers/tiles.ts';
