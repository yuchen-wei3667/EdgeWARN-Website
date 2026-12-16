/**
 * Privacy-safe Umami analytics helper.
 *
 * Design rules:
 * - Categorical custom-event properties only — never coords, search text, names.
 * - `url` is reduced to the pathname plus the five standard UTM parameters, and `referrer` to the
 *   pathname (same origin) or the origin (external), by the `umamiBeforeSend` scrubber (fail-closed).
 * - No `identify()`, no persistent visitor IDs, no replay/recorder, no
 *   `data-performance`. Tracker honors DNT via `data-do-not-track="true"`.
 */

type UmamiEventData = Record<string, string | number | boolean>;

const COORD_LIKE_KEY_RE =
  /^(lat|lon|lng|latitude|longitude|bbox|coords?|location|query|^q$|address|focusCell|zoom)$/i;

/** The only query parameters analytics may keep. An exact list, so `utm_email` and the like are dropped. */
const UTM_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];

/** Parse a web address, or null when it is malformed or not http(s). */
function parseWebUrl(raw: string, origin: string): URL | null {
  try {
    const url = new URL(raw, origin);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/**
 * Reduce a page URL to its pathname plus the allowlisted UTM parameters (first value of each, in list order).
 * Empty input is returned unchanged; anything unusable becomes "/".
 */
export function scrubUmamiUrl(raw: unknown, origin = 'http://localhost'): unknown {
  if (raw === undefined || raw === null || raw === '') return raw;
  const url = typeof raw === 'string' ? parseWebUrl(raw, origin) : null;
  if (!url) return '/';
  const kept = new URLSearchParams();
  for (const name of UTM_PARAMS) {
    const value = url.searchParams.get(name);
    if (value) kept.set(name, value);
  }
  const query = kept.toString();
  return query ? `${url.pathname}?${query}` : url.pathname;
}

/**
 * Reduce a referrer to its pathname when same-origin, or to its origin when external.
 * Empty input is returned unchanged; anything unusable becomes "" (no referrer).
 */
export function scrubUmamiReferrer(raw: unknown, origin = 'http://localhost'): unknown {
  if (raw === undefined || raw === null || raw === '') return raw;
  const url = typeof raw === 'string' ? parseWebUrl(raw, origin) : null;
  if (!url) return '';
  return url.origin === origin ? url.pathname : url.origin;
}

interface UmamiSendPayload {
  url?: unknown;
  referrer?: unknown;
  title?: unknown;
  name?: unknown;
  data?: Record<string, unknown> | null;
  [key: string]: unknown;
}

/**
 * Scrub a tracker payload before send. Mutates the payload in place (dropping
 * coord-like `data` keys) and returns it, or `false` to drop the hit.
 */
export function scrubUmamiPayload<T extends UmamiSendPayload>(
  payload: T,
  origin?: string,
): T | false {
  try {
    if (!payload || typeof payload !== "object") return false;
    if (payload.url !== undefined) {
      payload.url = scrubUmamiUrl(payload.url, origin);
    }
    if (payload.referrer !== undefined) {
      payload.referrer = scrubUmamiReferrer(payload.referrer, origin);
    }
    const data = payload.data;
    if (data && typeof data === "object") {
      for (const key of Object.keys(data)) {
        if (COORD_LIKE_KEY_RE.test(key)) {
          delete (data as Record<string, unknown>)[key];
        }
      }
    }
    return payload;
  } catch {
    return false;
  }
}

/**
 * Build a `data-before-send` handler. Besides scrubbing, it drops a pageview (an event with no name) on the
 * same path as the last one: the tracker sees every query change as a new page, and the map and dashboard
 * rewrite their query on each pan or location change.
 */
export function createUmamiBeforeSend(getOrigin: () => string | undefined) {
  let lastPath: string | null = null;
  return function umamiBeforeSend(
    type: string,
    payload: UmamiSendPayload,
  ): UmamiSendPayload | false {
    try {
      const out = scrubUmamiPayload(payload, getOrigin());
      if (out && type === 'event' && !out.name) {
        const path = String(out.url).split('?')[0];
        if (path === lastPath) return false;
        lastPath = path;
      }
      return out;
    } catch {
      return false;
    }
  };
}

/**
 * The handler above as plain browser JavaScript, inlined by layout.tsx so it exists before the tracker loads.
 * `tests/umami-scrub.test.mjs` runs both versions on the same cases; change them together.
 * - The first line drops every hit if the rest fails to run: the tracker sends raw URLs when no handler exists.
 * - Strict mode makes a failed write to the payload throw (and drop the hit) instead of being ignored.
 */
export const UMAMI_BEFORE_SEND_SCRIPT = `
window.umamiBeforeSend = function () { return false; };
window.umamiBeforeSend = (function () {
  "use strict";
  var utmParams = ${JSON.stringify(UTM_PARAMS)};
  var coordLikeKey = ${COORD_LIKE_KEY_RE};
  var lastPath = null;
  function isEmpty(raw) { return raw === undefined || raw === null || raw === ""; }
  function parseWebUrl(raw) {
    if (typeof raw !== "string") return null;
    try {
      var url = new URL(raw, window.location.origin);
      return /^https?:$/.test(url.protocol) ? url : null;
    } catch (e) { return null; }
  }
  function scrubUrl(raw) {
    if (isEmpty(raw)) return raw;
    var url = parseWebUrl(raw);
    if (!url) return "/";
    var kept = new URLSearchParams();
    utmParams.forEach(function (name) {
      var value = url.searchParams.get(name);
      if (value) kept.set(name, value);
    });
    var query = kept.toString();
    return query ? url.pathname + "?" + query : url.pathname;
  }
  function scrubReferrer(raw) {
    if (isEmpty(raw)) return raw;
    var url = parseWebUrl(raw);
    if (!url) return "";
    return url.origin === window.location.origin ? url.pathname : url.origin;
  }
  return function (type, payload) {
    try {
      if (!payload || typeof payload !== "object") return false;
      if (payload.url !== undefined) payload.url = scrubUrl(payload.url);
      if (payload.referrer !== undefined) payload.referrer = scrubReferrer(payload.referrer);
      var data = payload.data;
      if (data && typeof data === "object") {
        Object.keys(data).forEach(function (key) {
          if (coordLikeKey.test(key)) delete data[key];
        });
      }
      if (type === "event" && !payload.name) {
        var path = String(payload.url).split("?")[0];
        if (path === lastPath) return false;
        lastPath = path;
      }
      return payload;
    } catch (e) { return false; }
  };
})();
`;

// The inline script normally registered the handler already; keep it, since it holds the last path sent.
if (typeof window !== "undefined") {
  const target = window as unknown as Record<string, unknown>;
  if (typeof target.umamiBeforeSend !== 'function') {
    target.umamiBeforeSend = createUmamiBeforeSend(() => window.location.origin);
  }
}

declare global {
  interface Window {
    umami?: {
      track: (name: string, data?: UmamiEventData) => void;
    };
  }
}

/**
 * Fire a categorical custom event. Safe no-op when telemetry is disabled,
 * the website ID is missing, or the tracker is blocked/absent — never breaks UI.
 */
export function trackEvent(name: string, data?: UmamiEventData): void {
  if (typeof window === "undefined") return;
  if (process.env.NEXT_PUBLIC_UMAMI_ENABLED === "false") return;
  if (!process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID) return;
  try {
    window.umami?.track(name, data);
  } catch {
    /* never break UI for analytics */
  }
}
