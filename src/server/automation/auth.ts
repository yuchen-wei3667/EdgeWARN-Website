import { createHash, timingSafeEqual } from 'node:crypto';
import { AUTH_KEY_MIN_LENGTH, AUTH_RATE_LIMIT, TOKEN_RATE_LIMIT } from '@/config/automation';
import { isValidToken, issueToken } from './authToken';
import { automationJson } from './http';
import { rateLimit, type RateLimit } from './rateLimit';

interface AuthDeps {
  key?: string;
  now?: number;
  /** True when image routes need no `auth_token`. Defaults to `devSkipsAuth()`. */
  dev?: boolean;
}

/**
 * True under `next dev` (`NODE_ENV=development`, which `next build` and `next start` never set),
 * unless `ENABLE_AUTH_ON_DEV_SERVER` is `1` or `true`, which makes the dev server check tokens too.
 */
function devSkipsAuth(): boolean {
  const enabled = process.env.ENABLE_AUTH_ON_DEV_SERVER;
  return process.env.NODE_ENV === 'development' && enabled !== '1' && enabled !== 'true';
}

/** The configured key, or null when it is unset or too short to use. */
function usableKey(deps?: AuthDeps): string | null {
  const key = deps?.key ?? process.env.AUTOMATION_AUTH_KEY;
  return key && key.length >= AUTH_KEY_MIN_LENGTH ? key : null;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest();

/** The bearer secret of `Authorization`, or null when the header is missing or not `Bearer`. */
function bearer(request: Request): string | null {
  const match = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '');
  return match ? match[1] : null;
}

/** The 401, 429 or 503 to send, or the issued token as a 200. The body of POST /automation/auth. */
export function serveAuth(request: Request, deps?: AuthDeps): Response {
  const key = usableKey(deps);
  if (!key) return automationJson(503, { error: 'Automation authentication is not configured on this server.' });
  const now = deps?.now ?? Date.now();

  const offered = bearer(request);
  if (offered !== null && timingSafeEqual(sha256(offered), sha256(key))) {
    // One key, so one count for the whole server; the key itself is never the map key. Subjects are
    // held apart from client addresses, so wrong keys counted by address under the same limit can
    // never fill this count.
    const limited = rateLimit(request, AUTH_RATE_LIMIT, now, '');
    if (limited) return limited;
    const { token, expiresAt } = issueToken(key, now);
    return automationJson(200, { token, expiresAt: new Date(expiresAt).toISOString() });
  }

  const limited = rateLimit(request, AUTH_RATE_LIMIT, now);
  if (limited) return limited;
  return automationJson(401, { error: 'A valid automation key is required.' }, { 'WWW-Authenticate': 'Bearer' });
}

/**
 * Null when `auth_token` is valid and under `TOKEN_RATE_LIMIT`. Otherwise the 401 or 429 to send;
 * `limit` is the route's own limit, for requests without a valid token. With no usable key
 * configured every token is invalid. The dev server skips the token and applies only `limit`,
 * unless `ENABLE_AUTH_ON_DEV_SERVER` is set (see `devSkipsAuth`).
 */
export function requireAutomationToken(request: Request, limit: RateLimit, deps?: AuthDeps): Response | null {
  const now = deps?.now ?? Date.now();
  if (deps?.dev ?? devSkipsAuth()) return rateLimit(request, limit, now);
  const key = usableKey(deps);
  const token = new URL(request.url).searchParams.get('auth_token');
  if (key && token && isValidToken(key, token, now)) return rateLimit(request, TOKEN_RATE_LIMIT, now, token);

  const limited = rateLimit(request, limit, now);
  if (limited) return limited;
  return automationJson(401, { error: 'A valid auth_token is required. Get one from POST /automation/auth.' });
}
