/**
 * Read-model queries for trips, directory listings, ETag pre-checks, and full trip snapshots.
 */

import { DB_LIMITS } from '../shared/constants.js';
import { canonicalJoinCode } from './helpers.js';
import {
  mapExpenseRow,
  mapMemberRow,
  mapPlannerItemRow,
  mapSettlementPaymentRow,
  mapStopRow,
  mapTripRow
} from './row-mappers.js';

/**
 * Looks up a trip primary ID by its join code.
 * @param {object} db
 * @param {string} joinCode
 * @returns {Promise<string|null>}
 */
export async function findTripIdByCode(db, joinCode) {
  const code = canonicalJoinCode(joinCode);
  const { rows } = await db.query('SELECT id FROM trips WHERE join_code = $1', [code]);
  return rows[0]?.id || null;
}

/**
 * Fetches minimal trip header and member identities for fast ETag / 304 pre-checks.
 * @param {object} db
 * @param {string} joinCode
 * @returns {Promise<{ trip: object, members: Array<object> }|null>}
 */
export async function getTripHeaderAndMembers(db, joinCode) {
  const code = canonicalJoinCode(joinCode);
  const tripRes = await db.query('SELECT id, join_code, version FROM trips WHERE join_code = $1', [code]);
  if (tripRes.rows.length === 0) return null;
  const trip = tripRes.rows[0];
  const membersRes = await db.query(
    'SELECT id, user_id, token_hash FROM members WHERE trip_id = $1',
    [trip.id]
  );
  return {
    trip: { id: trip.id, joinCode: trip.join_code, version: Number(trip.version) },
    members: membersRes.rows.map((r) => ({ id: r.id, userId: r.user_id || null, tokenHash: r.token_hash }))
  };
}

/**
 * Lists trips belonging to an authenticated user with aggregate member/stop/expense metrics.
 * @param {object} db
 * @param {string} userId
 * @returns {Promise<Array<object>>}
 */
export async function listTripsForUser(db, userId) {
  if (!userId) return [];
  const { rows } = await db.query(
    `SELECT t.*,
            COALESCE(mc.cnt, 0) AS member_count,
            COALESCE(sc.cnt, 0) AS stop_count,
            COALESCE(ec.cnt, 0) AS expense_count,
            COALESCE(ec.total_minor, 0) AS total_minor
     FROM trips t
     INNER JOIN members me ON me.trip_id = t.id AND me.user_id = $1
     LEFT JOIN (SELECT trip_id, COUNT(*) AS cnt FROM members GROUP BY trip_id) mc ON mc.trip_id = t.id
     LEFT JOIN (SELECT trip_id, COUNT(*) AS cnt FROM stops GROUP BY trip_id) sc ON sc.trip_id = t.id
     LEFT JOIN (SELECT trip_id, COUNT(*) AS cnt, COALESCE(SUM(amount_minor), 0) AS total_minor FROM expenses GROUP BY trip_id) ec ON ec.trip_id = t.id
     ORDER BY CASE WHEN t.status = 'active' THEN 0 ELSE 1 END, t.updated_at DESC
     LIMIT $2`,
    [userId, DB_LIMITS.TRIP_LIST_LIMIT]
  );
  return rows.map((r) => ({
    ...mapTripRow(r),
    memberCount: Number(r.member_count || 0),
    stopCount: Number(r.stop_count || 0),
    expenseCount: Number(r.expense_count || 0),
    totalMinor: Number(r.total_minor || 0)
  }));
}

function groupSplitsByExpense(splitRows) {
  const splitsByExpense = new Map();
  for (const s of splitRows) {
    const list = splitsByExpense.get(s.expense_id) || [];
    list.push({
      memberId: s.member_id,
      shareMinor: Number(s.share_minor),
      isOverride: Number(s.is_override || 0)
    });
    splitsByExpense.set(s.expense_id, list);
  }
  return splitsByExpense;
}

/**
 * Reads a consistent point-in-time snapshot of a trip and all child entities.
 * @param {object} db
 * @param {string} joinCode
 * @returns {Promise<object|null>}
 */
export async function getTripSnapshotByCode(db, joinCode) {
  const code = canonicalJoinCode(joinCode);
  return db.withReadTransaction(async (tx) => {
    const tripRes = await tx.query('SELECT * FROM trips WHERE join_code = $1', [code]);
    if (tripRes.rows.length === 0) return null;
    const trip = mapTripRow(tripRes.rows[0]);

    const [membersRes, stopsRes, expensesRes, splitsRes, itemsRes, paymentsRes, logsRes] = await Promise.all([
      tx.query('SELECT * FROM members WHERE trip_id = $1 ORDER BY joined_at ASC, created_at ASC', [trip.id]),
      tx.query('SELECT * FROM stops WHERE trip_id = $1 ORDER BY position ASC', [trip.id]),
      tx.query('SELECT * FROM expenses WHERE trip_id = $1 ORDER BY expense_date DESC, created_at DESC', [trip.id]),
      tx.query(
        `SELECT es.* FROM expense_splits es
         INNER JOIN expenses e ON e.id = es.expense_id
         WHERE e.trip_id = $1`,
        [trip.id]
      ),
      tx.query('SELECT * FROM trip_items WHERE trip_id = $1 ORDER BY created_at DESC', [trip.id]),
      tx.query('SELECT * FROM settlement_payments WHERE trip_id = $1 ORDER BY paid_at DESC, created_at DESC', [trip.id]),
      tx.query('SELECT * FROM activity_logs WHERE trip_id = $1 ORDER BY created_at DESC LIMIT $2', [trip.id, DB_LIMITS.ACTIVITY_LOG_LIMIT])
    ]);

    const splitsByExpense = groupSplitsByExpense(splitsRes.rows);
    return {
      trip,
      members: membersRes.rows.map(mapMemberRow),
      stops: stopsRes.rows.map(mapStopRow),
      expenses: expensesRes.rows.map((e) => mapExpenseRow(e, splitsByExpense.get(e.id) || [])),
      plannerItems: itemsRes.rows.map(mapPlannerItemRow),
      settlementPayments: paymentsRes.rows.map(mapSettlementPaymentRow),
      logs: logsRes.rows.map((l) => ({
        id: l.id,
        actorName: l.actor_name,
        action: l.action,
        detail: l.detail,
        createdAt: l.created_at
      }))
    };
  });
}
