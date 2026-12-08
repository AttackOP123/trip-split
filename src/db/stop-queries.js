/**
 * Route stop persistence queries: insertion, updates, re-sequencing, deletion, and endpoint sync.
 */

import { AUDIT_ACTIONS, DEFAULT_TRAVEL_MODE } from '../shared/constants.js';
import { AppError } from './errors.js';
import { buildPartialUpdate, newId } from './helpers.js';
import { runVersioned } from './versioning.js';

const STOP_UPDATE_COLUMNS = {
  name: 'name',
  arrivalAt: 'arrival_at',
  departureAt: 'departure_at',
  durationHours: 'duration_hours',
  notes: 'notes',
  travelModeToNext: 'travel_mode_to_next'
};

/**
 * Synchronizes `trips.origin` and `trips.destination` to match the first and last stops.
 * @param {object} tx
 * @param {string} tripId
 * @returns {Promise<void>}
 */
export async function syncTripEndpoints(tx, tripId) {
  const { rows } = await tx.query('SELECT name FROM stops WHERE trip_id = $1 ORDER BY position ASC', [tripId]);
  if (rows.length >= 2) {
    await tx.query('UPDATE trips SET origin = $1, destination = $2 WHERE id = $3', [
      rows[0].name,
      rows[rows.length - 1].name,
      tripId
    ]);
  }
}

/**
 * Re-sequences stop positions in a single batched `CASE` update and clears the final stop's leg mode.
 * @param {object} tx
 * @param {string} tripId
 * @param {Array<string>} orderedIds
 * @param {string} now
 * @param {boolean} [fillMissingMode=false]
 * @returns {Promise<void>}
 */
export async function resequenceStops(tx, tripId, orderedIds, now, fillMissingMode = false) {
  if (orderedIds.length === 0) return;
  const posCases = [];
  const params = [now, tripId];
  let idx = 3;
  const lastId = orderedIds[orderedIds.length - 1];
  for (let i = 0; i < orderedIds.length; i++) {
    posCases.push(`WHEN $${idx++} THEN ${i}`);
    params.push(orderedIds[i]);
  }
  const lastParamIdx = idx++;
  params.push(lastId);

  const modeExpr = fillMissingMode
    ? `CASE WHEN id = $${lastParamIdx} THEN '' WHEN travel_mode_to_next = '' THEN '${DEFAULT_TRAVEL_MODE}' ELSE travel_mode_to_next END`
    : `CASE WHEN id = $${lastParamIdx} THEN '' ELSE travel_mode_to_next END`;

  await tx.query(
    `UPDATE stops
     SET position = CASE id ${posCases.join(' ')} ELSE position END,
         travel_mode_to_next = ${modeExpr},
         updated_at = $1
     WHERE trip_id = $2`,
    params
  );
}

/**
 * Inserts a route stop at the requested position (or appends at end) and keeps endpoints synced.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<string>}
 */
async function shiftStopsForInsertion(tx, tripId, stopInput, now) {
  const { rows } = await tx.query(
    'SELECT id, position, travel_mode_to_next FROM stops WHERE trip_id = $1 ORDER BY position ASC',
    [tripId]
  );
  const insertPos = stopInput.insertAt !== null && stopInput.insertAt >= 0 && stopInput.insertAt <= rows.length
    ? stopInput.insertAt
    : rows.length;

  if (insertPos < rows.length) {
    await tx.query('UPDATE stops SET position = position + 1, updated_at = $1 WHERE trip_id = $2 AND position >= $3', [now, tripId, insertPos]);
  }
  let modeToNext = stopInput.travelModeToNext || '';
  if (insertPos === rows.length && rows.length > 0 && !rows[rows.length - 1].travel_mode_to_next) {
    await tx.query('UPDATE stops SET travel_mode_to_next = $1, updated_at = $2 WHERE id = $3 AND trip_id = $4', [DEFAULT_TRAVEL_MODE, now, rows[rows.length - 1].id, tripId]);
  } else if (insertPos < rows.length && !modeToNext) {
    modeToNext = DEFAULT_TRAVEL_MODE;
  }
  return { insertPos, modeToNext };
}

export async function insertStopRecord(db, { tripId, stopInput, createdBy, actorName, expectedVersion }) {
  const stopId = newId('stop');
  let insertPos = 0;

  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.STOP_ADDED,
      detail: () => `Added stop "${stopInput.name}" at position ${insertPos + 1}`
    },
    async (tx, { now }) => {
      const slot = await shiftStopsForInsertion(tx, tripId, stopInput, now);
      insertPos = slot.insertPos;
      await tx.query(
        `INSERT INTO stops (id, trip_id, position, name, arrival_at, departure_at, duration_hours, notes, travel_mode_to_next, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
        [stopId, tripId, insertPos, stopInput.name, stopInput.arrivalAt, stopInput.departureAt, stopInput.durationHours, stopInput.notes, slot.modeToNext, createdBy, now]
      );
      await syncTripEndpoints(tx, tripId);
    }
  );
  return stopId;
}

/**
 * Updates fields on a single route stop and re-syncs trip endpoints.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function updateStopRecord(db, { tripId, stopId, patch, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.STOP_UPDATED,
      detail: patch.detail || 'Updated route stop or travel mode'
    },
    async (tx, { now }) => {
      const built = buildPartialUpdate(STOP_UPDATE_COLUMNS, patch, { updated_at: now });
      await tx.query(
        `UPDATE stops SET ${built.setClause} WHERE id = $${built.nextIndex} AND trip_id = $${built.nextIndex + 1}`,
        [...built.params, stopId, tripId]
      );
      await syncTripEndpoints(tx, tripId);
    }
  );
}

/**
 * Reorders all stops in a trip after verifying exact non-duplicate membership.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function reorderStopsRecord(db, { tripId, orderedStopIds, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.STOP_REORDERED,
      detail: 'Reordered trip route stops'
    },
    async (tx, { now }) => {
      const { rows } = await tx.query('SELECT id FROM stops WHERE trip_id = $1', [tripId]);
      const existingSet = new Set(rows.map((r) => r.id));
      const uniqueIds = new Set(orderedStopIds);
      if (
        orderedStopIds.length !== existingSet.size ||
        uniqueIds.size !== existingSet.size ||
        orderedStopIds.some((id) => !existingSet.has(id))
      ) {
        throw new AppError(400, 'Reorder list must contain every stop in the trip without duplicates.');
      }
      await resequenceStops(tx, tripId, orderedStopIds, now, true);
      await syncTripEndpoints(tx, tripId);
    }
  );
}

/**
 * Deletes a route stop, compacts remaining positions, and syncs endpoints.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function deleteStopRecord(db, { tripId, stopId, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.STOP_DELETED,
      detail: 'Removed a stop from the route'
    },
    async (tx, { now }) => {
      await tx.query('DELETE FROM stops WHERE id = $1 AND trip_id = $2', [stopId, tripId]);
      const { rows } = await tx.query('SELECT id FROM stops WHERE trip_id = $1 ORDER BY position ASC', [tripId]);
      await resequenceStops(tx, tripId, rows.map((r) => r.id), now, false);
      await syncTripEndpoints(tx, tripId);
    }
  );
}
