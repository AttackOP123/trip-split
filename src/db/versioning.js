/**
 * Optimistic concurrency locking, version bumping, and activity-log recording for trip mutations.
 */

import { ConflictError } from './errors.js';
import { newId, nowIso } from './helpers.js';

/**
 * Locks the target trip row (`FOR UPDATE` on PostgreSQL) and verifies `expectedVersion`.
 * @param {object} db
 * @param {object} tx
 * @param {string} tripId
 * @param {number|undefined|null} expectedVersion
 * @returns {Promise<number>}
 */
export async function lockTripAndCheckVersion(db, tx, tripId, expectedVersion) {
  const lockClause = db.kind === 'postgres' ? ' FOR UPDATE' : '';
  const cur = await tx.query(`SELECT version FROM trips WHERE id = $1${lockClause}`, [tripId]);
  const currentVersion = Number(cur.rows[0]?.version || 1);
  if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== currentVersion) {
    throw new ConflictError('Another member updated this trip just now. Refreshing latest state.', currentVersion);
  }
  return currentVersion;
}

/**
 * Increments the trip's optimistic version and appends an audit log entry inside an active transaction.
 * @param {object} tx
 * @param {{ tripId: string, actorName: string, action: string, detail: string }} meta
 * @returns {Promise<void>}
 */
export async function bumpVersionAndLog(tx, { tripId, actorName, action, detail }) {
  const now = nowIso();
  await tx.query('UPDATE trips SET version = version + 1, updated_at = $1 WHERE id = $2', [now, tripId]);
  await tx.query(
    `INSERT INTO activity_logs (id, trip_id, actor_name, action, detail, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [newId('log', 10), tripId, actorName, action, detail, now]
  );
}

/**
 * Executes a trip mutation inside a transaction with row locking, expectedVersion verification, and audit logging.
 * @template T
 * @param {object} db
 * @param {{ tripId: string, expectedVersion?: number|null, actorName: string, action: string, detail: string|((res: T) => string) }} meta
 * @param {(tx: object, ctx: { now: string, currentVersion: number }) => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function runVersioned(db, meta, work) {
  return db.withTransaction(async (tx) => {
    const currentVersion = await lockTripAndCheckVersion(db, tx, meta.tripId, meta.expectedVersion);
    const result = await work(tx, { now: nowIso(), currentVersion });
    const detail = typeof meta.detail === 'function' ? meta.detail(result) : meta.detail;
    await bumpVersionAndLog(tx, {
      tripId: meta.tripId,
      actorName: meta.actorName,
      action: meta.action,
      detail
    });
    return result;
  });
}
