/**
 * API response serializers, ETag builders, and shared analytics calculation helpers.
 */

import { computeTripAnalytics } from '../shared/settlement.js';
import { buildMemberDisplayMap } from '../shared/validation.js';
import { json } from './http.js';
import { buildRouteInsights } from './suggestions.js';

/**
 * Strips private fields from a member row and attaches disambiguated `displayName`.
 * @param {object} m
 * @param {Map<string, string>} displayMap
 * @returns {object}
 */
export function sanitizeMember(m, displayMap) {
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

/**
 * Computes a weak ETag scoped to trip code, version, caller member ID, and AI insight mode.
 * @param {{ joinCode: string, version: number }} trip
 * @param {{ id: string }} caller
 * @param {boolean} [allowAi=false]
 * @returns {string}
 */
export function buildTripEtag(trip, caller, allowAi = false) {
  return `W/"${trip.joinCode}-v${trip.version}-${caller.id}${allowAi ? '-ai' : ''}"`;
}

/**
 * Computes deterministic analytics from a loaded trip snapshot.
 * @param {object} snapshot
 * @returns {object}
 */
export function computeSnapshotAnalytics(snapshot) {
  return computeTripAnalytics(
    snapshot.trip,
    snapshot.members,
    snapshot.expenses,
    snapshot.stops,
    snapshot.settlementPayments || []
  );
}

/**
 * Serializes a full trip snapshot with analytics, route insights, and caller viewer context.
 * @param {object} snapshot
 * @param {object} caller
 * @param {boolean} [allowAi=false]
 * @returns {Promise<object>}
 */
export async function serializeSnapshot(snapshot, caller, allowAi = false) {
  const payments = snapshot.settlementPayments || [];
  const displayMap = buildMemberDisplayMap(snapshot.members);
  const analytics = computeSnapshotAnalytics(snapshot);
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

/**
 * Fetches the latest trip snapshot and returns a JSON response with an updated `ETag` header.
 * @param {object} repo
 * @param {string} joinCode
 * @param {object} caller
 * @param {number} [status=200]
 * @returns {Promise<Response>}
 */
export async function respondWithUpdatedSnapshot(repo, joinCode, caller, status = 200) {
  const fresh = await repo.getTripSnapshotByCode(joinCode);
  return json(await serializeSnapshot(fresh, caller, false), status, {
    ETag: buildTripEtag(fresh.trip, caller, false)
  });
}
