/**
 * Limits for `/api/geocode`, the server-side proxy to Nominatim (OpenStreetMap). Nominatim's usage
 * policy allows at most one request per second from the whole site and bans addresses that go over it,
 * so every limit here protects place search for all users, not just the caller.
 * https://operations.osmfoundation.org/policies/nominatim/
 */

/** Gap kept between two requests to Nominatim, whoever asks. */
export const NOMINATIM_MIN_INTERVAL_MS = 1100;
/** Searches allowed to queue for that gap; past it the route answers 429 at once instead of piling up. */
export const NOMINATIM_MAX_WAITING = 8;
/** Results per normalised query, kept in memory (and in Next's fetch cache) this long. */
export const GEOCODE_CACHE_TTL_MS = 60 * 60 * 1000;
/** Queries the in-memory cache holds at most; past it the oldest is dropped. */
export const GEOCODE_CACHE_MAX_ENTRIES = 2000;
/** Shortest and longest query sent on; anything else is answered with no rows and never reaches Nominatim. */
export const GEOCODE_QUERY_MIN_LENGTH = 3;
export const GEOCODE_QUERY_MAX_LENGTH = 120;
/**
 * Searches one client may make per window, counted only when the client's address is known
 * (`AUTOMATION_TRUSTED_PROXIES` set). A typed search sends a few requests as the box fills.
 */
export const GEOCODE_RATE_LIMIT = { max: 30, windowMs: 60_000, scope: 'geocode' } as const;
/**
 * The User-Agent Nominatim sees. The policy asks for one that identifies the application and a way to
 * reach its operator; `NOMINATIM_USER_AGENT` overrides it, for example to add a contact email.
 */
export const NOMINATIM_USER_AGENT = 'EdgeWARN-Website/1.0 (self-hosted)';
