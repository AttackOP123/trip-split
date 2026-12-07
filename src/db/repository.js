/**
 * Unified relational repository supporting PostgreSQL (production via DATABASE_URL)
 * and built-in Node SQLite (zero-config local dev & automated tests).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '../shared/constants.js';
import {
  ConflictError,
  createDatabaseAdapter,
  mapExpenseRow,
  mapMemberRow,
  mapStopRow,
  mapTripRow,
  toSqliteSql
} from './adapter.js';

export { ConflictError, createDatabaseAdapter };

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(HERE, '../../migrations');

function mapPlannerItemRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    stopId: r.stop_id || null,
    kind: r.kind,
    title: r.title,
    estimatedMinor: Number(r.estimated_minor || 0),
    status: r.status,
    notes: r.notes || '',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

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
    this.migrated = true;
  }

  async findTripIdByCode(joinCode) {
    const code = String(joinCode || '').toUpperCase().trim();
    const { rows } = await this.db.query('SELECT id FROM trips WHERE join_code = $1', [code]);
    return rows[0]?.id || null;
  }

  async listRecentPublicTrips() {
    const { rows } = await this.db.query(
      `SELECT t.*,
              (SELECT COUNT(*) FROM members m WHERE m.trip_id = t.id) AS member_count,
              (SELECT COUNT(*) FROM stops s WHERE s.trip_id = t.id) AS stop_count,
              (SELECT COUNT(*) FROM expenses e WHERE e.trip_id = t.id) AS expense_count,
              (SELECT COALESCE(SUM(e.amount_minor), 0) FROM expenses e WHERE e.trip_id = t.id) AS total_minor
       FROM trips t
       ORDER BY CASE WHEN t.status = 'active' THEN 0 ELSE 1 END, t.updated_at DESC
       LIMIT 30`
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
    const tripRes = await this.db.query('SELECT * FROM trips WHERE join_code = $1', [code]);
    if (tripRes.rows.length === 0) return null;
    const trip = mapTripRow(tripRes.rows[0]);

    const [membersRes, stopsRes, expensesRes, splitsRes, itemsRes, logsRes] = await Promise.all([
      this.db.query('SELECT * FROM members WHERE trip_id = $1 ORDER BY joined_at ASC, created_at ASC', [trip.id]),
      this.db.query('SELECT * FROM stops WHERE trip_id = $1 ORDER BY position ASC', [trip.id]),
      this.db.query('SELECT * FROM expenses WHERE trip_id = $1 ORDER BY expense_date DESC, created_at DESC', [trip.id]),
      this.db.query(
        `SELECT es.* FROM expense_splits es
         INNER JOIN expenses e ON e.id = es.expense_id
         WHERE e.trip_id = $1`,
        [trip.id]
      ),
      this.db.query('SELECT * FROM trip_items WHERE trip_id = $1 ORDER BY created_at DESC', [trip.id]),
      this.db.query('SELECT * FROM activity_logs WHERE trip_id = $1 ORDER BY created_at DESC LIMIT 40', [trip.id])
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
      logs: logsRes.rows.map((l) => ({
        id: l.id,
        actorName: l.actor_name,
        action: l.action,
        detail: l.detail,
        createdAt: l.created_at
      }))
    };
  }

  async deleteTripById(tripId) {
    await this.db.query('DELETE FROM trips WHERE id = $1', [tripId]);
  }

  async insertSeedTrip({ trip, members, stops, expenses, plannerItems = [], logs }) {
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO trips (id, join_code, name, origin, destination, start_date, end_date, base_currency, budget_minor, status, is_demo, version, created_at, updated_at, closed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          trip.id, trip.joinCode, trip.name, trip.origin, trip.destination,
          trip.startDate, trip.endDate, trip.baseCurrency, trip.budgetMinor,
          trip.status, trip.isDemo ? 1 : 0, trip.version, trip.createdAt, trip.updatedAt, trip.closedAt
        ]
      );

      for (const m of members) {
        await tx.query(
          `INSERT INTO members (id, trip_id, name, role, status, joined_at, left_at, token_hash, upi_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [m.id, trip.id, m.name, m.role, m.status, m.joinedAt, m.leftAt, m.tokenHash, m.upiId || '', m.createdAt]
        );
      }

      for (const s of stops) {
        await tx.query(
          `INSERT INTO stops (id, trip_id, position, name, arrival_at, departure_at, duration_hours, notes, travel_mode_to_next, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            s.id, trip.id, s.position, s.name, s.arrivalAt, s.departureAt,
            s.durationHours, s.notes, s.travelModeToNext, s.createdBy, s.createdAt, s.updatedAt
          ]
        );
      }

      for (const e of expenses) {
        await tx.query(
          `INSERT INTO expenses (id, trip_id, title, amount_minor, original_amount_minor, original_currency, exchange_rate, category, expense_date, paid_by, split_type, is_fixed_cost, admin_override, stop_id, notes, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
          [
            e.id, trip.id, e.title, e.amountMinor, e.originalAmountMinor, e.originalCurrency,
            e.exchangeRate, e.category, e.expenseDate, e.paidBy, e.splitType,
            e.isFixedCost ? 1 : 0, e.adminOverride ? 1 : 0, e.stopId, e.notes, e.createdBy, e.createdAt, e.updatedAt
          ]
        );
        for (const sp of e.splits) {
          await tx.query(
            `INSERT INTO expense_splits (expense_id, member_id, share_minor, is_override)
             VALUES ($1, $2, $3, $4)`,
            [e.id, sp.memberId, sp.shareMinor, sp.isOverride ? 1 : 0]
          );
        }
      }

      for (const item of plannerItems) {
        await tx.query(
          `INSERT INTO trip_items (id, trip_id, stop_id, kind, title, estimated_minor, status, notes, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            item.id, trip.id, item.stopId || null, item.kind, item.title,
            item.estimatedMinor || 0, item.status, item.notes || '', item.createdBy || null,
            item.createdAt, item.updatedAt
          ]
        );
      }

      for (const l of logs) {
        await tx.query(
          `INSERT INTO activity_logs (id, trip_id, actor_name, action, detail, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [l.id, trip.id, l.actorName, l.action, l.detail, l.createdAt]
        );
      }
    });
  }

  async createTrip({ tripInput, joinCode, adminTokenHash }) {
    const now = new Date().toISOString();
    const tripId = `trip_${randomUUID().slice(0, 12)}`;
    const adminId = `mem_${randomUUID().slice(0, 12)}`;
    const originId = `stop_${randomUUID().slice(0, 12)}`;
    const destId = `stop_${randomUUID().slice(0, 12)}`;

    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO trips (id, join_code, name, origin, destination, start_date, end_date, base_currency, budget_minor, status, is_demo, version, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, 1, $11, $11)`,
        [
          tripId, joinCode, tripInput.name, tripInput.origin, tripInput.destination,
          tripInput.startDate, tripInput.endDate, tripInput.baseCurrency, tripInput.budgetMinor,
          TRIP_STATUS.ACTIVE, now
        ]
      );

      await tx.query(
        `INSERT INTO members (id, trip_id, name, role, status, joined_at, token_hash, upi_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, '', $8)`,
        [adminId, tripId, tripInput.adminName, MEMBER_ROLES.ADMIN, MEMBER_STATUS.ACTIVE, `${tripInput.startDate}T00:00:00.000Z`, adminTokenHash, now]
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

  async _bumpVersionAndLog(tx, { tripId, expectedVersion, actorName, action, detail }) {
    const now = new Date().toISOString();
    const cur = await tx.query('SELECT version FROM trips WHERE id = $1', [tripId]);
    const currentVersion = Number(cur.rows[0]?.version || 1);
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== currentVersion) {
      throw new ConflictError('Another member updated this trip just now. Refreshing latest state.', currentVersion);
    }
    await tx.query('UPDATE trips SET version = version + 1, updated_at = $1 WHERE id = $2', [now, tripId]);
    await tx.query(
      `INSERT INTO activity_logs (id, trip_id, actor_name, action, detail, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [`log_${randomUUID().slice(0, 10)}`, tripId, actorName, action, detail, now]
    );
    return currentVersion + 1;
  }

  async addMember({ tripId, memberInput, tokenHash, actorName }) {
    const now = new Date().toISOString();
    const memberId = `mem_${randomUUID().slice(0, 12)}`;
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO members (id, trip_id, name, role, status, joined_at, left_at, token_hash, upi_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8, $9)`,
        [memberId, tripId, memberInput.name, memberInput.role, MEMBER_STATUS.ACTIVE, memberInput.joinedAt, tokenHash, memberInput.upiId || '', now]
      );
      await this._bumpVersionAndLog(tx, {
        tripId,
        actorName: actorName || memberInput.name,
        action: 'member.joined',
        detail: `${memberInput.name} joined (${memberInput.joinedAt.slice(0, 10)})`
      });
    });
    return memberId;
  }

  async updateMember({ tripId, memberId, patch, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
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
      params.push(memberId, tripId);
      await tx.query(`UPDATE members SET ${sets.join(', ')} WHERE id = $${idx++} AND trip_id = $${idx}`, params);
      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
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
      const { rows } = await tx.query(
        'SELECT id, position, travel_mode_to_next FROM stops WHERE trip_id = $1 ORDER BY position ASC',
        [tripId]
      );
      let insertPos = rows.length;
      if (stopInput.insertAt !== null && stopInput.insertAt >= 0 && stopInput.insertAt <= rows.length) {
        insertPos = stopInput.insertAt;
      }

      for (let i = rows.length - 1; i >= insertPos; i--) {
        await tx.query('UPDATE stops SET position = $1, updated_at = $2 WHERE id = $3', [i + 1, now, rows[i].id]);
      }

      let modeToNext = stopInput.travelModeToNext || '';
      if (insertPos === rows.length && rows.length > 0 && !rows[rows.length - 1].travel_mode_to_next) {
        await tx.query('UPDATE stops SET travel_mode_to_next = $1, updated_at = $2 WHERE id = $3', ['car', now, rows[rows.length - 1].id]);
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

      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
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

      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: 'stop.updated',
        detail: patch.detail || 'Updated route stop or travel mode'
      });
    });
  }

  async reorderStops({ tripId, orderedStopIds, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const { rows } = await tx.query('SELECT id FROM stops WHERE trip_id = $1', [tripId]);
      const existingSet = new Set(rows.map((r) => r.id));
      if (orderedStopIds.length !== existingSet.size || orderedStopIds.some((id) => !existingSet.has(id))) {
        throw new Error('Reorder list must contain every stop in the trip.');
      }
      for (let i = 0; i < orderedStopIds.length; i++) {
        const isLast = i === orderedStopIds.length - 1;
        await tx.query(
          `UPDATE stops SET position = $1, travel_mode_to_next = CASE WHEN $2 = 1 THEN '' WHEN travel_mode_to_next = '' THEN 'car' ELSE travel_mode_to_next END, updated_at = $3 WHERE id = $4 AND trip_id = $5`,
          [i, isLast ? 1 : 0, now, orderedStopIds[i], tripId]
        );
      }
      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: 'stop.reordered',
        detail: 'Reordered trip route stops'
      });
    });
  }

  async deleteStop({ tripId, stopId, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      await tx.query('DELETE FROM stops WHERE id = $1 AND trip_id = $2', [stopId, tripId]);
      const { rows } = await tx.query('SELECT id FROM stops WHERE trip_id = $1 ORDER BY position ASC', [tripId]);
      for (let i = 0; i < rows.length; i++) {
        const isLast = i === rows.length - 1;
        await tx.query(
          `UPDATE stops SET position = $1, travel_mode_to_next = CASE WHEN $2 = 1 THEN '' ELSE travel_mode_to_next END, updated_at = $3 WHERE id = $4`,
          [i, isLast ? 1 : 0, now, rows[i].id]
        );
      }
      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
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
      await tx.query(
        `INSERT INTO expenses (id, trip_id, title, amount_minor, original_amount_minor, original_currency, exchange_rate, category, expense_date, paid_by, split_type, is_fixed_cost, admin_override, stop_id, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)`,
        [
          expenseId, tripId, expenseInput.title, expenseInput.amountMinor,
          expenseInput.originalAmountMinor, expenseInput.originalCurrency, expenseInput.exchangeRate,
          expenseInput.category, expenseInput.expenseDate, expenseInput.paidBy, expenseInput.splitType,
          expenseInput.isFixedCost ? 1 : 0, expenseInput.adminOverride ? 1 : 0,
          expenseInput.stopId, expenseInput.notes, createdBy, now
        ]
      );

      for (const sp of splits) {
        await tx.query(
          `INSERT INTO expense_splits (expense_id, member_id, share_minor, is_override)
           VALUES ($1, $2, $3, $4)`,
          [expenseId, sp.memberId, sp.shareMinor, sp.isOverride ? 1 : 0]
        );
      }

      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: 'expense.added',
        detail: `Logged "${expenseInput.title}"`
      });
    });

    return expenseId;
  }

  async deleteExpense({ tripId, expenseId, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
      await tx.query('DELETE FROM expenses WHERE id = $1 AND trip_id = $2', [expenseId, tripId]);
      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: 'expense.deleted',
        detail: 'Removed an expense entry'
      });
    });
  }

  async addPlannerItem({ tripId, itemInput, createdBy, actorName, expectedVersion }) {
    const now = new Date().toISOString();
    const itemId = `item_${randomUUID().slice(0, 12)}`;
    await this.db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO trip_items (id, trip_id, stop_id, kind, title, estimated_minor, status, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [itemId, tripId, itemInput.stopId, itemInput.kind, itemInput.title, itemInput.estimatedMinor, itemInput.status, itemInput.notes, createdBy, now]
      );
      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: 'planner.added',
        detail: `Added ${itemInput.kind} item "${itemInput.title}"`
      });
    });
    return itemId;
  }

  async updatePlannerItem({ tripId, itemId, patch, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    await this.db.withTransaction(async (tx) => {
      const fields = [];
      const params = [];
      let idx = 1;
      for (const [k, col] of [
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

      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: 'planner.updated',
        detail: patch.detail || 'Updated planner item'
      });
    });
  }

  async deletePlannerItem({ tripId, itemId, expectedVersion, actorName }) {
    await this.db.withTransaction(async (tx) => {
      await tx.query('DELETE FROM trip_items WHERE id = $1 AND trip_id = $2', [itemId, tripId]);
      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: 'planner.deleted',
        detail: 'Removed planner item'
      });
    });
  }

  async setTripStatus({ tripId, status, expectedVersion, actorName }) {
    const now = new Date().toISOString();
    const closedAt = status === TRIP_STATUS.CLOSED ? now : null;
    await this.db.withTransaction(async (tx) => {
      await tx.query('UPDATE trips SET status = $1, closed_at = $2 WHERE id = $3', [status, closedAt, tripId]);
      await this._bumpVersionAndLog(tx, {
        tripId,
        expectedVersion,
        actorName,
        action: status === TRIP_STATUS.CLOSED ? 'trip.closed' : 'trip.reopened',
        detail: status === TRIP_STATUS.CLOSED ? 'Closed trip and finalized settlement plan' : 'Reopened trip for edits'
      });
    });
  }
}
