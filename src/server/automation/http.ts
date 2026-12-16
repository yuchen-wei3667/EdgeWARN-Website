const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export function automationJson(status: number, body: object, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** A source the card needs could not be had. `source` names it in the 502: "NWS", "MRMS listing", "basemap". */
export class UpstreamError extends Error {
  readonly source: string;

  constructor(source: string, cause?: unknown) {
    super(`${source} failed`, { cause });
    this.source = source;
  }
}

/**
 * The answer for a request that failed upstream: 504 once its deadline (`signal`) has passed, 502 naming
 * the source otherwise. Anything that is not an upstream failure is rethrown.
 */
export function upstreamFailure(error: unknown, signal: AbortSignal): Response {
  if (signal.aborted) return automationJson(504, { error: 'The card took too long to make. Try again in a minute.' });
  if (error instanceof UpstreamError) {
    return automationJson(502, { error: `${error.source} is unavailable. Try again in a few minutes.`, source: error.source });
  }
  throw error;
}

/** Headers for a card JPEG: shown in the browser, or saved when `download` is set. */
export function jpegHeaders(filename: string, download = false): Record<string, string> {
  return {
    ...NO_STORE,
    'Content-Type': 'image/jpeg',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
  };
}

/** Gives up when `signal` aborts, even when the work it wraps takes no signal of its own. */
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    work.then(resolve, reject);
  });
}
