/**
 * Thin repository facade delegating persistence operations to domain query modules.
 */

import { ConflictError, createDatabaseAdapter } from './adapter.js';
import { runMigrations } from './migration-runner.js';
import {
  createAuthSessionRecord,
  createUserRecord,
  deleteAuthSessionRecord,
  findUserBySessionHash,
  findUserRecordByEmail,
  findUserRecordById,
  updateUserProfileRecord
} from './user-queries.js';
import {
  findTripIdByCode,
  getTripHeaderAndMembers,
  getTripSnapshotByCode,
  listTripsForUser
} from './snapshot-queries.js';
import {
  createTripRecord,
  regenerateJoinCodeRecord,
  setInviteEnabledRecord,
  setTripStatusRecord,
  updateTripRecord
} from './trip-queries.js';
import { addMemberRecord, updateMemberRecord } from './member-queries.js';
import {
  deleteStopRecord,
  insertStopRecord,
  reorderStopsRecord,
  updateStopRecord
} from './stop-queries.js';
import {
  addExpensesBatchRecord,
  deleteExpenseRecord,
  updateExpenseRecord
} from './expense-queries.js';
import {
  addPlannerItemRecord,
  deletePlannerItemRecord,
  updatePlannerItemRecord
} from './planner-queries.js';
import {
  addSettlementPaymentRecord,
  deleteSettlementPaymentRecord
} from './settlement-queries.js';

export { ConflictError, createDatabaseAdapter };

/**
 * Unified relational repository supporting PostgreSQL and SQLite through domain query modules.
 */
export class TripRepository {
  /**
   * @param {object} adapter
   */
  constructor(adapter) {
    this.db = adapter;
    this.migrated = false;
  }

  /** Applies all idempotent SQL migrations once per repository instance. */
  async migrate() {
    if (this.migrated) return;
    await runMigrations(this.db);
    this.migrated = true;
  }

  // Users & Auth Sessions
  createUser(input) { return createUserRecord(this.db, input); }
  findUserByEmail(email) { return findUserRecordByEmail(this.db, email); }
  findUserById(userId) { return findUserRecordById(this.db, userId); }
  updateUserProfile(userId, patch) { return updateUserProfileRecord(this.db, userId, patch); }
  createAuthSession(input) { return createAuthSessionRecord(this.db, input); }
  findUserBySessionTokenHash(tokenHash) { return findUserBySessionHash(this.db, tokenHash); }
  deleteAuthSession(tokenHash) { return deleteAuthSessionRecord(this.db, tokenHash); }

  // Read Models & Snapshots
  findTripIdByCode(joinCode) { return findTripIdByCode(this.db, joinCode); }
  getTripHeaderAndMembers(joinCode) { return getTripHeaderAndMembers(this.db, joinCode); }
  listTripsForUser(userId) { return listTripsForUser(this.db, userId); }
  getTripSnapshotByCode(joinCode) { return getTripSnapshotByCode(this.db, joinCode); }

  // Trips
  createTrip(input) { return createTripRecord(this.db, input); }
  setInviteEnabled(input) { return setInviteEnabledRecord(this.db, input); }
  regenerateJoinCode(input) { return regenerateJoinCodeRecord(this.db, input); }
  updateTrip(input) { return updateTripRecord(this.db, input); }
  setTripStatus(input) { return setTripStatusRecord(this.db, input); }

  // Members
  addMember(input) { return addMemberRecord(this.db, input); }
  updateMember(input) { return updateMemberRecord(this.db, input); }

  // Route Stops
  insertStop(input) { return insertStopRecord(this.db, input); }
  updateStop(input) { return updateStopRecord(this.db, input); }
  reorderStops(input) { return reorderStopsRecord(this.db, input); }
  deleteStop(input) { return deleteStopRecord(this.db, input); }

  // Expenses
  async addExpense({ tripId, expenseInput, splits, createdBy, actorName, expectedVersion }) {
    const [id] = await addExpensesBatchRecord(this.db, {
      tripId,
      entries: [{ expenseInput, splits }],
      createdBy,
      actorName,
      expectedVersion
    });
    return id;
  }
  addExpensesBatch(input) { return addExpensesBatchRecord(this.db, input); }
  updateExpense(input) { return updateExpenseRecord(this.db, input); }
  deleteExpense(input) { return deleteExpenseRecord(this.db, input); }

  // Planner Items
  addPlannerItem(input) { return addPlannerItemRecord(this.db, input); }
  updatePlannerItem(input) { return updatePlannerItemRecord(this.db, input); }
  deletePlannerItem(input) { return deletePlannerItemRecord(this.db, input); }

  // Settlement Payments
  addSettlementPayment(input) { return addSettlementPaymentRecord(this.db, input); }
  deleteSettlementPayment(input) { return deleteSettlementPaymentRecord(this.db, input); }
}
