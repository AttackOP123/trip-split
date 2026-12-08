/**
 * Platform-agnostic Web Request/Response API router for TripSplit.
 * Enforces strict authentication, trip membership authorization (IDOR defense),
 * rate limiting, and optimistic concurrency across Node HTTP and Netlify Functions.
 */

import { LIMITS, MEMBER_ROLES, TRIP_STATUS } from '../shared/constants.js';
import {
  buildMemberDisplayMap,
  fromMinorUnits,
  normalizeJoinCode,
  validateCreateTrip,
  validateJoinMember,
  validateLoginUser,
  validateRegisterUser,
  validateUpdateProfile,
  validateUpdateTrip
} from '../shared/validation.js';
import { computeTripAnalytics } from '../shared/settlement.js';
import {
  extractAuthBearerToken,
  generateJoinCode,
  generateMemberToken,
  hashPassword,
  isTripAdmin,
  resolveCallerMember,
  stableTokenDigest,
  verifyPassword
} from './auth.js';
import { buildCsvExport } from './export.js';
import { checkPersistentRateLimit, getClientKey } from './rate-limit.js';
import { buildRouteInsights } from './suggestions.js';
import {
  handleExpenseRoute,
  handleMemberPatch,
  handlePlannerRoute,
  handleSettlementRoute,
  handleStopRoute
} from './trip-routes.js';
import { ConflictError } from '../db/repository.js';
import { seedRajasthanDemoWorkspace } from '../db/demo-seed.js';

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

// Equalizes scrypt verification latency when checking unknown email addresses on login
const DUMMY_PASSWORD_HASH = `00112233445566778899aabbccddeeff:${'0'.repeat(128)}`;

const readyRepos = new WeakMap();

async function ensureRepoReady(repo) {
  let promise = readyRepos.get(repo);
  if (!promise) {
    promise = repo.migrate().catch((err) => {
      readyRepos.delete(repo);
      throw err;
    });
    readyRepos.set(repo, promise);
  }
  return promise;
}

function json(data, status = 200, extraHeaders = {}) {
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

async function readJsonBody(req) {
  try {
    const text = await req.text();
    if (!text) return { data: {} };
    if (Buffer.byteLength(text, 'utf8') > LIMITS.MAX_BODY_BYTES) {
      return { errorResponse: json({ error: 'Request body too large (max 128 KB).' }, 413) };
    }
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { errorResponse: json({ error: 'Invalid JSON payload.' }, 400) };
    }
    return { data: parsed };
  } catch {
    return { errorResponse: json({ error: 'Invalid JSON payload.' }, 400) };
  }
}

function sanitizeMember(m, displayMap) {
  return {
    id: m.id,
    tripId: m.tripId,
    userId: m.userId || null,
    name: m.name,
    displayName: displayMap.get(m.id) || m.name,
    role: m.role,
    status: m.status,
    joinedAt: m.joinedAt,
    leftAt: m.leftAt,
    upiId: m.upiId || '',
    createdAt: m.createdAt
  };
}

function buildTripEtag(trip, caller, allowAi = false) {
  return `W/"${trip.joinCode}-v${trip.version}-${caller.id}${allowAi ? '-ai' : ''}"`;
}

async function resolveAuthUser(req, repo) {
  const bearer = extractAuthBearerToken(req);
  if (!bearer) return null;
  return repo.findUserBySessionTokenHash(stableTokenDigest(bearer));
}

async function generateUniqueJoinCode(repo) {
  let code = generateJoinCode();
  while (await repo.findTripIdByCode(code)) {
    code = generateJoinCode();
  }
  return code;
}

