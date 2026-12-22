interface ByteBackend {
    count(): Promise<number>;
    getBytes(offset: number, size: number): Promise<Uint8Array>;
    close(): Promise<void>;
}

/**
 * Joins reads of one file that are asked for in the same turn and lie within `gapBytes` of each other into one read of
 * at most `maxBytes`, and hands each caller its slice.
 *
 * A cross section asks for many tiny ranges: an index entry of about 150 bytes a level, 14 KB apart, then about 1 KB of
 * data a chunk row, 12 KB apart. The browser keeps six connections to the bucket, so each of those costs a sixth of a
 * round trip, longer than the bytes between them take to download. The byte source under this merges only across 2 KB.
 */
export function mergingBackend(inner: ByteBackend, gapBytes: number, maxBytes: number): ByteBackend {
    interface Read { offset: number; size: number; resolve: (bytes: Uint8Array) => void; reject: (error: unknown) => void }
    let queued: Read[] = [];
    const flush = () => {
        const reads = queued.sort((a, b) => a.offset - b.offset);
        queued = [];
        for (let first = 0; first < reads.length;) {
            const from = reads[first].offset;
            let to = from + reads[first].size;
            let next = first + 1;
            for (; next < reads.length; next++) {
                const end = Math.max(to, reads[next].offset + reads[next].size);
                if (reads[next].offset - to > gapBytes || end - from > maxBytes) break;
                to = end;
            }
            const group = reads.slice(first, next);
            inner.getBytes(from, to - from).then((bytes) => {
                for (const read of group) read.resolve(bytes.subarray(read.offset - from, read.offset - from + read.size));
            }, (error) => { for (const read of group) read.reject(error); });
            first = next;
        }
    };
    return {
        count: () => inner.count(),
        close: () => inner.close(),
        getBytes: (offset, size) => new Promise((resolve, reject) => {
            queued.push({ offset, size, resolve, reject });
            // A timer, not a microtask: the variables reach the same step of the reader a few microtasks apart.
            if (queued.length === 1) setTimeout(flush, 0);
        }),
    };
}
