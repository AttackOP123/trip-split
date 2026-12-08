/**
 * Unified relational repository supporting PostgreSQL (production via DATABASE_URL)
 * and built-in Node SQLite (zero-config local dev & automated tests).
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '../shared/constants.js';
import {
  ConflictError,
  createDatabaseAdapter,
  mapExpenseRow,
  mapMemberRow,
  mapPlannerItemRow,
  mapSettlementPaymentRow,
  mapStopRow,
  mapTripRow,
  toSqliteSql
} from './adapter.js';
import {
  createAuthSessionRecord,
  createUserRecord,
  findUserBySessionHash,
  findUserRecordByEmail,
  findUserRecordById,
  updateUserProfileRecord
} from './user-queries.js';
import { addSettlementPaymentRecord, deleteSettlementPaymentRecord } from './settlement-queries.js';
import { addPlannerItemRecord, deletePlannerItemRecord, updatePlannerItemRecord } from './planner-queries.js';
import { ensureUpgradeColumns } from './schema-upgrade.js';

export { ConflictError, createDatabaseAdapter };

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR =
  [
    resolve(HERE, '../../migrations'),
    resolve(process.cwd(), 'migrations'),
    resolve(HERE, 'migrations')
  ].find((dir) => existsSync(dir)) || resolve(HERE, '../../migrations');

export class TripRepository {
  constructor(adapter) {
    this.db = adapter;
    this.migrated = false;
  }

  async migrate() {
    if (this.migrated) return;
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      const rawSql = readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8');
      const statements = rawSql
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const stmt of statements) {
        await this.db.query(toSqliteSql(stmt));
      }
    }
    await ensureUpgradeColumns(this.db);
    this.migrated = true;
  }

  createUser(input) { return createUserRecord(this.db, input); }
  findUserByEmail(email) { return findUserRecordByEmail(this.db, email); }
  findUserById(userId) { return findUserRecordById(this.db, userId); }
  updateUserProfile(userId, patch) { return updateUserProfileRecord(this.db, userId, patch); }
  createAuthSession(input) { return createAuthSessionRecord(this.db, input); }
  findUserBySessionTokenHash(tokenHash) { return findUserBySessionHash(this.db, tokenHash); }

  async deleteAuthSession(tokenHash) {
    await this.db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
  }

  async findTripIdByCode(joinCode) {
    const code = String(joinCode || '').toUpperCase().trim();
    const { rows } = await this.db.query('SELECT id FROM trips WHERE join_code = $1', [code]);
    return rows[0]?.id || null;
  }

  async getTripHeaderAndMembers(joinCode) {
    const code = String(joinCode || '').toUpperCase().trim();
    const tripRes = await this.db.query('SELECT id, join_code, version FROM trips WHERE join_code = $1', [code]);
    if (tripRes.rows.length === 0) return null;
    const trip = tripRes.rows[0];
    const membersRes = await this.db.query(
      'SELECT id, user_id, token_hash FROM members WHERE trip_id = $1',
      [trip.id]
    );
    return {
      trip: { id: trip.id, joinCode: trip.join_code, version: Number(trip.version) },
      members: membersRes.rows.map((r) => ({ id: r.id, userId: r.user_id || null, tokenHash: r.token_hash }))
    };
  }

  async listTripsForUser(userId) {
    if (!userId) return [];
    const { rows } = await this.db.query(
      `SELECT t.*,
              (SELECT COUNT(*) FROM members m WHERE m.trip_id = t.id) AS member_count,
              (SELECT COUNT(*) FROM stops s WHERE s.trip_id = t.id) AS stop_count,
              (SELECT COUNT(*) FROM expenses e WHERE e.trip_id = t.id) AS expense_count,
              (SELECT COALESCE(SUM(e.amount_minor), 0) FROM expenses e WHERE e.trip_id = t.id) AS total_minor
       FROM trips t
       INNER JOIN members me ON me.trip_id = t.id AND me.user_id = $1
       ORDER BY CASE WHEN t.status = 'active' THEN 0 ELSE 1 END, t.updated_at DESC
       LIMIT 50`,
      [userId]
    );
    return rows.map((r) => ({
      ...mapTripRow(r),
      memberCount: Number(r.member_count || 0),
      stopCount: Number(r.stop_count || 0),
      expenseCount: Number(r.expense_count || 0),
      totalMinor: Number(r.total_minor || 0)
    }));
  }

  async getTripSnapshotByCode(joinCode) {
    const code = String(joinCode || '').toUpperCase().trim();
    return this.db.withReadTransaction(async (tx) => {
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
        tx.query('SELECT * FROM activity_logs WHERE trip_id = $1 ORDER BY created_at DESC LIMIT 40', [trip.id])
      ]);

      const splitsByExpense = new Map();
      for (const s of splitsRes.rows) {
        const list = splitsByExpense.get(s.expense_id) || [];
        list.push({
          memberId: s.member_id,
          shareMinor: Number(s.share_minor),
          isOverride: Number(s.is_override || 0)
        });
        splitsByExpense.set(s.expense_id, list);
      }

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

  async createTrip({ tripInput, joinCode, adminTokenHash, userId = null, adminUpiId = '' }) {
    const now = new Date().toISOString();
    const tripId = `trip_${randomUUID().slice(0, 12)}`;
    const adminId = `mem_${randomUUID().slice(0, 12)}`;
    const originId = `stop_${randomUUID().slice(0, 12)}`;
    const destId = `stop_${randomUUID().slice(0, 12)}`;

    await this.db.withTransaction(async (tx) => {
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
         VALUES ($1, $2, $3, 'trip.created', $4, $5)`,
        [`log_${randomUUID().slice(0, 10)}`, tripId, tripInput.adminName, `Created trip ${tripInput.name} (${tripInput.origin} → ${tripInput.destination})`, now]
      );
    });

    return { tripId, adminId, joinCode };
  }

  async _lockTripAndCheckVersion(tx, tripId, expectedVersion) {
    const lockClause = this.db.kind === 'postgres' ? ' FOR UPDATE' : '';
    const cur = await tx.query(`SELECT version FROM trips WHERE id = $1${lockClause}`, [tripId]);
    const currentVersion = Number(cur.rows[0]?.version || 1);
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== currentVersion) {
      throw new ConflictError('Another member updated this trip just now. Refreshing latest state.', currentVersion);
    }
    return currentVersion;
  }

  async _bumpVersionAndLog(tx, { tripId, expectedVersion, actorName, action, detail, alreadyChecked = false }) {
    const now = new Date().toISOString();
    const currentVersion = alreadyChecked
      ? Number((await tx.query('SELECT version FROM trips WHERE id = $1', [tripId])).rows[0]?.version || 1)
      : await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    await tx.query('UPDATE trips SET version = version + 1, updated_at = $1 WHERE id = $2', [now, tripId]);
    await tx.query(
      `INSERT INTO activity_logs (id, trip_id, actor_name, action, detail, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [`log_${randomUUID().slice(0, 10)}`, tripId, actorName, action, detail, now]
    );
    return currentVersion + 1;
  }

  async _insertSplitsBatch(tx, expenseId, splits) {
    if (!splits || splits.length === 0) return;
    const placeholders = [];
    const params = [];
    let idx = 1;
    for (const sp of splits) {
      placeholders.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++})`);
      params.push(expenseId, sp.memberId, sp.shareMinor, sp.isOverride ? 1 : 0);
    }
    await tx.query(
      `INSERT INTO expense_splits (expense_id, member_id, share_minor, is_override) VALUES ${placeholders.join(', ')}`,
      params
    );
  }

  async _syncTripEndpoints(tx, tripId) {
    const { rows } = await tx.query('SELECT name FROM stops WHERE trip_id = $1 ORDER BY position ASC', [tripId]);
    if (rows.length >= 2) {
      await tx.query('UPDATE trips SET origin = $1, destination = $2 WHERE id = $3', [
        rows[0].name,
        rows[rows.length - 1].name,
        tripId
      ]);
    }
  }

  async setInviteEnabled({ tripId, inviteEnabled, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      await tx.query('UPDATE trips SET invite_enabled = $1 WHERE id = $2', [inviteEnabled ? 1 : 0, tripId]);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'trip.invite_toggled',
        detail: inviteEnabled ? 'Enabled invite link & join code' : 'Paused new joins via invite link'
      });
    });
  }

  async regenerateJoinCode({ tripId, newJoinCode, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      await tx.query('UPDATE trips SET join_code = $1 WHERE id = $2', [newJoinCode, tripId]);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'trip.code_rotated',
        detail: 'Generated a new invite join code (previous code invalidated)'
      });
    });
  }

  async updateTrip({ tripId, patch, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      const sets = [];
      const params = [];
      let idx = 1;
      for (const [key, col] of [
        ['name', 'name'],
        ['startDate', 'start_date'],
        ['endDate', 'end_date'],
        ['budgetMinor', 'budget_minor']
      ]) {
        if (patch[key] !== undefined) {
          sets.push(`${col} = $${idx++}`);
          params.push(patch[key]);
        }
      }
      if (sets.length > 0) {
        params.push(tripId);
        await tx.query(`UPDATE trips SET ${sets.join(', ')} WHERE id = $${idx}`, params);
      }
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'trip.updated',
        detail: patch.detail || 'Updated trip settings'
      });
    });
  }

  async addMember({ tripId, memberInput, tokenHash, userId = null, actorName }) {
    const now = new Date().toISOString();
    const memberId = `mem_${randomUUID().slice(0, 12)}`;
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, undefined);
      await tx.query(
        `INSERT INTO members (id, trip_id, user_id, name, role, status, joined_at, left_at, token_hash, upi_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10)`,
        [memberId, tripId, userId, memberInput.name, memberInput.role, MEMBER_STATUS.ACTIVE, memberInput.joinedAt, tokenHash, memberInput.upiId || '', now]
      );
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName: actorName || memberInput.name,
        action: 'member.joined',
        detail: `${memberInput.name} joined (${memberInput.joinedAt.slice(0, 10)})`
      });
    });
    return memberId;
  }

  async updateMember({ tripId, memberId, patch, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      const sets = [];
      const params = [];
      let idx = 1;
      for (const [key, col] of [
        ['role', 'role'],
        ['status', 'status'],
        ['leftAt', 'left_at'],
        ['joinedAt', 'joined_at'],
        ['upiId', 'upi_id']
      ]) {
        if (patch[key] !== undefined) {
          sets.push(`${col} = $${idx++}`);
          params.push(patch[key]);
        }
      }
      if (sets.length > 0) {
        params.push(memberId, tripId);
        await tx.query(`UPDATE members SET ${sets.join(', ')} WHERE id = $${idx++} AND trip_id = $${idx}`, params);
      }
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'member.updated',
        detail: patch.detail || 'Updated member status/role'
      });
    });
  }

  async insertStop({ tripId, stopInput, createdBy, actorName, expectedVersion }) {
    const now = new Date().toISOString();
    const stopId = `stop_${randomUUID().slice(0, 12)}`;

    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      const { rows } = await tx.query(
        'SELECT id, position, travel_mode_to_next FROM stops WHERE trip_id = $1 ORDER BY position ASC',
        [tripId]
      );
      let insertPos = rows.length;
      if (stopInput.insertAt !== null && stopInput.insertAt >= 0 && stopInput.insertAt <= rows.length) {
        insertPos = stopInput.insertAt;
      }

      if (insertPos < rows.length) {
        await tx.query(
          'UPDATE stops SET position = position + 1, updated_at = $1 WHERE trip_id = $2 AND position >= $3',
          [now, tripId, insertPos]
        );
      }

      let modeToNext = stopInput.travelModeToNext || '';
      if (insertPos === rows.length && rows.length > 0 && !rows[rows.length - 1].travel_mode_to_next) {
        await tx.query('UPDATE stops SET travel_mode_to_next = $1, updated_at = $2 WHERE id = $3 AND trip_id = $4', ['car', now, rows[rows.length - 1].id, tripId]);
      } else if (insertPos < rows.length && !modeToNext) {
        modeToNext = 'car';
      }

      await tx.query(
        `INSERT INTO stops (id, trip_id, position, name, arrival_at, departure_at, duration_hours, notes, travel_mode_to_next, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
        [
          stopId, tripId, insertPos, stopInput.name, stopInput.arrivalAt, stopInput.departureAt,
          stopInput.durationHours, stopInput.notes, modeToNext, createdBy, now
        ]
      );

      await this._syncTripEndpoints(tx, tripId);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'stop.added',
        detail: `Added stop "${stopInput.name}" at position ${insertPos + 1}`
      });
    });

    return stopId;
  }

  async updateStop({ tripId, stopId, patch, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      const fields = [];
      const params = [];
      let idx = 1;
      for (const [k, col] of Object.entries({
        name: 'name',
        arrivalAt: 'arrival_at',
        departureAt: 'departure_at',
        durationHours: 'duration_hours',
        notes: 'notes',
        travelModeToNext: 'travel_mode_to_next'
      })) {
        if (patch[k] !== undefined) {
          fields.push(`${col} = $${idx++}`);
          params.push(patch[k]);
        }
      }
      fields.push(`updated_at = $${idx++}`);
      params.push(now, stopId, tripId);
      await tx.query(`UPDATE stops SET ${fields.join(', ')} WHERE id = $${idx++} AND trip_id = $${idx}`, params);

      await this._syncTripEndpoints(tx, tripId);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'stop.updated',
        detail: patch.detail || 'Updated route stop or travel mode'
      });
    });
  }

  async reorderStops({ tripId, orderedStopIds, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      const { rows } = await tx.query('SELECT id FROM stops WHERE trip_id = $1', [tripId]);
      const existingSet = new Set(rows.map((r) => r.id));
      const uniqueIds = new Set(orderedStopIds);
      if (
        orderedStopIds.length !== existingSet.size ||
        uniqueIds.size !== existingSet.size ||
        orderedStopIds.some((id) => !existingSet.has(id))
      ) {
        const err = new Error('Reorder list must contain every stop in the trip without duplicates.');
        err.status = 400;
        throw err;
      }
      const posCases = [];
      const params = [now, tripId];
      let idx = 3;
      const lastId = orderedStopIds[orderedStopIds.length - 1];
      for (let i = 0; i < orderedStopIds.length; i++) {
        posCases.push(`WHEN $${idx++} THEN ${i}`);
        params.push(orderedStopIds[i]);
      }
      const lastParamIdx = idx++;
      params.push(lastId);
      await tx.query(
        `UPDATE stops
         SET position = CASE id ${posCases.join(' ')} ELSE position END,
             travel_mode_to_next = CASE WHEN id = $${lastParamIdx} THEN '' WHEN travel_mode_to_next = '' THEN 'car' ELSE travel_mode_to_next END,
             updated_at = $1
         WHERE trip_id = $2`,
        params
      );
      await this._syncTripEndpoints(tx, tripId);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'stop.reordered',
        detail: 'Reordered trip route stops'
      });
    });
  }

  async deleteStop({ tripId, stopId, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      await tx.query('DELETE FROM stops WHERE id = $1 AND trip_id = $2', [stopId, tripId]);
      const { rows } = await tx.query('SELECT id FROM stops WHERE trip_id = $1 ORDER BY position ASC', [tripId]);
      for (let i = 0; i < rows.length; i++) {
        const isLast = i === rows.length - 1;
        await tx.query(
          `UPDATE stops SET position = $1, travel_mode_to_next = CASE WHEN $2 = 1 THEN '' ELSE travel_mode_to_next END, updated_at = $3 WHERE id = $4 AND trip_id = $5`,
          [i, isLast ? 1 : 0, now, rows[i].id, tripId]
        );
      }
      await this._syncTripEndpoints(tx, tripId);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'stop.deleted',
        detail: 'Removed a stop from the route'
      });
    });
  }

  async addExpense({ tripId, expenseInput, splits, createdBy, actorName, expectedVersion }) {
    const now = new Date().toISOString();
    const expenseId = `exp_${randomUUID().slice(0, 12)}`;

    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      await tx.query(
        `INSERT INTO expenses (id, trip_id, title, amount_minor, original_amount_minor, original_currency, exchange_rate, category, expense_date, paid_by, split_type, is_fixed_cost, admin_override, stop_id, venue_name, sections_json, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)`,
        [
          expenseId, tripId, expenseInput.title, expenseInput.amountMinor,
          expenseInput.originalAmountMinor, expenseInput.originalCurrency, expenseInput.exchangeRate,
          expenseInput.category, expenseInput.expenseDate, expenseInput.paidBy, expenseInput.splitType,
          expenseInput.isFixedCost ? 1 : 0, expenseInput.adminOverride ? 1 : 0,
          expenseInput.stopId, expenseInput.venueName || '', JSON.stringify(expenseInput.sections || []),
          expenseInput.notes, createdBy, now
        ]
      );

      await this._insertSplitsBatch(tx, expenseId, splits);

      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'expense.added',
        detail: `Logged "${expenseInput.title}"`
      });
    });

    return expenseId;
  }

  async updateExpense({ tripId, expenseId, expenseInput, splits, actorName, expectedVersion }) {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      await tx.query(
        `UPDATE expenses
         SET title = $1, amount_minor = $2, original_amount_minor = $3, original_currency = $4,
             exchange_rate = $5, category = $6, expense_date = $7, paid_by = $8, split_type = $9,
             is_fixed_cost = $10, admin_override = $11, stop_id = $12, venue_name = $13,
             sections_json = $14, notes = $15, updated_at = $16
         WHERE id = $17 AND trip_id = $18`,
        [
          expenseInput.title, expenseInput.amountMinor, expenseInput.originalAmountMinor,
          expenseInput.originalCurrency, expenseInput.exchangeRate, expenseInput.category,
          expenseInput.expenseDate, expenseInput.paidBy, expenseInput.splitType,
          expenseInput.isFixedCost ? 1 : 0, expenseInput.adminOverride ? 1 : 0,
          expenseInput.stopId, expenseInput.venueName || '', JSON.stringify(expenseInput.sections || []),
          expenseInput.notes, now, expenseId, tripId
        ]
      );
      await tx.query('DELETE FROM expense_splits WHERE expense_id = $1', [expenseId]);
      await this._insertSplitsBatch(tx, expenseId, splits);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'expense.updated',
        detail: `Updated "${expenseInput.title}"`
      });
    });
  }

  async deleteExpense({ tripId, expenseId, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      await tx.query('DELETE FROM expenses WHERE id = $1 AND trip_id = $2', [expenseId, tripId]);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: 'expense.deleted',
        detail: 'Removed an expense entry'
      });
    });
  }

  addPlannerItem(input) { return addPlannerItemRecord(this, input); }
  updatePlannerItem(input) { return updatePlannerItemRecord(this, input); }
  deletePlannerItem(input) { return deletePlannerItemRecord(this, input); }

  addSettlementPayment(input) { return addSettlementPaymentRecord(this, input); }
  deleteSettlementPayment(input) { return deleteSettlementPaymentRecord(this, input); }

  async setTripStatus({ tripId, status, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    const closedAt = status === TRIP_STATUS.CLOSED ? now : null;
    await this.db.withTransaction(async (tx) => {
      await this._lockTripAndCheckVersion(tx, tripId, expectedVersion);
      await tx.query('UPDATE trips SET status = $1, closed_at = $2 WHERE id = $3', [status, closedAt, tripId]);
      await this._bumpVersionAndLog(tx, {
        tripId,
        alreadyChecked: true,
        actorName,
        action: status === TRIP_STATUS.CLOSED ? 'trip.closed' : 'trip.reopened',
        detail: status === TRIP_STATUS.CLOSED ? 'Closed trip and finalized settlement plan' : 'Reopened trip for edits'
      });
    });
  }
}
