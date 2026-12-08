/**
 * Text sanitization, calendar date validation, join-code normalization, and identity formatting helpers.
 */

import { LIMITS } from '../constants.js';

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const DATE_ONLY_LEN = 10;

/**
 * Strips ASCII control characters and normalizes whitespace.
 * @param {unknown} value
 * @param {number} [maxLen=LIMITS.MAX_TEXT]
 * @returns {string}
 */
export function cleanText(value, maxLen = LIMITS.MAX_TEXT) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Normalizes multi-line notes safely while stripping control characters.
 * @param {unknown} value
 * @param {number} [maxLen=LIMITS.MAX_NOTES]
 * @returns {string}
 */
export function cleanNotes(value, maxLen = LIMITS.MAX_NOTES) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

/**
 * Ensures text contains at least one letter or digit (rejects punctuation-only strings like "---").
 * @param {string} str
 * @returns {boolean}
 */
export function hasReadableChars(str) {
  return /[\p{L}\p{N}]/u.test(str);
}

/**
 * Normalizes and validates a join code (strips spaces/hyphens, 4-16 uppercase chars).
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeJoinCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[A-Z0-9_]{4,16}$/.test(code)) return null;
  return code;
}

/**
 * Formats an 8-character join code as XXXX-XXXX for readable display.
 * @param {string} code
 * @returns {string}
 */
export function formatJoinCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

/**
 * Produces unambiguous display names when multiple trip members share the same name.
 * @param {Array<{ id: string, name: string }>} members
 * @returns {Map<string, string>}
 */
export function buildMemberDisplayMap(members) {
  const counts = new Map();
  for (const m of members || []) {
    const key = String(m.name || '').trim().toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const seen = new Map();
  const displayMap = new Map();
  for (const m of members || []) {
    const key = String(m.name || '').trim().toLowerCase();
    if (counts.get(key) > 1) {
      const idx = (seen.get(key) || 0) + 1;
      seen.set(key, idx);
      displayMap.set(m.id, `${m.name} (#${idx})`);
    } else {
      displayMap.set(m.id, m.name);
    }
  }
  return displayMap;
}

/**
 * Normalizes and validates an email address.
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return null;
  }
  return email;
}

/**
 * Validates UPI ID format when provided.
 * @param {unknown} value
 * @returns {string|null}
 */
export function validateUpiId(value) {
  const cleaned = cleanText(value || '', 80);
  if (!cleaned) return '';
  if (!/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Validates an ISO date or datetime string strictly (no calendar rollover like Feb 30).
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeDateInput(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/
  );
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return trimmed;
}

/**
 * Checks if `earlierIso` occurs strictly after `laterIso` (order violation).
 * @param {string} earlierIso
 * @param {string} laterIso
 * @returns {boolean}
 */
export function isTimestampAfter(earlierIso, laterIso) {
  const a = String(earlierIso || '').trim();
  const b = String(laterIso || '').trim();
  if (!a || !b) return false;
  if (a.length === DATE_ONLY_LEN || b.length === DATE_ONLY_LEN) return b.slice(0, DATE_ONLY_LEN) < a.slice(0, DATE_ONLY_LEN);
  const norm = (s) => (/[Zz]|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`);
  const ta = new Date(norm(a)).getTime();
  const tb = new Date(norm(b)).getTime();
  if (Number.isFinite(ta) && Number.isFinite(tb)) return tb < ta;
  return b.slice(0, DATE_ONLY_LEN) < a.slice(0, DATE_ONLY_LEN);
}
