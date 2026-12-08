/**
 * Cryptographic password hashing (scrypt), token helpers, CSPRNG join codes, and RBAC utilities.
 */

import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { MEMBER_ROLES, MEMBER_STATUS } from '../shared/constants.js';

const EPHEMERAL_SECRET = randomBytes(32).toString('hex');

// 32-char unambiguous alphabet (excludes 0, O, 1, I) -> 256 % 32 === 0 (zero modulo bias)
const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function getSecret() {
  return process.env.SESSION_SECRET || EPHEMERAL_SECRET;
}

/**
 * Generates an opaque, high-entropy session or member token.
 * @returns {string}
 */
export function generateMemberToken() {
  return randomBytes(24).toString('base64url');
}

/**
 * Hashes a user password with a unique 16-byte random salt using scrypt.
 * @param {string} password
 * @returns {string}
 */
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Verifies a user password against a stored `salt:hash` using timingSafeEqual.
 * @param {string} password
 * @param {string} storedHash
 * @returns {boolean}
 */
export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const candidate = scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (candidate.length !== expected.length) return false;
    return timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

function hashToken(token) {
  return createHmac('sha256', getSecret()).update(String(token || '')).digest('hex');
}

/**
 * Computes a deterministic token digest (HMAC with SESSION_SECRET when configured, else SHA-256).
 * @param {string} token
 * @returns {string}
 */
export function stableTokenDigest(token) {
  const secret = process.env.SESSION_SECRET;
  if (secret) return hashToken(token);
  return createHash('sha256').update(String(token || '')).digest('hex');
}

/**
 * Generates an 8-character CSPRNG join code (40 bits of entropy, zero modulo bias).
 * @returns {string}
 */
export function generateJoinCode() {
  const bytes = randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += JOIN_CODE_ALPHABET[bytes[i] & 31];
  }
  return code;
}

/**
 * Extracts a Bearer auth token from the Authorization header.
 * @param {Request} req
 * @returns {string}
 */
export function extractAuthBearerToken(req) {
  const auth = req.headers.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : '';
}

/**
 * Extracts caller member identity strictly from an authenticated user session.
 * @param {Request} _req
 * @param {Array<object>} members
 * @param {{ id: string }|null} [authUser=null]
 * @returns {object|null}
 */
export function resolveCallerMember(_req, members, authUser = null) {
  if (!authUser?.id) return null;
  return members.find((m) => m.userId && m.userId === authUser.id) || null;
}

/**
 * Returns true if the caller is an active Trip Admin.
 * @param {object|null} caller
 * @returns {boolean}
 */
export function isTripAdmin(caller) {
  return Boolean(caller && caller.role === MEMBER_ROLES.ADMIN && caller.status === MEMBER_STATUS.ACTIVE);
}
