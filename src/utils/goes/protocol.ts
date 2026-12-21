/** Geometry and packing of one image variable, read from the file itself. */
export interface GoesWireGrid {
    /** Scan angle (radians) of pixel (0, 0)'s centre and the step between pixels; dy is negative (row 0 is north). */
    x0: number;
    y0: number;
    dx: number;
    dy: number;
    width: number;
    height: number;
    perspectivePointHeight: number;
    semiMajorAxis: number;
    semiMinorAxis: number;
    /** Sub-satellite longitude in degrees. */
    lon0: number;
    /** Physical value = code * scale + offset. */
    scale: number;
    offset: number;
    /** Code marking missing pixels. */
    fill: number;
}

/** A tile of a file's own pyramid: level L holds one texel per 2^L x 2^L pixels of that file. */
export interface GoesTileKey { level: number; tx: number; ty: number }

// main -> worker
export interface GoesDecodeRequest {
    type: 'decode';
    jobId: number;
    url: string;
    /** Object size from the listing. */
    size: number;
    variable: string;
    headBytes: number;
    level: number;
    ty: number;
    txs: number[];
    /** Keep the decoded tiles on disk and serve them from there next time (off for composite components). */
    persist: boolean;
}
export interface GoesMetaRequest {
    type: 'meta';
    reqId: number;
    url: string;
    size: number;
    variable: string;
    headBytes: number;
    /** The file's tiles are wanted next, so a small file is read whole now. */
    whole: boolean;
}
export interface GoesCancelRequest { type: 'cancel'; jobId: number }
export interface GoesConfigRequest {
    type: 'config';
    tileCacheBytes: number;
    tileCacheMaxAgeMs: number;
    memoryCacheBytes: number;
    metaCacheFiles: number;
    fetchConcurrency: number;
}
/** A composite's fused RGBA8 tile (transferred), for the worker to keep on disk under `key`. */
export interface GoesKeepRequest { type: 'keep'; key: string; data: ArrayBuffer; width: number; height: number }
export type GoesRequest = GoesDecodeRequest | GoesMetaRequest | GoesCancelRequest | GoesConfigRequest | GoesKeepRequest;

// worker -> main
export interface GoesTileMessage {
    type: 'tile';
    jobId: number;
    key: GoesTileKey;
    grid: GoesWireGrid;
    /** Width and height include the 1-texel halo. */
    width: number;
    height: number;
    /** Uint16 codes, transferred. */
    data: ArrayBuffer;
}
export interface GoesJobDone { type: 'done'; jobId: number; bytesRead: number; fromCache: boolean; ms: number }
export interface GoesJobError { type: 'error'; jobId: number; message: string; retryable: boolean }
export interface GoesMetaReply { type: 'meta'; reqId: number; grid: GoesWireGrid | null; error: string | null }
export type GoesResponse = GoesTileMessage | GoesJobDone | GoesJobError | GoesMetaReply;

