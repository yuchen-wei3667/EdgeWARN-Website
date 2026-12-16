/**
 * A read-only HDF5 reader for the NetCDF-4 files the Met Office publishes, reading only the bytes a grid needs.
 * It covers the profile those files use and throws, naming the feature, on anything else: version 2 object headers,
 * groups as link messages or a dense fractal heap, chunked version 3 layouts indexed by a version 1 B-tree,
 * contiguous layouts, and the deflate and shuffle filters. Nothing here names a model.
 */

/** The bytes of a file by range; `RangeSource.backend()` (cached, merged, retried) satisfies it. */
interface Hdf5Bytes {
    count(): Promise<number>;
    getBytes(offset: number, size: number): Promise<Uint8Array>;
}

const UNDEFINED_ADDRESS = BigInt('0xffffffffffffffff');
/** Bytes read for an object header or B-tree node before its own size is known. */
const HEADER_READ_BYTES = 4096;
/** A version 1 chunk B-tree node holds at most 2K entries; HDF5's default K is 32. */
const BTREE_K = 32;
/** Chunks whose bytes lie closer than this are fetched in one request, up to `MAX_REQUEST_BYTES`. */
const CHUNK_GAP_BYTES = 64 * 1024;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024;

const MSG_DATASPACE = 0x01;
const MSG_LINK_INFO = 0x02;
const MSG_DATATYPE = 0x03;
const MSG_LAYOUT = 0x08;
const MSG_FILTERS = 0x0b;
const MSG_LINK = 0x06;
const MSG_CONTINUATION = 0x10;
const FILTER_DEFLATE = 1;
const FILTER_SHUFFLE = 2;

const unsupported = (what: string): never => { throw new Error(`HDF5: ${what} is not supported`); };

