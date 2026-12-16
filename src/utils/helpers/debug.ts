const isDev = process.env.NODE_ENV !== 'production';

/**
 * Development-only logger. No-ops in production builds so hot-path and
 * payload logging never ships. Prefer this over direct `console.log`.
 *
 * @param scope - short tag identifying the source, e.g. 'WPC', 'NWS'
 */
export function debugLog(scope: string, ...args: unknown[]): void {
    if (!isDev) return;
    console.log(`[${scope}]`, ...args);
}
