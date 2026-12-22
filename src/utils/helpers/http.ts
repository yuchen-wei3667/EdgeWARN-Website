/** Fetch retry policy shared by the raster stacks' job runners. Imports nothing (see `format.ts`). */

/** True for an HTTP status worth retrying: a server error, a rate limit (429) or a request timeout (408). */
const isRetryableStatus = (status: number): boolean => status >= 500 || status === 429 || status === 408;

/**
 * True for a fetch failure worth retrying: an `HttpError` (the stack's own error class carrying the
 * response status) with a retryable status, or a network failure (fetch rejects with a TypeError).
 * A missing file or corrupt data is not.
 */
export function isRetryableFetchError(error: unknown, HttpError: abstract new (...args: never[]) => { status: number }): boolean {
    if (error instanceof HttpError) return isRetryableStatus(error.status);
    return error instanceof TypeError;
}

/**
 * `fetch` that neither reads nor writes the browser's HTTP cache, for NOAA files the map keeps in caches of its own.
 * Chrome lets one request at a time write a URL's cache entry, so parallel range requests for one file would run one
 * after another, and every file would be stored twice.
 */
export const uncachedFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: 'no-store' });
