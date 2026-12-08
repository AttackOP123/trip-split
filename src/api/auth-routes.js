/**
 * Authentication, profile, and demo workspace route handlers (`/api/auth/*`, `/api/demo`).
 */

import { API_LIMITS } from '../shared/constants.js';
import { AppError } from '../shared/errors.js';
import { validateLoginUser, validateRegisterUser, validateUpdateProfile } from '../shared/validation.js';
import { seedRajasthanDemoWorkspace } from '../db/demo-seed.js';
import {
  extractAuthBearerToken,
  generateMemberToken,
  hashPassword,
  stableTokenDigest,
  verifyPassword
} from './auth.js';
import { enforceRateLimit, json, readJsonBody } from './http.js';
import { buildTripEtag, serializeSnapshot } from './serializers.js';

// Equalizes scrypt verification latency when checking unknown email addresses on login
const DUMMY_PASSWORD_HASH = `00112233445566778899aabbccddeeff:${'0'.repeat(128)}`;

/**
 * Resolves the authenticated user from a Bearer token if present and unexpired.
 * @param {Request} req
 * @param {object} repo
 * @returns {Promise<object|null>}
 */
export async function resolveAuthUser(req, repo) {
  const bearer = extractAuthBearerToken(req);
  if (!bearer) return null;
  return repo.findUserBySessionTokenHash(stableTokenDigest(bearer));
}

async function handleRegister(req, repo, clientKey) {
  await enforceRateLimit(
    repo.db,
    `auth-reg:${clientKey}`,
    { windowMs: API_LIMITS.RATE_WINDOW_MS, max: API_LIMITS.RATE_REGISTER_MAX },
    'Too many attempts. Please wait and try again.'
  );
  const body = await readJsonBody(req);
  const { error, value } = validateRegisterUser(body);
  if (error) throw new AppError(400, error);

  const existing = await repo.findUserByEmail(value.email);
  if (existing) throw new AppError(409, 'An account with this email already exists.');

  const user = await repo.createUser({
    name: value.name,
    email: value.email,
    passwordHash: hashPassword(value.password),
    upiId: value.upiId
  });
  const authToken = generateMemberToken();
  await repo.createAuthSession({ tokenHash: stableTokenDigest(authToken), userId: user.id });
  return json({ user, authToken }, 201);
}

async function handleLogin(req, repo, clientKey) {
  await enforceRateLimit(
    repo.db,
    `auth-login:${clientKey}`,
    { windowMs: API_LIMITS.RATE_WINDOW_MS, max: API_LIMITS.RATE_LOGIN_MAX },
    'Too many login attempts. Please wait and try again.'
  );
  const body = await readJsonBody(req);
  const { error, value } = validateLoginUser(body);
  if (error) throw new AppError(400, error);

  const found = await repo.findUserByEmail(value.email);
  const passwordOk = verifyPassword(value.password, found ? found.passwordHash : DUMMY_PASSWORD_HASH);
  if (!found || !passwordOk) throw new AppError(401, 'Invalid email or password.');

  const authToken = generateMemberToken();
  await repo.createAuthSession({ tokenHash: stableTokenDigest(authToken), userId: found.id });
  const user = { id: found.id, name: found.name, email: found.email, upiId: found.upiId, createdAt: found.createdAt };
  return json({ user, authToken });
}

async function handleLogout(req, repo) {
  const bearer = extractAuthBearerToken(req);
  if (bearer) await repo.deleteAuthSession(stableTokenDigest(bearer));
  return json({ ok: true });
}

async function handleMe(req, repo, method, authUser) {
  if (!authUser) throw new AppError(401, 'Not signed in.');
  if (method === 'GET') return json({ user: authUser });
  if (method === 'PATCH') {
    const body = await readJsonBody(req);
    const { error, value } = validateUpdateProfile(body);
    if (error) throw new AppError(400, error);
    const updated = await repo.updateUserProfile(authUser.id, value);
    return json({ user: updated });
  }
  return null;
}

async function handleDemoEnter(repo, clientKey, authUser) {
  await enforceRateLimit(
    repo.db,
    `demo:${clientKey}`,
    { windowMs: API_LIMITS.RATE_WINDOW_MS, max: API_LIMITS.RATE_DEMO_MAX },
    'Too many demo requests. Please wait and try again.'
  );
  const seeded = await seedRajasthanDemoWorkspace(repo, authUser);
  const snapshot = await repo.getTripSnapshotByCode(seeded.joinCode);
  const admin = snapshot.members.find((m) => m.id === seeded.adminId);
  const payload = await serializeSnapshot(snapshot, admin, false);
  return json(
    { user: seeded.user, authToken: seeded.authToken, memberId: seeded.adminId, snapshot: payload },
    201,
    { ETag: buildTripEtag(snapshot.trip, admin) }
  );
}

/**
 * Dispatches auth, profile, and demo endpoints; returns `null` when the path is outside this domain.
 * @param {{ req: Request, repo: object, path: string, method: string, clientKey: string }} ctx
 * @returns {Promise<Response|null>}
 */
export async function handleAuthAndDemoRoutes({ req, repo, path, method, clientKey }) {
  if (path === '/api/auth/register' && method === 'POST') return handleRegister(req, repo, clientKey);
  if (path === '/api/auth/login' && method === 'POST') return handleLogin(req, repo, clientKey);
  if (path === '/api/auth/logout' && method === 'POST') return handleLogout(req, repo);

  if (path === '/api/auth/me') {
    const authUser = await resolveAuthUser(req, repo);
    return handleMe(req, repo, method, authUser);
  }
  if (path === '/api/demo' && method === 'POST') {
    const authUser = await resolveAuthUser(req, repo);
    return handleDemoEnter(repo, clientKey, authUser);
  }
  return null;
}