async function serializeSnapshot(snapshot, caller, allowAi = false) {
  const payments = snapshot.settlementPayments || [];
  const displayMap = buildMemberDisplayMap(snapshot.members);
  const analytics = computeTripAnalytics(
    snapshot.trip,
    snapshot.members,
    snapshot.expenses,
    snapshot.stops,
    payments
  );
  const routeInsights = await buildRouteInsights(snapshot.stops, allowAi);
  return {
    trip: snapshot.trip,
    members: snapshot.members.map((m) => sanitizeMember(m, displayMap)),
    stops: snapshot.stops,
    expenses: snapshot.expenses,
    plannerItems: snapshot.plannerItems || [],
    settlementPayments: payments,
    logs: snapshot.logs,
    analytics,
    routeInsights,
    viewer: {
      id: caller.id,
      userId: caller.userId || null,
      name: caller.name,
      displayName: displayMap.get(caller.id) || caller.name,
      role: caller.role,
      status: caller.status
    }
  };
}

async function respondWithUpdatedSnapshot(repo, joinCode, caller, status = 200) {
  const fresh = await repo.getTripSnapshotByCode(joinCode);
  return json(await serializeSnapshot(fresh, caller, false), status, {
    ETag: buildTripEtag(fresh.trip, caller, false)
  });
}

/**
 * Handles all `/api/*` requests.
 */
