/** In-memory stand-in for Cache Storage. `put` drains the response body like the real thing. */
export class FakeCache {
    entries = new Map();
    headers = new Map();
    failPut = false;
    async keys() { return [...this.entries.keys()].map(url => ({ url })); }
    async match(url) {
        const bytes = this.entries.get(url);
        return bytes ? new Response(bytes.slice(), { headers: this.headers.get(url) }) : undefined;
    }
    async put(url, response) {
        if (this.failPut) throw new DOMException('quota', 'QuotaExceededError');
        const bytes = new Uint8Array(await response.arrayBuffer());
        this.entries.set(url, bytes);
        this.headers.set(url, new Headers(response.headers));
    }
    async delete(url) { this.headers.delete(url); return this.entries.delete(url); }
}

export class FakeCacheStorage {
    caches = new Map();
    throwOnOpen = false;
    async open(name) {
        if (this.throwOnOpen) throw new Error('SecurityError');
        if (!this.caches.has(name)) this.caches.set(name, new FakeCache());
        return this.caches.get(name);
    }
    async keys() { return [...this.caches.keys()]; }
    async delete(name) { return this.caches.delete(name); }
}

/** A fetch that serves `files` (url -> Uint8Array) in `chunk`-byte pieces and records calls. */
export function makeFetch(files, { chunk = 4096 } = {}) {
    const calls = [];
    const fetcher = async (url, init = {}) => {
        calls.push(url);
        const body = files.get(url);
        if (!body) return new Response('missing', { status: 404 });
        let pos = 0;
        let errored = false;
        const stream = new ReadableStream({
            start(controller) {
                init.signal?.addEventListener('abort', () => {
                    errored = true;
                    try { controller.error(new DOMException('Aborted', 'AbortError')); } catch { /* already closed */ }
                });
            },
            pull(controller) {
                if (errored) return;
                if (init.signal?.aborted) { controller.error(new DOMException('Aborted', 'AbortError')); return; }
                if (pos >= body.length) { controller.close(); return; }
                controller.enqueue(new Uint8Array(body.subarray(pos, pos + chunk)));
                pos += chunk;
            },
        }, { highWaterMark: 0 });
        return new Response(stream, { status: 200 });
    };
    return { fetcher, calls };
}

export const until = async (predicate, { timeout = 2000 } = {}) => {
    const start = Date.now();
    while (!predicate()) {
        if (Date.now() - start > timeout) throw new Error('timed out waiting for condition');
        await new Promise((r) => setTimeout(r, 2));
    }
};
