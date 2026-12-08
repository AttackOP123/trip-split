/**
 * Trip collection route handlers (`GET /api/trips`, `POST /api/trips`) and join-code generator.
 */

import { AppError } from '../shared/errors.js';
import { validateCreateTrip } from '../shared/validation.js';
import { generateJoinCode, generateMemberToken, stableTokenDigest } from './auth.js';
import { json, readJsonBody } from './http.js';
import { buildTripEtag, serializeSnapshot } from './serializers.js';

/**
 * Generates a collision-free CSPRNG trip join code.
 * @param {object} repo
 * @returns {Promise<string>}
 */
export async function generateUniqueJoinCode(repo) {
  let code = generateJoinCode();
  while (await repo.findTripIdByCode(code)) {
    code = generateJoinCode();
  }
  return code;
}

/**
 * Handles `GET /api/trips` (user's trip directory) and `POST /api/trips` (trip creation).
 * @param {{ req: Request, repo: object, path: string, method: string, authUser: object }} ctx
 * @returns {Promise<Response|null>}
 */
export async function handleTripCollectionRoute({ req, repo, path, method, authUser }) {
  if (path !== '/api/trips') return null;

  if (method === 'GET') {
    const trips = await repo.listTripsForUser(authUser.id);
    return json({ trips });
  }

  if (method === 'POST') {
    const body = await readJsonBody(req);
    const mergedBody = !body.adminName ? { ...body, adminName: authUser.name } : body;
    const { error, value } = validateCreateTrip(mergedBody);
    if (error) throw new AppError(400, error);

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

  return null;
}
