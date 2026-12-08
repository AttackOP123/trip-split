/**
 * Shared database utility helpers: IDs, timestamps, canonical codes, flags, and partial UPDATE SQL builder.
 */

import { randomUUID } from 'node:crypto';

/**
 * Returns the current UTC timestamp in ISO-8601 format.
 * @returns {string}
 */
export function nowIso() {
  return new Date().toISOString();
}

/**
 * Generates a prefixed short unique identifier backed by CSPRNG UUID.
 * @param {string} prefix
 * @param {number} [len=12]
 * @returns {string}
 */
export function newId(prefix, len = 12) {
  return `${prefix}_${randomUUID().slice(0, len)}`;
}

/**
 * Normalizes a trip join code for SQL lookup.
 * @param {unknown} joinCode
 * @returns {string}
 */
export function canonicalJoinCode(joinCode) {
  return String(joinCode || '').toUpperCase().trim();
}

/**
 * Converts a boolean-like value to SQLite/PostgreSQL integer flag `1` or `0`.
 * @param {unknown} value
 * @returns {number}
 */
export function toFlag(value) {
  return value ? 1 : 0;
}

/**
 * Builds a parameterized partial `UPDATE` SET clause and parameter list from an allowlisted column map.
 * @param {Record<string, string>} columnMap - Maps patch property keys to SQL column names.
 * @param {Record<string, unknown>} patch - Candidate patch object.
 * @param {Record<string, unknown>} [fixedColumns={}] - Always-written SQL columns (e.g. `{ updated_at: now }`).
 * @returns {{ setClause: string, params: Array<unknown>, nextIndex: number, hasChanges: boolean }}
 */
export function buildPartialUpdate(columnMap, patch, fixedColumns = {}) {
  const sets = [];
  const params = [];
  let idx = 1;

  for (const [key, col] of Object.entries(columnMap)) {
    if (patch[key] !== undefined) {
      sets.push(`${col} = $${idx++}`);
      params.push(patch[key]);
    }
  }
  for (const [col, val] of Object.entries(fixedColumns)) {
    sets.push(`${col} = $${idx++}`);
    params.push(val);
  }

  return {
    setClause: sets.join(', '),
    params,
    nextIndex: idx,
    hasChanges: sets.length > 0
  };
}
