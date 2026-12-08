/**
 * Trip-scoped API dispatcher: join flow, conditional-GET fast path, IDOR guard, exports, and mutation routing.
 */

import { API_LIMITS, LIMITS, MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '../shared/constants.js';
import { AppError } from '../shared/errors.js';
import { normalizeJoinCode, validateJoinMember } from '../shared/validation.js';
import { generateMemberToken, resolveCallerMember, stableTokenDigest } from './auth.js';
import { buildCsvExport } from './export.js';
import { enforceRateLimit, errorToResponse, fileDownloadResponse, json, readJsonBody, SECURITY_HEADERS } from './http.js';
import { buildTripEtag, computeSnapshotAnalytics, respondWithUpdatedSnapshot, serializeSnapshot } from './serializers.js';
import { TRIP_ROUTE_TABLE } from './trip-routes.js';

function parseTripPath(path) {
  const tripMatch = path.match(/^\/api\/trips\/([^/]+)(\/.*)?$/);
  if (!tripMatch) throw new AppError(404, 'API route not found.');
  let rawCode;
  try {
    rawCode = decodeURIComponent(tripMatch[1]);
  } catch {
    throw new AppError(400, 'Invalid trip code encoding.');
  }
  const joinCode = normalizeJoinCode(rawCode);
  if (!joinCode) throw new AppError(400, 'Invalid trip code format.');
  return { joinCode, subPath: tripMatch[2] || '' };
}

async function handleJoinTrip({ req, repo, joinCode, clientKey, authUser }) {
  const rlOpts = { windowMs: API_LIMITS.RATE_WINDOW_MS, max: API_LIMITS.RATE_JOIN_MAX };
  await enforceRateLimit(repo.db, `join-ip:${clientKey}`, rlOpts, 'Too many join attempts. Please wait and try again.');
  await enforceRateLimit(repo.db, `join-user:${authUser.id}`, rlOpts, 'Too many join attempts. Please wait and try again.');

  const snapshot = await repo.getTripSnapshotByCode(joinCode);
  if (!snapshot) throw new AppError(404, `Trip "${joinCode}" not found.`);
  if (snapshot.trip.status === TRIP_STATUS.CLOSED) {
    throw new AppError(400, 'This trip is closed and no longer accepting new members.');
  }
  if (!snapshot.trip.inviteEnabled) throw new AppError(403, 'Invites are currently paused by the Trip Admin.');
  if (snapshot.members.length >= LIMITS.MAX_MEMBERS) {
    throw new AppError(400, `Member limit (${LIMITS.MAX_MEMBERS}) reached.`);
  }
  if (snapshot.members.some((m) => m.userId === authUser.id)) {
    throw new AppError(409, 'Your account is already a member of this trip.');
  }

  const body = await readJsonBody(req);
  const { error, value } = validateJoinMember({
    ...body,
    name: body.name || authUser.name,
    upiId: body.upiId !== undefined ? body.upiId : authUser.upiId,
    role: MEMBER_ROLES.MEMBER
  });
  if (error) throw new AppError(400, error);

  const memberId = await repo.addMember({
    tripId: snapshot.trip.id,
    memberInput: value,
    tokenHash: stableTokenDigest(generateMemberToken()),
    userId: authUser.id,
    actorName: value.name
  });
  const fresh = await repo.getTripSnapshotByCode(joinCode);
  const joinedMember = fresh.members.find((m) => m.id === memberId);
  return json({ ...(await serializeSnapshot(fresh, joinedMember, false)), memberId }, 201, {
    ETag: buildTripEtag(fresh.trip, joinedMember)
  });
}

async function tryFastConditionalGet({ req, url, repo, joinCode, authUser }) {
  const ifNoneMatch = req.headers.get('if-none-match');
  if (!ifNoneMatch) return null;
  const allowAi = url.searchParams.get('insights') === 'ai';
  const headerData = await repo.getTripHeaderAndMembers(joinCode);
  if (!headerData) throw new AppError(404, `Trip "${joinCode}" not found.`);
  const fastCaller = resolveCallerMember(req, headerData.members, authUser);
  if (!fastCaller) {
    throw new AppError(403, 'You are not a member of this trip. Join using the trip code to view it.', { requiresJoin: true });
  }
  const fastEtag = buildTripEtag(headerData.trip, fastCaller, allowAi);
  if (ifNoneMatch === fastEtag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: fastEtag, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS }
    });
  }
  return null;
}

