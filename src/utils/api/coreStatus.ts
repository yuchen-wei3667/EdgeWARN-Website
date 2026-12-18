import { EDGEWARN_API_ROUTES, EDGEWARN_CORE_STATE_HEADER } from '@/config/api';

/**
 * Why the map is running without EdgeWARN Core. `not-configured`: the site was never pointed at a Core (or it was
 * turned off). `unreachable`: a Core was set up, by the operator or in the connection panel, and did not answer.
 * `no-frames`: Core answered with an empty frame list, as it does before its first storm snapshot is written.
 */
export type CoreAvailability = 'not-configured' | 'unreachable' | 'no-frames';

/** How long the probe waits before calling Core unreachable. */
const CORE_PROBE_TIMEOUT_MS = 8_000;

export const CORE_AVAILABILITY_TEXT: Record<CoreAvailability, string> = {
    'not-configured': 'EdgeWARN-Core is not configured',
    unreachable: 'EdgeWARN-Core is unreachable',
    'no-frames': 'EdgeWARN-Core has no frames yet',
};

/** What the map does without Core, said once under the state. */
export const CORE_FALLBACK_DETAIL = 'Showing the latest MRMS scans from NOAA. Storm cells, StormProb and the live alert feed need EdgeWARN-Core.';

/**
 * Ask Core's health route why the last request failed. Only the site's own proxy can say "not configured" (it adds
 * {@link EDGEWARN_CORE_STATE_HEADER}); every other failure, including a server typed into the connection panel that
 * does not answer, is "unreachable". A Core that answers its health check but failed the frame list counts as
 * unreachable too: the map has nothing from it to show.
 */
export async function probeCoreAvailability(apiUrl: string, fetcher: typeof fetch = fetch): Promise<CoreAvailability> {
    try {
        const response = await fetcher(`${apiUrl.replace(/\/$/, '')}${EDGEWARN_API_ROUTES.health}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(CORE_PROBE_TIMEOUT_MS),
        });
        return response.headers.get(EDGEWARN_CORE_STATE_HEADER) === 'not-configured' ? 'not-configured' : 'unreachable';
    } catch {
        return 'unreachable';
    }
}

/**
 * Reject after `ms` when `work` has not settled. The EdgeWARN client has no timeout of its own, and the proxy waits
 * 30 s for a Core that never answers; the map should not sit on "Connecting" that long before it falls back.
 */
export function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
