/**
 * User account and session persistence helpers shared by TripRepository.
 */

import { randomUUID } from 'node:crypto';
import { mapUserRow } from './adapter.js';

/** Creates a new user account row. */
export async function createUserRecord(db, { name, email, passwordHash, upiId = '' }) {
  const now = new Date().toISOString();
  const userId = `usr_${randomUUID().slice(0, 12)}`;
  const normalizedEmail = email.toLowerCase();
  await db.query(
    `INSERT INTO users (id, name, email, password_hash, upi_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, name, normalizedEmail, passwordHash, upiId, now]
  );
  return { id: userId, name, email: normalizedEmail, upiId, createdAt: now };
}

export async function findUserRecordByEmail(db, email) {
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [String(email || '').toLowerCase().trim()]);
  if (rows.length === 0) return null;
  return { ...mapUserRow(rows[0]), passwordHash: rows[0].password_hash };
}

export async function findUserRecordById(db, userId) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
  return rows[0] ? mapUserRow(rows[0]) : null;
}

/** Updates a user's display name and UPI ID across user and member rows atomically. */
export async function updateUserProfileRecord(db, userId, { name, upiId }) {
  const now = new Date().toISOString();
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

/** Persists a new hashed auth session and prunes expired sessions. */
export async function createAuthSessionRecord(db, { tokenHash, userId, ttlDays = 30 }) {
  const now = new Date();
  const nowIso = now.toISOString();
  const expires = new Date(now.getTime() + ttlDays * 86400000).toISOString();
  await db.withTransaction(async (tx) => {
    await tx.query('DELETE FROM auth_sessions WHERE expires_at <= $1', [nowIso]);
    await tx.query(
      `INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [tokenHash, userId, nowIso, expires]
    );
  });
}

export async function findUserBySessionHash(db, tokenHash) {
  const now = new Date().toISOString();
  const { rows } = await db.query(
    `SELECT u.* FROM auth_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [tokenHash, now]
  );
  return rows[0] ? mapUserRow(rows[0]) : null;
}
