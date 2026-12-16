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
