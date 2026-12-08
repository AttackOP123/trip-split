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

/**
 * Atomic, cross-instance sliding/fixed-window rate limiter backed by PostgreSQL/SQLite.
 * Coordinates limits across serverless function invocations and restarts.
 * @param {object} db
 * @param {string} key
 * @param {{ windowMs?: number, max?: number }} [opts]
 * @returns {Promise<{ allowed: boolean, retryAfterSec: number }>}
 */
export async function checkPersistentRateLimit(db, key, { windowMs = 60_000, max = 30 } = {}) {
  if (!db) return checkRateLimit(key, { windowMs, max });
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nextResetIso = new Date(nowMs + windowMs).toISOString();

  const { rows } = await db.query(
    `INSERT INTO rate_limits (bucket_key, count, reset_at)
     VALUES ($1, 1, $2)
     ON CONFLICT (bucket_key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= $3 THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= $3 THEN $2 ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
    [key, nextResetIso, nowIso]
  );

  if (Math.random() < 0.05) {
    db.query('DELETE FROM rate_limits WHERE reset_at <= $1', [nowIso]).catch(() => {});
  }

  const row = rows[0];
  const count = Number(row?.count || 1);
  if (count > max) {
    const resetMs = new Date(row.reset_at).getTime();
    const retryAfterSec = Math.max(1, Math.ceil((resetMs - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}
