/** The error a timed-out load rejects with. Distinct from an AbortError, which means the caller gave up. */
class LoadTimeoutError extends Error {
  constructor(ms: number) {
    super(`Timed out after ${ms} ms`);
    this.name = 'TimeoutError';
  }
}

export const isLoadTimeout = (error: unknown): boolean => error instanceof LoadTimeoutError;

/**
 * Run `work` with a signal that aborts when `outer` aborts or `ms` elapses, and reject with LoadTimeoutError
 * once `ms` elapses even if `work` ignores its signal. A request that never settles therefore always ends.
 */
export function settleWithin<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, outer: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const onAbort = () => controller.abort(outer.reason);
  if (outer.aborted) controller.abort(outer.reason);
  else outer.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new LoadTimeoutError(ms);
      controller.abort(error);
      reject(error);
    }, ms);
  });
  return Promise.race([work(controller.signal), deadline]).finally(() => {
    clearTimeout(timer);
    outer.removeEventListener('abort', onAbort);
  });
}
