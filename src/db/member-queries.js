/**
 * Trip member creation and partial update persistence queries.
 */

import { AUDIT_ACTIONS, MEMBER_STATUS } from '../shared/constants.js';
import { buildPartialUpdate, newId, nowIso } from './helpers.js';
import { runVersioned } from './versioning.js';

const MEMBER_UPDATE_COLUMNS = {
  role: 'role',
  status: 'status',
  leftAt: 'left_at',
  joinedAt: 'joined_at',
  upiId: 'upi_id'
};

/**
 * Adds a new member to a trip and logs the join event atomically.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<string>}
 */
export async function addMemberRecord(db, { tripId, memberInput, tokenHash, userId = null, actorName }) {
  const memberId = newId('mem');
  await runVersioned(
    db,
    {
      tripId,
      actorName: actorName || memberInput.name,
      action: AUDIT_ACTIONS.MEMBER_JOINED,
      detail: `${memberInput.name} joined (${memberInput.joinedAt.slice(0, 10)})`
    },
    (tx) =>
      tx.query(
        `INSERT INTO members (id, trip_id, user_id, name, role, status, joined_at, left_at, token_hash, upi_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10)`,
        [memberId, tripId, userId, memberInput.name, memberInput.role, MEMBER_STATUS.ACTIVE, memberInput.joinedAt, tokenHash, memberInput.upiId || '', nowIso()]
      )
  );
  return memberId;
}

/**
 * Applies partial updates (role, status, joinedAt, leftAt, upiId) to a trip member.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function updateMemberRecord(db, { tripId, memberId, patch, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.MEMBER_UPDATED,
      detail: patch.detail || 'Updated member status/role'
    },
    async (tx) => {
      const built = buildPartialUpdate(MEMBER_UPDATE_COLUMNS, patch);
      if (!built.hasChanges) return;
      await tx.query(
        `UPDATE members SET ${built.setClause} WHERE id = $${built.nextIndex} AND trip_id = $${built.nextIndex + 1}`,
        [...built.params, memberId, tripId]
      );
    }
  );
}
