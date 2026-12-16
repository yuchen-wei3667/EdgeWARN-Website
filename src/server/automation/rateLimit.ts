import { isIP } from 'node:net';
import { RATE_LIMIT_MAX_CLIENTS } from '@/config/automation';
import { automationJson } from './http';

export interface RateLimit {
  max: number;
  windowMs: number;
  /** Routes with different scopes keep separate counts for the same client. */
  scope?: string;
}

/**
 * Request times per key, in two generations. A key is read from either and written to `current`; once
 * `current` is a window old it becomes `previous` and the old `previous` is dropped whole. An entry
 * therefore outlives its last request by at least one window, and nothing is ever swept one by one.
 */
interface Generations {
  current: Map<string, number[]>;
  previous: Map<string, number[]>;
  startedAt: number;
}

type Store = Map<number, Generations>;

/** Counts by client address: anyone can add to it, so it is capped (`RATE_LIMIT_MAX_CLIENTS`). */
const clients: Store = new Map();
/** Counts by a subject the server vouches for (a valid token, the key). Bounded by the issue limit. */
const subjects: Store = new Map();

function generations(store: Store, windowMs: number, now: number): Generations {
  let held = store.get(windowMs);
  if (!held) {
    held = { current: new Map(), previous: new Map(), startedAt: now };
    store.set(windowMs, held);
  }
  const age = now - held.startedAt;
  if (age >= windowMs) {
    held.previous = age >= 2 * windowMs ? new Map() : held.current;
    held.current = new Map();
    held.startedAt = now;
  }
  return held;
}

/** How many proxies of ours sit in front of the app (`AUTOMATION_TRUSTED_PROXIES`); 0 when unset or invalid. */
function trustedProxies(): number {
  const count = Number(process.env.AUTOMATION_TRUSTED_PROXIES);
  return Number.isInteger(count) && count > 0 ? count : 0;
}

/** The first four groups of an IPv6 address (its /64), or the whole address when it has an IPv4 tail. */
function ipv6Network(address: string): string {
  if (address.includes('.')) return address;
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/**
 * The caller's address, or `unknown`. Only the `X-Forwarded-For` entry our own proxy appended is read:
 * with `AUTOMATION_TRUSTED_PROXIES` proxies in front, that many from the right. Anything left of it is
 * the caller's to invent, so with no trusted proxy the header is ignored and every caller is `unknown`.
 * The entry must be an IP address; IPv6 is counted by /64.
 */
export function clientKey(request: Request): string {
  const proxies = trustedProxies();
  if (!proxies) return 'unknown';
  const hops = (request.headers.get('x-forwarded-for') ?? '').split(',');
  if (hops.length < proxies) return 'unknown';
  const hop = hops[hops.length - proxies].trim().toLowerCase().replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(hop);
  const address = mapped ? mapped[1] : hop;
  const version = isIP(address);
  if (!version) return 'unknown';
  return version === 6 ? ipv6Network(address) : address;
}

function tooMany(retryAfterMs: number): Response {
  const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return automationJson(429, { error: 'My dear fellow, might I humbly suggest that you exercise what little wit Providence has bestowed upon you and ponder why the image no longer graces your screen? Perchance it has something to do with the rather inconvenient fact that you have no business being upon this page. A revelation most elementary, though evidently beyond your present faculties.'}, { 'Retry-After': String(retryAfter) });
}

/**
 * Sliding-window limit per client, held in memory (one instance, like the JPEG
 * cache). Null means allowed; otherwise the 429 to send, with `Retry-After`. `subject` is what to
 * count by, in place of the client address (a key scope or a token); subjects are kept apart from
 * addresses, so no address can touch a subject's count. When the address store is full, an address it
 * does not hold is refused until the generation turns over.
 */
export function rateLimit(request: Request, limit: RateLimit, now = Date.now(), subject?: string): Response | null {
  const byAddress = subject === undefined;
  const held = generations(byAddress ? clients : subjects, limit.windowMs, now);
  const name = subject ?? clientKey(request);
  const key = limit.scope ? `${limit.scope}:${name}` : name;

  const known = held.current.get(key);
  const recent = (known ?? held.previous.get(key) ?? []).filter((time) => time > now - limit.windowMs);
  if (recent.length >= limit.max) return tooMany(recent[0] + limit.windowMs - now);
  if (byAddress && !known && held.current.size >= RATE_LIMIT_MAX_CLIENTS) {
    return tooMany(held.startedAt + limit.windowMs - now);
  }
  recent.push(now);
  held.current.set(key, recent);
  return null;
}

export function resetRateLimit(): void {
  clients.clear();
  subjects.clear();
}
