import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AUTH_TOKEN_TTL_MS } from '@/config/automation';

/**
 * Signed, stateless tokens for the automation image routes:
 * `base64url(expiresAt 8 bytes BE epoch ms + 16 random bytes) + "." + base64url(HMAC-SHA256)`.
 * The signing key is derived from the automation key, never the key itself.
 */

const PAYLOAD_BYTES = 24;

function signingKey(key: string): Buffer {
  return createHmac('sha256', key).update('automation-token-v1').digest();
}

function sign(key: string, payload: Buffer): Buffer {
  return createHmac('sha256', signingKey(key)).update(payload).digest();
}

/** A new signed token that expires `AUTH_TOKEN_TTL_MS` after `now`. */
export function issueToken(key: string, now: number): { token: string; expiresAt: number } {
  const expiresAt = Math.floor(now) + AUTH_TOKEN_TTL_MS;
  const payload = Buffer.alloc(PAYLOAD_BYTES);
  payload.writeBigUInt64BE(BigInt(expiresAt), 0);
  randomBytes(PAYLOAD_BYTES - 8).copy(payload, 8);
  return { token: `${payload.toString('base64url')}.${sign(key, payload).toString('base64url')}`, expiresAt };
}

/**
 * True when the token's signature was made with `key` and it has not expired. Never throws. Only the
 * canonical spelling is valid, since the token rate limit counts by the token string.
 */
export function isValidToken(key: string, token: string, now: number): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const payload = Buffer.from(parts[0], 'base64url');
    const signature = Buffer.from(parts[1], 'base64url');
    if (payload.length !== PAYLOAD_BYTES) return false;
    if (`${payload.toString('base64url')}.${signature.toString('base64url')}` !== token) return false;
    const expected = sign(key, payload);
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return false;
    return now < Number(payload.readBigUInt64BE(0));
  } catch {
    return false;
  }
}
