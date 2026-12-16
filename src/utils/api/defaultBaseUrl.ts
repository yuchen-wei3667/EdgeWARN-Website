/**
 * Default unified API base URL used when no saved/last-used endpoint exists: the same-origin `/edgewarn-api` proxy,
 * which forwards to `EDGEWARN_API_UPSTREAM`. `NEXT_PUBLIC_EDGEWARN_API_URL` (build time) points the browser at another server.
 * Kept out of `endpoint-cache.ts` (a client module) so server routes get the string itself.
 */
export const DEFAULT_API_BASE_URL = process.env.NEXT_PUBLIC_EDGEWARN_API_URL || '/edgewarn-api';
