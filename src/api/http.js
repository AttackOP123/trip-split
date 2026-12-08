/**
 * Shared HTTP response builders, JSON body parser, rate-limit enforcer, and central error mapper.
 */

import { API_LIMITS, COMMON_SECURITY_HEADERS } from '../shared/constants.js';
import { AppError, ConflictError } from '../shared/errors.js';
import { checkPersistentRateLimit } from './rate-limit.js';

export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  ...COMMON_SECURITY_HEADERS
});

/**
 * Builds a JSON Web `Response` with `no-store` caching and strict security headers.
 * @param {unknown} data
 * @param {number} [status=200]
 * @param {Record<string, string>} [extraHeaders={}]
 * @returns {Response}
 */
export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

/**
 * Builds an attachment file-download `Response` (CSV or JSON) with security headers.
 * @param {string} content
 * @param {{ contentType: string, filename: string }} opts
 * @returns {Response}
 */
export function fileDownloadResponse(content, { contentType, filename }) {
  return new Response(content, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS
    }
  });
}

/**
 * Parses and validates a JSON object request body within size limits; throws `AppError` on failure.
 * @param {Request} req
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readJsonBody(req) {
  let text = '';
  try {
    text = await req.text();
  } catch {
    throw new AppError(400, 'Invalid JSON payload.');
  }
  if (!text) return {};
  if (Buffer.byteLength(text, 'utf8') > API_LIMITS.MAX_JSON_BODY_BYTES) {
    throw new AppError(413, 'Request body too large (max 128 KB).');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError(400, 'Invalid JSON payload.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(400, 'Invalid JSON payload.');
  }
  return parsed;
}

/**
 * Enforces a persistent rate limit and throws `AppError(429)` with `Retry-After` headers when exceeded.
 * @param {object} db
 * @param {string} key
 * @param {{ windowMs?: number, max?: number }} opts
 * @param {string} message
 * @returns {Promise<void>}
 */
export async function enforceRateLimit(db, key, opts, message) {
  const rl = await checkPersistentRateLimit(db, key, opts);
  if (!rl.allowed) {
    throw new AppError(429, message, { headers: { 'Retry-After': String(rl.retryAfterSec) } });
  }
}

/**
 * Maps `ConflictError`, `AppError`, and unexpected errors into uniform JSON HTTP responses.
 * @param {unknown} err
 * @param {{ repo?: object, joinCode?: string, caller?: object, serializeSnapshot?: Function }} [ctx={}]
 * @returns {Promise<Response>}
 */
export async function errorToResponse(err, { repo, joinCode, caller, serializeSnapshot } = {}) {
  if (err instanceof ConflictError || err?.status === 409) {
    const latest = repo && joinCode ? await repo.getTripSnapshotByCode(joinCode) : null;
    if (latest && caller && serializeSnapshot) {
      return json(
        {
          error: err.message,
          conflict: true,
          latestVersion: latest.trip.version,
          snapshot: await serializeSnapshot(latest, caller, false)
        },
        409
      );
    }
    return json({ error: err.message, ...(err.extras || {}) }, 409);
  }

  if (err instanceof AppError) {
    const { headers = {}, ...bodyExtras } = err.extras || {};
    return json({ error: err.message, ...bodyExtras }, err.status, headers);
  }

  if (err?.status && err.status >= 400 && err.status < 500) {
    return json({ error: err.message }, err.status);
  }

  console.error('Unhandled API error:', err?.stack || err?.message || err);
  return json({ error: 'Internal server error.' }, 500);
}
