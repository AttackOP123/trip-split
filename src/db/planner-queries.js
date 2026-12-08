/**
 * Planner item persistence helpers.
 */

import { AUDIT_ACTIONS } from '../shared/constants.js';
import { buildPartialUpdate, newId } from './helpers.js';
import { runVersioned } from './versioning.js';

const PLANNER_UPDATE_COLUMNS = {
  kind: 'kind',
  status: 'status',
  title: 'title',
  notes: 'notes',
  estimatedMinor: 'estimated_minor',
  stopId: 'stop_id'
};

/**
 * Inserts a new collaborative planner item atomically.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<string>}
 */
export async function addPlannerItemRecord(db, { tripId, itemInput, createdBy, actorName, expectedVersion }) {
  const itemId = newId('item');
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.PLANNER_ADDED,
      detail: `Added ${itemInput.kind} item "${itemInput.title}"`
    },
    (tx, { now }) =>
      tx.query(
        `INSERT INTO trip_items (id, trip_id, stop_id, kind, title, estimated_minor, status, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [itemId, tripId, itemInput.stopId, itemInput.kind, itemInput.title, itemInput.estimatedMinor, itemInput.status, itemInput.notes, createdBy, now]
      )
  );
  return itemId;
}

/**
 * Updates a planner item atomically via `buildPartialUpdate`.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function updatePlannerItemRecord(db, { tripId, itemId, patch, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.PLANNER_UPDATED,
      detail: patch.detail || 'Updated planner item'
    },
    (tx, { now }) => {
      const built = buildPartialUpdate(PLANNER_UPDATE_COLUMNS, patch, { updated_at: now });
      return tx.query(
        `UPDATE trip_items SET ${built.setClause} WHERE id = $${built.nextIndex} AND trip_id = $${built.nextIndex + 1}`,
        [...built.params, itemId, tripId]
      );
    }
  );
}

/**
 * Deletes a planner item atomically.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function deletePlannerItemRecord(db, { tripId, itemId, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.PLANNER_DELETED,
      detail: 'Removed planner item'
    },
    (tx) => tx.query('DELETE FROM trip_items WHERE id = $1 AND trip_id = $2', [itemId, tripId])
  );
}