/** Little-endian reads over one buffer. Addresses and sizes are 8 bytes and read as numbers (files stay under 2^53). */
class Cursor {
    readonly bytes: Uint8Array;
    readonly view: DataView;
    pos: number;
    constructor(bytes: Uint8Array, pos = 0) {
        this.bytes = bytes;
        this.pos = pos;
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    u8(): number { return this.bytes[this.pos++]; }
    u16(): number { const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }
    u32(): number { const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
    u64(): number { const v = this.view.getBigUint64(this.pos, true); this.pos += 8; return v === UNDEFINED_ADDRESS ? -1 : Number(v); }
    /** An unsigned integer of 1, 2, 4 or 8 bytes. */
    uint(width: number): number {
        if (width === 1) return this.u8();
        if (width === 2) return this.u16();
        if (width === 4) return this.u32();
        return this.u64();
    }
    /** An unsigned integer of any byte width up to 6, for heap offsets. */
    uintN(width: number): number {
        let v = 0;
        for (let i = 0; i < width; i++) v += this.bytes[this.pos + i] * 2 ** (8 * i);
        this.pos += width;
        return v;
    }
    skip(n: number): void { this.pos += n; }
    take(n: number): Uint8Array { const v = this.bytes.subarray(this.pos, this.pos + n); this.pos += n; return v; }
    signature(expected: string, what: string): void {
        const got = String.fromCharCode(...this.take(4));
        if (got !== expected) throw new Error(`HDF5: expected ${what} (${expected}) but found "${got}"`);
    }
}

interface Message { type: number; bytes: Uint8Array }

interface Hdf5Type { cls: number; size: number; littleEndian: boolean }

type Layout =
    | { kind: 'contiguous'; address: number; size: number }
    | { kind: 'chunked'; btree: number; chunk: readonly number[] };

interface Hdf5Dataset {
    dims: readonly number[];
    type: Hdf5Type;
    layout: Layout;
    filters: readonly number[];
}

/** One stored chunk: where it starts in the dataset, and its bytes in the file. */
interface ChunkRef { offset: readonly number[]; size: number; mask: number; address: number }

function compare(a: readonly number[], b: readonly number[]): number {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return 0;
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** `count` little-endian float32s from the start of `bytes`, copied so they are aligned whatever the view's offset into its buffer. */
function toFloats(bytes: Uint8Array, count: number): Float32Array {
    const copy = new Uint8Array(count * 4);
    copy.set(bytes.subarray(0, count * 4));
    return new Float32Array(copy.buffer);
}

function unshuffle(bytes: Uint8Array, width: number): Uint8Array {
    const count = Math.floor(bytes.length / width), out = new Uint8Array(bytes.length);
    for (let b = 0; b < width; b++) for (let i = 0; i < count; i++) out[i * width + b] = bytes[b * count + i];
    out.set(bytes.subarray(count * width), count * width);
    return out;
}

export class Hdf5File {
    private readonly io: Hdf5Bytes;
    private readonly size: number;
    readonly rootAddress: number;

    private constructor(io: Hdf5Bytes, size: number, rootAddress: number) {
        this.io = io;
        this.size = size;
        this.rootAddress = rootAddress;
    }

    static async open(io: Hdf5Bytes): Promise<Hdf5File> {
        const size = await io.count();
        const c = new Cursor(await io.getBytes(0, Math.min(size, 64)));
        if (String.fromCharCode(...c.take(8)) !== '\x89HDF\r\n\x1a\n') throw new Error('HDF5: not an HDF5 file');
        const version = c.u8();
        if (version < 2) unsupported(`superblock version ${version}`);
        if (c.u8() !== 8 || c.u8() !== 8) unsupported('addresses or lengths that are not 8 bytes');
        c.skip(1 + 8 + 8 + 8); // flags, base address, extension address, end of file
        return new Hdf5File(io, size, c.u64());
    }

    /** Bytes at `offset`, shortened at the end of the file (a range past it is not a valid request). */
    private read(offset: number, length: number): Promise<Uint8Array> {
        return this.io.getBytes(offset, Math.max(0, Math.min(length, this.size - offset)));
    }

    /** The messages of the version 2 object header at `address`, continuation blocks included. */
    private async messages(address: number): Promise<Message[]> {
        const c = new Cursor(await this.read(address, HEADER_READ_BYTES));
        c.signature('OHDR', 'an object header');
        if (c.u8() !== 2) unsupported('an object header that is not version 2');
        const flags = c.u8();
        if (flags & 0x20) c.skip(16);
        if (flags & 0x10) c.skip(4);
        const length = c.uint(1 << (flags & 3));
        const creationOrder = (flags & 0x04) !== 0;
        const out: Message[] = [];
        const parse = (cursor: Cursor, end: number, queue: { address: number; length: number }[]) => {
            while (cursor.pos + 4 <= end) {
                const type = cursor.u8(), size = cursor.u16();
                cursor.skip(1 + (creationOrder ? 2 : 0));
                const bytes = cursor.take(size);
                if (type === MSG_CONTINUATION) {
                    const m = new Cursor(bytes);
                    queue.push({ address: m.u64(), length: m.u64() });
                } else if (type !== 0) out.push({ type, bytes });
            }
        };
        const queue: { address: number; length: number }[] = [];
        const first = c.pos + length + 4 > c.bytes.length ? new Cursor(await this.read(address, c.pos + length + 4), c.pos) : c;
        parse(first, first.pos + length, queue);
        while (queue.length) {
            const next = queue.shift()!;
            const block = new Cursor(await this.read(next.address, next.length));
            block.signature('OCHK', 'an object header continuation');
            parse(block, next.length - 4, queue);
        }
        return out;
    }

    /** The named hard links of the group at `address`: link messages in its header, or a dense fractal-heap listing. */
    async links(address: number): Promise<Map<string, number>> {
        const found = new Map<string, number>();
        const add = (bytes: Uint8Array) => { const link = parseLink(bytes); if (link) found.set(link.name, link.address); };
        for (const m of await this.messages(address)) {
            if (m.type === MSG_LINK) add(m.bytes);
            else if (m.type === MSG_LINK_INFO) {
                const c = new Cursor(m.bytes);
                c.skip(1);
                const flags = c.u8();
                if (flags & 1) c.skip(8);
                const heap = c.u64(), names = c.u64();
                if (heap >= 0) for (const record of await this.denseLinks(heap, names)) add(record);
            }
        }
        return found;
    }

    private async denseLinks(heapAddress: number, nameIndex: number): Promise<Uint8Array[]> {
        const h = new Cursor(await this.read(heapAddress, 256));
        h.signature('FRHP', 'a fractal heap');
        h.skip(1);
        const idLength = h.u16(), filterLength = h.u16();
        if (filterLength) unsupported('a filtered fractal heap');
        h.skip(1 + 4 + 12 * 8); // flags, largest managed object, then twelve 8-byte counters and addresses
        h.skip(2 + 8 + 8); // table width, starting block size, maximum direct block size
        const heapBits = h.u16();
        h.skip(2);
        const root = h.u64(), rows = h.u16();
        if (rows !== 0) unsupported('a fractal heap with indirect blocks');
        const offsetBytes = Math.ceil(heapBits / 8), lengthBytes = idLength - 1 - offsetBytes;

        const t = new Cursor(await this.read(nameIndex, 64));
        t.signature('BTHD', 'a v2 B-tree header');
        t.skip(1);
        if (t.u8() !== 5) unsupported('a link name index that is not type 5');
        const nodeSize = t.u32(), recordSize = t.u16(), depth = t.u16();
        t.skip(2);
        const rootNode = t.u64(), records = t.u16();
        if (depth !== 0) unsupported('a link name index deeper than one node');
        const node = new Cursor(await this.read(rootNode, nodeSize));
        node.signature('BTLF', 'a v2 B-tree leaf');
        node.skip(2);
        const direct = new Cursor(await this.read(root, 5 + 8 + offsetBytes));
        direct.signature('FHDB', 'a fractal heap direct block');
        const out: Promise<Uint8Array>[] = [];
        for (let i = 0; i < records; i++) {
            const r = new Cursor(node.take(recordSize));
            r.skip(recordSize - idLength);
            const id = r.u8();
            if ((id & 0x30) !== 0) unsupported('a link that is not a managed heap object');
            const at = r.uintN(offsetBytes), length = r.uintN(lengthBytes);
            out.push(this.read(root + at, length));
        }
        return Promise.all(out);
    }

    /** The dataset whose object header is at `address`. */
    async dataset(address: number): Promise<Hdf5Dataset> {
        let dims: number[] | undefined, type: Hdf5Type | undefined, layout: Layout | undefined;
        let filters: number[] = [];
        for (const m of await this.messages(address)) {
            if (m.type === MSG_DATASPACE) dims = parseDataspace(m.bytes);
            else if (m.type === MSG_DATATYPE) type = parseDatatype(m.bytes);
            else if (m.type === MSG_LAYOUT) layout = parseLayout(m.bytes);
            else if (m.type === MSG_FILTERS) filters = parseFilters(m.bytes);
        }
        if (!dims || !type || !layout) throw new Error('HDF5: the object is not a dataset');
        return { dims, type, layout, filters };
    }

    /**
     * The values of a dataset as float32: the whole of a 1-D or 2-D one, or one `index` along the first
     * axis of a 3-D one (a 2-D slab). Fill values are the caller's to interpret.
     */
    async floats(ds: Hdf5Dataset, index?: number): Promise<Float32Array> {
        if (ds.type.cls !== 1 || ds.type.size !== 4 || !ds.type.littleEndian) unsupported('a dataset that is not little-endian float32');
        const slab = index === undefined ? ds.dims : ds.dims.slice(1);
        const count = slab.reduce((a, b) => a * b, 1);
        if (ds.layout.kind === 'contiguous') {
            const skip = index === undefined ? 0 : index * count * 4;
            return toFloats(await this.read(ds.layout.address + skip, count * 4), count);
        }
        return this.chunked(ds, ds.layout, slab, index);
    }

    private async chunked(ds: Hdf5Dataset, layout: Extract<Layout, { kind: 'chunked' }>, slab: readonly number[], index?: number): Promise<Float32Array> {
        const rank = ds.dims.length, chunk = layout.chunk;
        if (chunk.length !== rank) throw new Error('HDF5: chunk dimensions do not match the dataspace');
        // Offsets are compared across all axes, so a slab is the chunks whose first offset lies in one range.
        const lo = new Array<number>(rank + 1).fill(0), hi = new Array<number>(rank + 1).fill(index === undefined ? Infinity : 0);
        if (index !== undefined) { lo[0] = index - (index % chunk[0]); hi[0] = lo[0] + chunk[0]; }
        const refs = await this.chunkRefs(layout.btree, rank + 1, lo, hi);
        const out = new Float32Array(slab.reduce((a, b) => a * b, 1));
        const dimsInSlab = index === undefined ? rank : rank - 1;
        const first = index === undefined ? 0 : 1;
        const stride = new Array<number>(dimsInSlab).fill(1);
        for (let d = dimsInSlab - 2; d >= 0; d--) stride[d] = stride[d + 1] * slab[d + 1];
        const chunkStride = new Array<number>(rank).fill(1);
        for (let d = rank - 2; d >= 0; d--) chunkStride[d] = chunkStride[d + 1] * chunk[d + 1];
        const chunkValues = chunkStride[0] * chunk[0];

        const fetched = await this.fetchChunks(refs);
        await Promise.all(refs.map(async (ref, k) => {
            if (ref.mask !== 0) unsupported('a chunk with a filter skipped');
            let bytes = fetched[k];
            for (const id of [...ds.filters].reverse()) {
                if (id === FILTER_DEFLATE) bytes = await inflate(bytes);
                else if (id === FILTER_SHUFFLE) bytes = unshuffle(bytes, ds.type.size);
                else unsupported(`filter ${id}`);
            }
            if (bytes.byteLength < chunkValues * 4) throw new Error('HDF5: a chunk decoded short');
            const values = toFloats(bytes, chunkValues);
            // Copy this chunk's cells that fall inside the slab; edge chunks are stored whole and may overhang.
            const origin = ref.offset;
            const base = index === undefined ? 0 : (index - origin[0]) * chunkStride[0];
            copyBlock(values, base, chunkStride.slice(first), chunk.slice(first), out, stride, slab, origin.slice(first));
        }));
        return out;
    }

    /** The chunks whose offsets lie in `[lo, hi)`, found by descending the version 1 B-tree. */
    private async chunkRefs(address: number, dimensionality: number, lo: readonly number[], hi: readonly number[]): Promise<ChunkRef[]> {
        const keySize = 8 + 8 * dimensionality;
        const span = 24 + (2 * BTREE_K + 1) * keySize + 2 * BTREE_K * 8;
        const c = new Cursor(await this.read(address, span));
        c.signature('TREE', 'a chunk B-tree node');
        if (c.u8() !== 1) unsupported('a B-tree that does not index chunks');
        const level = c.u8(), used = c.u16();
        if (used > 2 * BTREE_K) unsupported('a B-tree node larger than the default');
        c.skip(16);
        const keys: number[][] = [], sizes: number[] = [], masks: number[] = [], children: number[] = [];
        for (let i = 0; i <= used; i++) {
            const size = c.u32(), mask = c.u32();
            const offset: number[] = [];
            for (let d = 0; d < dimensionality; d++) offset.push(c.u64());
            keys.push(offset); sizes.push(size); masks.push(mask);
            if (i < used) children.push(c.u64());
        }
        const refs: Promise<ChunkRef[]>[] = [];
        for (let i = 0; i < used; i++) {
            if (level > 0) {
                // A child covers the offsets from its key up to the next one.
                if (compare(keys[i + 1], lo) > 0 && compare(keys[i], hi) < 0) refs.push(this.chunkRefs(children[i], dimensionality, lo, hi));
            } else if (compare(keys[i], lo) >= 0 && compare(keys[i], hi) < 0) {
                refs.push(Promise.resolve([{ offset: keys[i].slice(0, -1), size: sizes[i], mask: masks[i], address: children[i] }]));
            }
        }
        return (await Promise.all(refs)).flat();
    }

    /** The bytes of every chunk, neighbouring chunks in one request. */
    private async fetchChunks(refs: readonly ChunkRef[]): Promise<Uint8Array[]> {
        const order = refs.map((_, k) => k).sort((a, b) => refs[a].address - refs[b].address);
        const out = new Array<Uint8Array>(refs.length);
        const requests: Promise<void>[] = [];
        for (let i = 0; i < order.length;) {
            const start = refs[order[i]].address;
            let end = start + refs[order[i]].size, j = i + 1;
            while (j < order.length && refs[order[j]].address - end <= CHUNK_GAP_BYTES
                && refs[order[j]].address + refs[order[j]].size - start <= MAX_REQUEST_BYTES) {
                end = Math.max(end, refs[order[j]].address + refs[order[j]].size);
                j++;
            }
            const members = order.slice(i, j);
            requests.push(this.read(start, end - start).then((block) => {
                for (const k of members) out[k] = block.subarray(refs[k].address - start, refs[k].address - start + refs[k].size);
            }));
            i = j;
        }
        await Promise.all(requests);
        return out;
    }
}

/** Copy the part of one chunk that lies inside the slab, row by row along the last axis. */
function copyBlock(
    values: Float32Array, base: number, chunkStride: readonly number[], chunkDims: readonly number[],
    out: Float32Array, stride: readonly number[], slab: readonly number[], origin: readonly number[],
): void {
    const rank = slab.length;
    const extent = chunkDims.map((n, d) => Math.max(0, Math.min(n, slab[d] - origin[d])));
    const index = new Array<number>(rank).fill(0);
    const rows = extent.slice(0, -1).reduce((a, b) => a * b, 1);
    for (let r = 0; r < rows; r++) {
        let from = base, to = 0;
        for (let d = 0; d < rank - 1; d++) { from += index[d] * chunkStride[d]; to += (origin[d] + index[d]) * stride[d]; }
        to += origin[rank - 1];
        out.set(values.subarray(from, from + extent[rank - 1]), to);
        for (let d = rank - 2; d >= 0; d--) { if (++index[d] < extent[d]) break; index[d] = 0; }
    }
}

function parseLink(bytes: Uint8Array): { name: string; address: number } | null {
    const c = new Cursor(bytes);
    if (c.u8() !== 1) unsupported('a link message that is not version 1');
    const flags = c.u8();
    const type = flags & 0x08 ? c.u8() : 0;
    if (flags & 0x04) c.skip(8);
    if (flags & 0x10) c.skip(1);
    const length = c.uint(1 << (flags & 3));
    const name = new TextDecoder().decode(c.take(length));
    return type === 0 ? { name, address: c.u64() } : null;
}

function parseDataspace(bytes: Uint8Array): number[] {
    const c = new Cursor(bytes);
    const version = c.u8(), rank = c.u8(), flags = c.u8();
    if (version === 1) c.skip(5); else if (version === 2) c.skip(1); else unsupported(`dataspace version ${version}`);
    const dims: number[] = [];
    for (let i = 0; i < rank; i++) dims.push(c.u64());
    void flags;
    return dims;
}

function parseDatatype(bytes: Uint8Array): Hdf5Type {
    const c = new Cursor(bytes);
    const first = c.u8(), bits = c.u8();
    c.skip(2);
    return { cls: first & 0x0f, size: c.u32(), littleEndian: (bits & 0x01) === 0 };
}

function parseLayout(bytes: Uint8Array): Layout {
    const c = new Cursor(bytes);
    const version = c.u8();
    if (version !== 3) unsupported(`data layout version ${version}`);
    const kind = c.u8();
    if (kind === 1) return { kind: 'contiguous', address: c.u64(), size: c.u64() };
    if (kind !== 2) unsupported(`data layout class ${kind}`);
    const dimensionality = c.u8(), btree = c.u64();
    const chunk: number[] = [];
    for (let i = 0; i < dimensionality; i++) chunk.push(c.u32());
    // The last "dimension" is the element size.
    return { kind: 'chunked', btree, chunk: chunk.slice(0, -1) };
}

function parseFilters(bytes: Uint8Array): number[] {
    const c = new Cursor(bytes);
    const version = c.u8(), count = c.u8();
    if (version === 1) c.skip(6); else if (version !== 2) unsupported(`filter pipeline version ${version}`);
    const ids: number[] = [];
    for (let i = 0; i < count; i++) {
        const id = c.u16();
        const nameLength = version === 1 || id >= 256 ? c.u16() : 0;
        c.skip(2);
        const values = c.u16();
        c.skip(version === 1 ? Math.ceil(nameLength / 8) * 8 : nameLength);
        c.skip(4 * values);
        if (version === 1 && values % 2) c.skip(4);
        ids.push(id);
    }
    return ids;
}
