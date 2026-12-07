/**
 * Cryptographic token helpers and role-based access control utilities.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { MEMBER_ROLES } from '../shared/constants.js';

const EPHEMERAL_SECRET = randomBytes(32).toString('hex');

function getSecret() {
  return process.env.SESSION_SECRET || EPHEMERAL_SECRET;
}

/**
 * Generates an opaque, high-entropy member session token.
 * @returns {string}
 */
export function generateMemberToken() {
  return randomBytes(24).toString('base64url');
}

/**
 * Hashes a member session token for safe database storage.
 * @param {string} token
 * @returns {string}
 */
export function hashToken(token) {
  return createHmac('sha256', getSecret()).update(String(token || '')).digest('hex');
}

/**
 * Computes a fast deterministic token hash independent of process restart for demo tokens
 * or standard SHA-256 hash when persistence across server restarts is needed without SESSION_SECRET.
 * @param {string} token
 * @returns {string}
 */
export function stableTokenDigest(token) {
  const secret = process.env.SESSION_SECRET;
  if (secret) return hashToken(token);
  return createHash('sha256').update(String(token || '')).digest('hex');
}

/**
 * Constant-time comparison between a raw token and stored digest.
 * @param {string} rawToken
 * @param {string} storedDigest
 * @returns {boolean}
 */
export function verifyToken(rawToken, storedDigest) {
  if (!rawToken || !storedDigest) return false;
  const candidate = Buffer.from(stableTokenDigest(rawToken), 'hex');
  const expected = Buffer.from(storedDigest, 'hex');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

/**
 * Generates a short human-shareable join code (6 uppercase alphanumeric chars).
 * @returns {string}
 */
export function generateJoinCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

/**
 * Extracts caller member identity from request headers.
 * @param {Request} req
 * @param {Array<{ id: string, name: string, role: string, status: string, tokenHash: string }>} members
 */
export function resolveCallerMember(req, members) {
  const rawToken = req.headers.get('x-member-token') || '';
  if (!rawToken) return null;
  for (const member of members) {
    if (verifyToken(rawToken, member.tokenHash)) {
      return member;
    }
  }
  return null;
}

/**
 * Returns true if the caller is an active Trip Admin.
 * @param {object|null} caller
 */
export function isTripAdmin(caller) {
  return Boolean(caller && caller.role === MEMBER_ROLES.ADMIN);
}
