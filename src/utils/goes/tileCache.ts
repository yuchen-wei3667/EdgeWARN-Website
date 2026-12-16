import type { PersistentResponseCache } from '../helpers/persistentResponseCache.ts';

/** `u16`: a band tile of 16-bit codes. `rgba8`: a fused composite tile, as the GPU drew it. */
export type GoesTileFormat = 'u16' | 'rgba8';

interface GoesStoredTile {
    data: ArrayBuffer;
    width: number;
    height: number;
    /** Whatever the writer passed as `meta` (the worker keeps the band grid here). */
    meta: unknown;
}

const ENTRY_PREFIX = 'https://edgewarn-goes-tiles.invalid/';
const HEADER = 'x-goes-tile';

/** Low bytes of every code, then the high bytes: the 4-bit high plane deflates to almost nothing. */
function splitPlanes(codes: Uint16Array): Uint8Array {
    const n = codes.length, out = new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { out[i] = codes[i] & 0xff; out[n + i] = codes[i] >> 8; }
    return out;
}

function joinPlanes(planes: Uint8Array): ArrayBuffer {
    const n = planes.length >> 1, codes = new Uint16Array(n);
    for (let i = 0; i < n; i++) codes[i] = planes[i] | (planes[n + i] << 8);
    return codes.buffer;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
    return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());
}

/**
 * Drawn GOES tiles on disk, deflated. Holding what the map draws rather than the file bytes it came from
 * keeps only the viewed area at the viewed resolution: a composite keeps one RGBA tile instead of every
 * band's full-width chunk rows. Every failure reads as a miss, so the caller decodes as if nothing were kept.
 * Deflating a tile blocks its thread for tens of milliseconds, so only the GOES worker writes; the page reads.
 */
export class GoesTileCache {
    private readonly store: PersistentResponseCache | null;

    constructor(store: PersistentResponseCache | null) {
        this.store = typeof CompressionStream === 'undefined' ? null : store;
    }

    configure(maxBytes: number, maxAgeMs: number): void {
        this.store?.configure(maxBytes, maxAgeMs);
    }

    async get(key: string): Promise<GoesStoredTile | null> {
        if (!this.store) return null;
        try {
            const response = await this.store.get(ENTRY_PREFIX + encodeURIComponent(key));
            if (!response) return null;
            const head = JSON.parse(response.headers.get(HEADER) ?? 'null') as { format: GoesTileFormat; width: number; height: number; meta: unknown } | null;
            if (!head) return null;
            const bytes = await pipe(new Uint8Array(await response.arrayBuffer()), new DecompressionStream('deflate-raw'));
            const data = head.format === 'u16' ? joinPlanes(bytes) : bytes.buffer as ArrayBuffer;
            return { data, width: head.width, height: head.height, meta: head.meta };
        } catch {
            return null;
        }
    }

    /** `data` is copied before the first await, so the caller may transfer or reuse it as soon as this returns. */
    async put(key: string, data: ArrayBuffer, format: GoesTileFormat, width: number, height: number, meta: unknown = null): Promise<boolean> {
        if (!this.store) return false;
        try {
            const raw = format === 'u16' ? splitPlanes(new Uint16Array(data)) : new Uint8Array(data);
            const packed = await pipe(raw, new CompressionStream('deflate-raw'));
            const headers = { 'content-type': 'application/octet-stream', [HEADER]: JSON.stringify({ format, width, height, meta }) };
            return await this.store.put(ENTRY_PREFIX + encodeURIComponent(key), new Response(packed as BodyInit, { headers }), packed.byteLength);
        } catch {
            return false;
        }
    }
}
