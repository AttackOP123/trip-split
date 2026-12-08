/**
 * Trip creation and lifecycle mutation queries.
 */

import { AUDIT_ACTIONS, MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '../shared/constants.js';
import { buildPartialUpdate, newId, nowIso, toFlag } from './helpers.js';
import { runVersioned } from './versioning.js';

const TRIP_UPDATE_COLUMNS = {
  name: 'name',
  startDate: 'start_date',
  endDate: 'end_date',
  budgetMinor: 'budget_minor'
};

/**
 * Creates a new trip with its initial Admin member, origin/destination stops, and audit entry.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<{ tripId: string, adminId: string, joinCode: string }>}
 */
export async function createTripRecord(db, { tripInput, joinCode, adminTokenHash, userId = null, adminUpiId = '' }) {
  const now = nowIso();
  const tripId = newId('trip');
  const adminId = newId('mem');
  const originId = newId('stop');
  const destId = newId('stop');

  await db.withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO trips (id, join_code, invite_enabled, name, origin, destination, start_date, end_date, base_currency, budget_minor, status, version, created_at, updated_at)
       VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11, $11)`,
      [
        tripId, joinCode, tripInput.name, tripInput.origin, tripInput.destination,
        tripInput.startDate, tripInput.endDate, tripInput.baseCurrency, tripInput.budgetMinor,
        TRIP_STATUS.ACTIVE, now
      ]
    );

    await tx.query(
      `INSERT INTO members (id, trip_id, user_id, name, role, status, joined_at, token_hash, upi_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [adminId, tripId, userId, tripInput.adminName, MEMBER_ROLES.ADMIN, MEMBER_STATUS.ACTIVE, `${tripInput.startDate}T00:00:00.000Z`, adminTokenHash, adminUpiId, now]
    );

    await tx.query(
      `INSERT INTO stops (id, trip_id, position, name, arrival_at, departure_at, duration_hours, notes, travel_mode_to_next, created_by, created_at, updated_at)
       VALUES ($1, $2, 0, $3, $4, $4, 0, 'Trip origin', $5, $6, $7, $7)`,
      [originId, tripId, tripInput.origin, `${tripInput.startDate}T08:00`, tripInput.initialMode, adminId, now]
    );

    await tx.query(
      `INSERT INTO stops (id, trip_id, position, name, arrival_at, departure_at, duration_hours, notes, travel_mode_to_next, created_by, created_at, updated_at)
       VALUES ($1, $2, 1, $3, $4, $4, 0, 'Final destination', '', $5, $6, $6)`,
      [destId, tripId, tripInput.destination, `${tripInput.endDate}T18:00`, adminId, now]
    );

    await tx.query(
      `INSERT INTO activity_logs (id, trip_id, actor_name, action, detail, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId('log', 10), tripId, tripInput.adminName, AUDIT_ACTIONS.TRIP_CREATED, `Created trip ${tripInput.name} (${tripInput.origin} → ${tripInput.destination})`, now]
    );
  });

  return { tripId, adminId, joinCode };
}

/**
 * Enables or pauses trip invites under optimistic concurrency control.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function setInviteEnabledRecord(db, { tripId, inviteEnabled, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.TRIP_INVITE_TOGGLED,
      detail: inviteEnabled ? 'Enabled invite link & join code' : 'Paused new joins via invite link'
    },
    (tx) => tx.query('UPDATE trips SET invite_enabled = $1 WHERE id = $2', [toFlag(inviteEnabled), tripId])
  );
}

/**
 * Rotates a trip's join code, invalidating previous invite links.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function regenerateJoinCodeRecord(db, { tripId, newJoinCode, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.TRIP_CODE_ROTATED,
      detail: 'Generated a new invite join code (previous code invalidated)'
    },
    (tx) => tx.query('UPDATE trips SET join_code = $1 WHERE id = $2', [newJoinCode, tripId])
  );
}

/**
 * Updates editable trip settings (name, dates, budget) via partial SQL builder.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function updateTripRecord(db, { tripId, patch, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.TRIP_UPDATED,
      detail: patch.detail || 'Updated trip settings'
    },
    async (tx) => {
      const built = buildPartialUpdate(TRIP_UPDATE_COLUMNS, patch);
      if (!built.hasChanges) return;
      await tx.query(
        `UPDATE trips SET ${built.setClause} WHERE id = $${built.nextIndex}`,
        [...built.params, tripId]
      );
    }
  );
}

/**
 * Transitions a trip between `active` and `closed` statuses.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function setTripStatusRecord(db, { tripId, status, expectedVersion, actorName }) {
  const closedAt = status === TRIP_STATUS.CLOSED ? nowIso() : null;
  const isClosed = status === TRIP_STATUS.CLOSED;
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: isClosed ? AUDIT_ACTIONS.TRIP_CLOSED : AUDIT_ACTIONS.TRIP_REOPENED,
      detail: isClosed ? 'Closed trip and finalized settlement plan' : 'Reopened trip for edits'
    },
    (tx) => tx.query('UPDATE trips SET status = $1, closed_at = $2 WHERE id = $3', [status, closedAt, tripId])
  );
}
