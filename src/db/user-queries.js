/**
 * User account and session persistence helpers.
 */

import { API_LIMITS } from '../shared/constants.js';
import { newId, nowIso } from './helpers.js';
import { mapUserRow } from './row-mappers.js';

const MS_PER_DAY = 86_400_000;

/**
 * Creates a new user account row.
 * @param {object} db
 * @param {{ name: string, email: string, passwordHash: string, upiId?: string }} input
 * @returns {Promise<object>}
 */
export async function createUserRecord(db, { name, email, passwordHash, upiId = '' }) {
  const now = nowIso();
  const userId = newId('usr');
  const normalizedEmail = email.toLowerCase();
  await db.query(
    `INSERT INTO users (id, name, email, password_hash, upi_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, name, normalizedEmail, passwordHash, upiId, now]
  );
  return { id: userId, name, email: normalizedEmail, upiId, createdAt: now };
}

/**
 * Finds a user record by email, including `passwordHash` for login verification.
 * @param {object} db
 * @param {string} email
 * @returns {Promise<object|null>}
 */
export async function findUserRecordByEmail(db, email) {
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [String(email || '').toLowerCase().trim()]);
  if (rows.length === 0) return null;
  return { ...mapUserRow(rows[0]), passwordHash: rows[0].password_hash };
}

/**
 * Finds a public user profile by user ID.
 * @param {object} db
 * @param {string} userId
 * @returns {Promise<object|null>}
 */
export async function findUserRecordById(db, userId) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
  return rows[0] ? mapUserRow(rows[0]) : null;
}

/**
 * Updates a user's display name and UPI ID across user and member rows atomically.
 * @param {object} db
 * @param {string} userId
 * @param {{ name: string, upiId: string }} patch
 * @returns {Promise<object|null>}
 */
export async function updateUserProfileRecord(db, userId, { name, upiId }) {
  const now = nowIso();
  await db.withTransaction(async (tx) => {
    await tx.query('UPDATE users SET name = $1, upi_id = $2 WHERE id = $3', [name, upiId, userId]);
    await tx.query('UPDATE members SET name = $1, upi_id = $2 WHERE user_id = $3', [name, upiId, userId]);
    await tx.query(
      'UPDATE trips SET version = version + 1, updated_at = $1 WHERE id IN (SELECT trip_id FROM members WHERE user_id = $2)',
      [now, userId]
    );
  });
  return findUserRecordById(db, userId);
}

/**
 * Persists a new hashed auth session and prunes expired sessions.
 * @param {object} db
 * @param {{ tokenHash: string, userId: string, ttlDays?: number }} input
 * @returns {Promise<void>}
 */
export async function createAuthSessionRecord(db, { tokenHash, userId, ttlDays = API_LIMITS.SESSION_TTL_DAYS }) {
  const now = new Date();
  const nowStr = now.toISOString();
  const expires = new Date(now.getTime() + ttlDays * MS_PER_DAY).toISOString();
  await db.withTransaction(async (tx) => {
    await tx.query('DELETE FROM auth_sessions WHERE expires_at <= $1', [nowStr]);
    await tx.query(
      `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [tokenHash, userId, nowStr, expires]
    );
  });
}

/**
 * Resolves a valid unexpired user session from a token digest.
 * @param {object} db
 * @param {string} tokenHash
 * @returns {Promise<object|null>}
 */
export async function findUserBySessionHash(db, tokenHash) {
  const { rows } = await db.query(
    `SELECT u.* FROM auth_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [tokenHash, nowIso()]
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}

/**
 * Deletes an auth session record by token digest.
 * @param {object} db
 * @param {string} tokenHash
 * @returns {Promise<void>}
 */
export async function deleteAuthSessionRecord(db, tokenHash) {
  await db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
}
