/**
 * Planner item persistence helpers shared by TripRepository.
 */

import { randomUUID } from 'node:crypto';

/** Inserts a new collaborative planner item atomically. */
export async function addPlannerItemRecord(repo, { tripId, itemInput, createdBy, actorName, expectedVersion }) {
  const now = new Date().toISOString();
  const itemId = `item_${randomUUID().slice(0, 12)}`;
  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    await tx.query(
      `INSERT INTO trip_items (id, trip_id, stop_id, kind, title, estimated_minor, status, notes, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [itemId, tripId, itemInput.stopId, itemInput.kind, itemInput.title, itemInput.estimatedMinor, itemInput.status, itemInput.notes, createdBy, now]
    );
    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'planner.added',
      detail: `Added ${itemInput.kind} item "${itemInput.title}"`
    });
  });
  return itemId;
}

/** Updates a planner item atomically. */
export async function updatePlannerItemRecord(repo, { tripId, itemId, patch, expectedVersion, actorName }) {
  const now = new Date().toISOString();
  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    const fields = [];
    const params = [];
    let idx = 1;
    for (const [k, col] of [
      ['kind', 'kind'],
      ['status', 'status'],
      ['title', 'title'],
      ['notes', 'notes'],
      ['estimatedMinor', 'estimated_minor'],
      ['stopId', 'stop_id']
    ]) {
      if (patch[k] !== undefined) {
        fields.push(`${col} = $${idx++}`);
        params.push(patch[k]);
      }
    }
    fields.push(`updated_at = $${idx++}`);
    params.push(now, itemId, tripId);
    await tx.query(`UPDATE trip_items SET ${fields.join(', ')} WHERE id = $${idx++} AND trip_id = $${idx}`, params);

    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'planner.updated',
      detail: patch.detail || 'Updated planner item'
    });
  });
}

/** Deletes a planner item atomically. */
export async function deletePlannerItemRecord(repo, { tripId, itemId, expectedVersion, actorName }) {
  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    await tx.query('DELETE FROM trip_items WHERE id = $1 AND trip_id = $2', [itemId, tripId]);
    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'planner.deleted',
      detail: 'Removed planner item'
    });
  });
}
