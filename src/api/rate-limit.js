/**
 * Bounded in-memory sliding-window rate limiter for authentication and join-code endpoints.
 */

const BUCKETS = new Map();
const MAX_BUCKETS = 2000;

export function getClientKey(req) {
  const fwd = req.headers.get('x-forwarded-for') || '';
  const ip = fwd.split(',')[0].trim() || req.headers.get('x-nf-client-connection-ip') || 'local';
  return ip;
}

/**
 * Checks whether a request key is within the allowed rate limit.
 * @param {string} key
 * @param {{ windowMs?: number, max?: number }} opts
 * @returns {{ allowed: boolean, retryAfterSec: number }}
 */
export function checkRateLimit(key, { windowMs = 60_000, max = 30 } = {}) {
  const now = Date.now();
  const cutoff = now - windowMs;
  let timestamps = BUCKETS.get(key);
  if (!timestamps) {
    if (BUCKETS.size >= MAX_BUCKETS) {
      const oldestKey = BUCKETS.keys().next().value;
      BUCKETS.delete(oldestKey);
    }
    timestamps = [];
    BUCKETS.set(key, timestamps);
  }

  while (timestamps.length > 0 && timestamps[0] <= cutoff) {
    timestamps.shift();
  }

  if (timestamps.length >= max) {
    const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(now);
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimits() {
  BUCKETS.clear();
}