async function handleExportTrip({ url, snapshot, caller, joinCode }) {
  const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
  if (format === 'csv') {
    const analytics = computeSnapshotAnalytics(snapshot);
    return fileDownloadResponse(buildCsvExport(snapshot, analytics), {
      contentType: 'text/csv; charset=utf-8',
      filename: `tripsplit-${joinCode}.csv`
    });
  }
  const data = await serializeSnapshot(snapshot, caller, false);
  return fileDownloadResponse(JSON.stringify(data, null, 2), {
    contentType: 'application/json; charset=utf-8',
    filename: `tripsplit-${joinCode}.json`
  });
}

function matchTripRoute(subPath, method) {
  for (const route of TRIP_ROUTE_TABLE) {
    if (route.method !== method) continue;
    const match = subPath.match(route.pattern);
    if (match) return { route, match };
  }
  return null;
}

/**
 * Handles all `/api/trips/:code*` endpoints with membership authorization, guards, and optimistic versioning.
 * @param {{ req: Request, url: URL, repo: object, path: string, method: string, clientKey: string, authUser: object }} ctx
 * @returns {Promise<Response>}
 */
export async function handleTripScopedRequest({ req, url, repo, path, method, clientKey, authUser }) {
  const { joinCode, subPath } = parseTripPath(path);
  if (subPath === '/join' && method === 'POST') {
    return handleJoinTrip({ req, repo, joinCode, clientKey, authUser });
  }

  if (subPath === '' && method === 'GET') {
    const notModified = await tryFastConditionalGet({ req, url, repo, joinCode, authUser });
    if (notModified) return notModified;
  }

  const snapshot = await repo.getTripSnapshotByCode(joinCode);
  if (!snapshot) throw new AppError(404, `Trip "${joinCode}" not found.`);

  const caller = resolveCallerMember(req, snapshot.members, authUser);
  if (!caller) {
    throw new AppError(403, 'You are not a member of this trip. Join with the invite code to access it.', { requiresJoin: true });
  }

  if (subPath === '' && method === 'GET') {
    const allowAi = url.searchParams.get('insights') === 'ai';
    return json(await serializeSnapshot(snapshot, caller, allowAi), 200, {
      ETag: buildTripEtag(snapshot.trip, caller, allowAi),
      'Cache-Control': 'no-cache'
    });
  }
  if (subPath === '/export' && method === 'GET') {
    return handleExportTrip({ url, snapshot, caller, joinCode });
  }

  const matched = matchTripRoute(subPath, method);
  if (!matched) throw new AppError(404, 'Endpoint not found.');

  const { route, match } = matched;
  if (!route.closedOk && snapshot.trip.status === TRIP_STATUS.CLOSED) {
    throw new AppError(400, 'Trip is closed. Reopen it as Admin to make edits.');
  }
  if (route.editsContent && caller.status === MEMBER_STATUS.LEFT) {
    throw new AppError(403, 'Members who left the trip have read-only access.');
  }

  const body = await readJsonBody(req);
  try {
    const res = await route.handle({ repo, snapshot, match, body, caller, expectedVersion: body?.expectedVersion });
    if (res instanceof Response) return res;
    return respondWithUpdatedSnapshot(repo, res?.joinCode || joinCode, caller, res?.status || 200);
  } catch (err) {
    return errorToResponse(err, { repo, joinCode, caller, serializeSnapshot });
  }
}