export async function handleApiRequest(req, repo) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  try {
    await ensureRepoReady(repo);
  } catch (err) {
    console.error('Database initialization failed:', err?.message || err);
    return json(
      { error: 'Database unavailable. Configure DATABASE_URL for production or check local SQLite permissions.' },
      503
    );
  }

  if (path === '/api/health' && method === 'GET') {
    return json({ ok: true, db: repo.db.kind });
  }

  const clientKey = getClientKey(req);

  if (path === '/api/auth/register' && method === 'POST') {
    const rl = await checkPersistentRateLimit(repo.db, `auth-reg:${clientKey}`, { max: 20 });
    if (!rl.allowed) return json({ error: 'Too many attempts. Please wait and try again.' }, 429, { 'Retry-After': String(rl.retryAfterSec) });

    const { data: body, errorResponse } = await readJsonBody(req);
    if (errorResponse) return errorResponse;
    const { error, value } = validateRegisterUser(body);
    if (error) return json({ error }, 400);

    const existing = await repo.findUserByEmail(value.email);
    if (existing) return json({ error: 'An account with this email already exists.' }, 409);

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

  if (path === '/api/auth/login' && method === 'POST') {
    const rl = await checkPersistentRateLimit(repo.db, `auth-login:${clientKey}`, { max: 25 });
    if (!rl.allowed) return json({ error: 'Too many login attempts. Please wait and try again.' }, 429, { 'Retry-After': String(rl.retryAfterSec) });

    const { data: body, errorResponse } = await readJsonBody(req);
    if (errorResponse) return errorResponse;
    const { error, value } = validateLoginUser(body);
    if (error) return json({ error }, 400);

    const found = await repo.findUserByEmail(value.email);
    const passwordOk = verifyPassword(value.password, found ? found.passwordHash : DUMMY_PASSWORD_HASH);
    if (!found || !passwordOk) {
      return json({ error: 'Invalid email or password.' }, 401);
    }
    const authToken = generateMemberToken();
    await repo.createAuthSession({ tokenHash: stableTokenDigest(authToken), userId: found.id });
    const user = { id: found.id, name: found.name, email: found.email, upiId: found.upiId, createdAt: found.createdAt };
    return json({ user, authToken });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const bearer = extractAuthBearerToken(req);
    if (bearer) await repo.deleteAuthSession(stableTokenDigest(bearer));
    return json({ ok: true });
  }

  const authUser = await resolveAuthUser(req, repo);

  if (path === '/api/auth/me') {
    if (!authUser) return json({ error: 'Not signed in.' }, 401);
    if (method === 'GET') return json({ user: authUser });
    if (method === 'PATCH') {
      const { data: body, errorResponse } = await readJsonBody(req);
      if (errorResponse) return errorResponse;
      const { error, value } = validateUpdateProfile(body);
      if (error) return json({ error }, 400);
      const updated = await repo.updateUserProfile(authUser.id, value);
      return json({ user: updated });
    }
  }

  if (path === '/api/demo' && method === 'POST') {
    const rl = await checkPersistentRateLimit(repo.db, `demo:${clientKey}`, { max: 15 });
    if (!rl.allowed) return json({ error: 'Too many demo requests. Please wait and try again.' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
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

  // All trip routes require an authenticated account session (blocks logged-out data access & IDOR)
  if (path === '/api/trips' || path.startsWith('/api/trips/')) {
    if (!authUser) {
      return json({ error: 'Sign in or create an account to view or manage trips.', requiresAuth: true }, 401);
    }
  }

  if (path === '/api/trips' && method === 'GET') {
    const trips = await repo.listTripsForUser(authUser.id);
    return json({ trips });
  }

  if (path === '/api/trips' && method === 'POST') {
    const { data: body, errorResponse } = await readJsonBody(req);
    if (errorResponse) return errorResponse;
    const mergedBody = !body.adminName ? { ...body, adminName: authUser.name } : body;
    const { error, value } = validateCreateTrip(mergedBody);
    if (error) return json({ error }, 400);

    const joinCode = await generateUniqueJoinCode(repo);
    const rawToken = generateMemberToken();
    const { adminId } = await repo.createTrip({
      tripInput: value,
      joinCode,
      adminTokenHash: stableTokenDigest(rawToken),
      userId: authUser.id,
      adminUpiId: authUser.upiId || ''
    });

    const snapshot = await repo.getTripSnapshotByCode(joinCode);
    const admin = snapshot.members.find((m) => m.id === adminId);
    const payload = await serializeSnapshot(snapshot, admin, false);
    return json({ ...payload, memberId: adminId }, 201, { ETag: buildTripEtag(snapshot.trip, admin) });
  }

  const tripMatch = path.match(/^\/api\/trips\/([^/]+)(\/.*)?$/);
  if (!tripMatch) return json({ error: 'API route not found.' }, 404);

  let rawCode;
  try {
    rawCode = decodeURIComponent(tripMatch[1]);
  } catch {
    return json({ error: 'Invalid trip code encoding.' }, 400);
  }
  const joinCode = normalizeJoinCode(rawCode);
  if (!joinCode) return json({ error: 'Invalid trip code format.' }, 400);

  const subPath = tripMatch[2] || '';

  if (subPath === '/join' && method === 'POST') {
    const rlIp = await checkPersistentRateLimit(repo.db, `join-ip:${clientKey}`, { max: 25 });
    const rlUser = await checkPersistentRateLimit(repo.db, `join-user:${authUser.id}`, { max: 25 });
    if (!rlIp.allowed || !rlUser.allowed) {
      const retry = Math.max(rlIp.retryAfterSec || 0, rlUser.retryAfterSec || 0, 1);
      return json({ error: 'Too many join attempts. Please wait and try again.' }, 429, { 'Retry-After': String(retry) });
    }

    const snapshot = await repo.getTripSnapshotByCode(joinCode);
    if (!snapshot) return json({ error: `Trip "${joinCode}" not found.` }, 404);
    if (snapshot.trip.status === TRIP_STATUS.CLOSED) {
      return json({ error: 'This trip is closed and no longer accepting new members.' }, 400);
    }
    if (!snapshot.trip.inviteEnabled) {
      return json({ error: 'Invites are currently paused by the Trip Admin.' }, 403);
    }
    if (snapshot.members.length >= LIMITS.MAX_MEMBERS) {
      return json({ error: `Member limit (${LIMITS.MAX_MEMBERS}) reached.` }, 400);
    }
    if (snapshot.members.some((m) => m.userId === authUser.id)) {
      return json({ error: 'Your account is already a member of this trip.' }, 409);
    }

    const { data: body, errorResponse } = await readJsonBody(req);
    if (errorResponse) return errorResponse;
    const mergedJoin = {
      ...body,
      name: body.name || authUser.name,
      upiId: body.upiId !== undefined ? body.upiId : authUser.upiId,
      role: MEMBER_ROLES.MEMBER
    };
    const { error, value } = validateJoinMember(mergedJoin);
    if (error) return json({ error }, 400);

    const rawToken = generateMemberToken();
    const memberId = await repo.addMember({
      tripId: snapshot.trip.id,
      memberInput: value,
      tokenHash: stableTokenDigest(rawToken),
      userId: authUser.id,
      actorName: value.name
    });

    const fresh = await repo.getTripSnapshotByCode(joinCode);
    const joinedMember = fresh.members.find((m) => m.id === memberId);
    const payload = await serializeSnapshot(fresh, joinedMember, false);
    return json({ ...payload, memberId }, 201, { ETag: buildTripEtag(fresh.trip, joinedMember) });
  }

  // Fast ETag + membership pre-check on conditional GET
  if (subPath === '' && method === 'GET' && req.headers.get('if-none-match')) {
    const allowAi = url.searchParams.get('insights') === 'ai';
    const headerData = await repo.getTripHeaderAndMembers(joinCode);
    if (!headerData) return json({ error: `Trip "${joinCode}" not found.` }, 404);
    const fastCaller = resolveCallerMember(req, headerData.members, authUser);
    if (!fastCaller) {
      return json({ error: 'You are not a member of this trip. Join using the trip code to view it.', requiresJoin: true }, 403);
    }
    const fastEtag = buildTripEtag(headerData.trip, fastCaller, allowAi);
    if (req.headers.get('if-none-match') === fastEtag) {
      return new Response(null, {
        status: 304,
        headers: { ETag: fastEtag, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS }
      });
    }
  }

  const snapshot = await repo.getTripSnapshotByCode(joinCode);
  if (!snapshot) return json({ error: `Trip "${joinCode}" not found.` }, 404);

  const caller = resolveCallerMember(req, snapshot.members, authUser);
  if (!caller) {
    return json(
      { error: 'You are not a member of this trip. Join with the invite code to access it.', requiresJoin: true },
      403
    );
  }

  if (subPath === '' && method === 'GET') {
    const allowAi = url.searchParams.get('insights') === 'ai';
    const etag = buildTripEtag(snapshot.trip, caller, allowAi);
    const payload = await serializeSnapshot(snapshot, caller, allowAi);
    return json(payload, 200, { ETag: etag, 'Cache-Control': 'no-cache' });
  }

  if (subPath === '/export' && method === 'GET') {
    const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
    const analytics = computeTripAnalytics(
      snapshot.trip,
      snapshot.members,
      snapshot.expenses,
      snapshot.stops,
      snapshot.settlementPayments || []
    );
    if (format === 'csv') {
      return new Response(buildCsvExport(snapshot, analytics), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="tripsplit-${joinCode}.csv"`,
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS
        }
      });
    }
    const data = await serializeSnapshot(snapshot, caller, false);
    return new Response(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="tripsplit-${joinCode}.json"`,
        'Cache-Control': 'no-store',
        ...SECURITY_HEADERS
      }
    });
  }

  const { data: body, errorResponse } = await readJsonBody(req);
  if (errorResponse) return errorResponse;
  const expectedVersion = body?.expectedVersion;

  try {
    if (subPath === '/close' && method === 'POST') {
      if (!isTripAdmin(caller)) return json({ error: 'Only a Trip Admin can close the trip.' }, 403);
      await repo.setTripStatus({ tripId: snapshot.trip.id, status: TRIP_STATUS.CLOSED, expectedVersion, actorName: caller.name });
      return respondWithUpdatedSnapshot(repo, joinCode, caller);
    }

    if (subPath === '/reopen' && method === 'POST') {
      if (!isTripAdmin(caller)) return json({ error: 'Only a Trip Admin can reopen the trip.' }, 403);
      await repo.setTripStatus({ tripId: snapshot.trip.id, status: TRIP_STATUS.ACTIVE, expectedVersion, actorName: caller.name });
      return respondWithUpdatedSnapshot(repo, joinCode, caller);
    }

    const settlementRes = await handleSettlementRoute({ repo, snapshot, subPath, method, body, caller, expectedVersion, json });
    if (settlementRes) {
      return settlementRes.response || respondWithUpdatedSnapshot(repo, joinCode, caller, settlementRes.status);
    }

    if (snapshot.trip.status === TRIP_STATUS.CLOSED) {
      return json({ error: 'Trip is closed. Reopen it as Admin to make edits.' }, 400);
    }

    if (subPath === '/invite-toggle' && method === 'POST') {
      if (!isTripAdmin(caller)) return json({ error: 'Only a Trip Admin can pause or resume invites.' }, 403);
      const inviteEnabled = typeof body.inviteEnabled === 'boolean' ? body.inviteEnabled : !snapshot.trip.inviteEnabled;
      await repo.setInviteEnabled({ tripId: snapshot.trip.id, inviteEnabled, expectedVersion, actorName: caller.name });
      return respondWithUpdatedSnapshot(repo, joinCode, caller);
    }

    if (subPath === '/regenerate-code' && method === 'POST') {
      if (!isTripAdmin(caller)) return json({ error: 'Only a Trip Admin can regenerate the join code.' }, 403);
      const newJoinCode = await generateUniqueJoinCode(repo);
      await repo.regenerateJoinCode({ tripId: snapshot.trip.id, newJoinCode, expectedVersion, actorName: caller.name });
      return respondWithUpdatedSnapshot(repo, newJoinCode, caller);
    }

    if (subPath === '' && method === 'PATCH') {
      if (!isTripAdmin(caller)) return json({ error: 'Only a Trip Admin can update trip settings.' }, 403);
      const merged = {
        name: body.name ?? snapshot.trip.name,
        startDate: body.startDate ?? snapshot.trip.startDate,
        endDate: body.endDate ?? snapshot.trip.endDate,
        budget: body.budget !== undefined ? body.budget : fromMinorUnits(snapshot.trip.budgetMinor, snapshot.trip.baseCurrency)
      };
      const { error, value } = validateUpdateTrip(merged, snapshot.trip.baseCurrency);
      if (error) return json({ error }, 400);
      await repo.updateTrip({
        tripId: snapshot.trip.id,
        patch: { ...value, detail: `Updated trip settings (${value.name})` },
        expectedVersion,
        actorName: caller.name
      });
      return respondWithUpdatedSnapshot(repo, joinCode, caller);
    }

    const memberMatch = subPath.match(/^\/members\/([A-Za-z0-9_-]+)$/);
    if (memberMatch && method === 'PATCH') {
      const errRes = await handleMemberPatch({ repo, snapshot, memberId: memberMatch[1], body, caller, expectedVersion, json });
      return errRes || respondWithUpdatedSnapshot(repo, joinCode, caller);
    }

    for (const handler of [handleStopRoute, handleExpenseRoute, handlePlannerRoute]) {
      const result = await handler({ repo, snapshot, subPath, method, body, caller, expectedVersion, json });
      if (result) {
        return result.response || respondWithUpdatedSnapshot(repo, joinCode, caller, result.status);
      }
    }

    return json({ error: 'Endpoint not found.' }, 404);
  } catch (err) {
    if (err instanceof ConflictError || err?.status === 409) {
      const latest = await repo.getTripSnapshotByCode(joinCode);
      return json(
        {
          error: err.message,
          conflict: true,
          latestVersion: latest?.trip.version ?? err.latestVersion,
          snapshot: latest ? await serializeSnapshot(latest, caller, false) : null
        },
        409
      );
    }
    console.error('Unhandled API error:', err?.stack || err?.message || err);
    const status = err?.status && err.status >= 400 && err.status < 500 ? err.status : 500;
    return json({ error: status < 500 ? err.message : 'Internal server error.' }, status);
  }
}
