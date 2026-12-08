/**
 * Seeds a pre-filled interactive Rajasthan Roadtrip demo workspace matching the TripSplit
 * late-joiner, mid-route stop insertion, fixed cost, and minimized settlement scenario.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import {
  API_LIMITS,
  AUDIT_ACTIONS,
  DEFAULT_TRAVEL_MODE,
  MEMBER_ROLES,
  MEMBER_STATUS,
  PLANNER_STATUSES,
  SPLIT_TYPES,
  TRIP_STATUS
} from '../shared/constants.js';
import { computeEqualSplits } from '../shared/settlement.js';
import { generateJoinCode, generateMemberToken, hashPassword, stableTokenDigest } from '../api/auth.js';
import { newId, nowIso } from './helpers.js';
import { insertExpenseRow } from './expense-queries.js';
import { findTripIdByCode } from './snapshot-queries.js';
import { createAuthSessionRecord, createUserRecord } from './user-queries.js';

function buildDemoExpenses(ids) {
  return [
    {
      title: 'Heritage Haveli Stay (Fixed Advance)', amountMinor: 900000, category: 'stay', expenseDate: '2026-12-01',
      paidBy: ids.amanId, isFixedCost: true, stopId: ids.jaipurId, venueName: 'Zostel Jaipur',
      notes: 'Neha excluded automatically (joined Day 4)', participants: [ids.amanId, ids.riyaId, ids.karanId]
    },
    {
      title: 'Dal Baati Group Dinner', amountMinor: 240000, category: 'food', expenseDate: '2026-12-02',
      paidBy: ids.riyaId, isFixedCost: false, stopId: ids.jaipurId, venueName: 'LMB Jaipur',
      notes: 'Split among Day 2 members', participants: [ids.amanId, ids.riyaId, ids.karanId]
    },
    {
      title: 'Pushkar Scooter Rentals', amountMinor: 120000, category: 'transport', expenseDate: '2026-12-04',
      paidBy: ids.karanId, isFixedCost: false, stopId: ids.pushkarId, venueName: 'Pushkar Rentals',
      notes: 'Neha joined Day 4 and shares equally', participants: [ids.amanId, ids.riyaId, ids.karanId, ids.nehaId]
    }
  ];
}

function buildDemoEntities(user) {
  const ids = {
    tripId: newId('trip'), amanId: newId('mem'), riyaId: newId('mem'), karanId: newId('mem'), nehaId: newId('mem'),
    jaipurId: newId('stop'), ajmerId: newId('stop'), pushkarId: newId('stop'), udaipurId: newId('stop')
  };
  const memberRows = [
    [ids.amanId, ids.tripId, user.id, 'Aman', MEMBER_ROLES.ADMIN, MEMBER_STATUS.ACTIVE, '2026-12-01T00:00:00.000Z', stableTokenDigest(generateMemberToken()), user.upiId || 'aman@okaxis'],
    [ids.riyaId, ids.tripId, null, 'Riya', MEMBER_ROLES.MEMBER, MEMBER_STATUS.ACTIVE, '2026-12-01T08:00:00.000Z', stableTokenDigest(generateMemberToken()), 'riya@okicici'],
    [ids.karanId, ids.tripId, null, 'Karan', MEMBER_ROLES.MEMBER, MEMBER_STATUS.ACTIVE, '2026-12-01T08:00:00.000Z', stableTokenDigest(generateMemberToken()), 'karan@okhdfc'],
    [ids.nehaId, ids.tripId, null, 'Neha', MEMBER_ROLES.MEMBER, MEMBER_STATUS.ACTIVE, '2026-12-04T09:00:00.000Z', stableTokenDigest(generateMemberToken()), 'neha@oksbi']
  ];
  const stops = [
    [ids.jaipurId, 0, 'Jaipur', '2026-12-01T08:00', '2026-12-02T09:00', 25, 'Amber Fort, Hawa Mahal & group check-in', DEFAULT_TRAVEL_MODE],
    [ids.ajmerId, 1, 'Ajmer', '2026-12-02T11:30', '2026-12-02T16:00', 4.5, 'Midpoint transit stop & Dargah visit', 'bike'],
    [ids.pushkarId, 2, 'Pushkar', '2026-12-02T17:00', '2026-12-04T09:00', 40, 'Pushkar Lake ghats & Savitri sunset trek', 'bus'],
    [ids.udaipurId, 3, 'Udaipur', '2026-12-04T15:00', '2026-12-06T18:00', 51, 'City Palace & Lake Pichola farewell dinner', '']
  ];
  const plannerRows = [
    [newId('item'), ids.tripId, ids.pushkarId, 'activity', 'Savitri Mata Ropeway', 60000, PLANNER_STATUSES.BOOKED, 'Sunset viewpoint'],
    [newId('item'), ids.tripId, ids.udaipurId, 'activity', 'Lake Pichola Sunset Boat', 120000, PLANNER_STATUSES.PLANNED, 'Book 4 PM slot']
  ];
  return { ids, memberRows, stops, expenses: buildDemoExpenses(ids), plannerRows };
}

async function resolveDemoUser(db, existingUser) {
  if (existingUser) return { user: existingUser, authToken: null };
  const suffix = randomUUID().slice(0, 8);
  const randomPass = randomBytes(18).toString('base64url');
  const user = await createUserRecord(db, {
    name: 'Aman (Demo)',
    email: `demo-${suffix}@tripsplit.local`,
    passwordHash: hashPassword(randomPass),
    upiId: 'aman@okaxis'
  });
  const authToken = generateMemberToken();
  await createAuthSessionRecord(db, {
    tokenHash: stableTokenDigest(authToken),
    userId: user.id,
    ttlDays: API_LIMITS.DEMO_SESSION_TTL_DAYS
  });
  return { user, authToken };
}

async function insertDemoTripBase(tx, { tripId, joinCode, memberRows, stops, amanId, now }) {
  await tx.query(
    `INSERT INTO trips (id, join_code, invite_enabled, name, origin, destination, start_date, end_date, base_currency, budget_minor, status, version, created_at, updated_at)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $7, 'INR', $8, $9, 1, $10, $10)`,
    [tripId, joinCode, 'Rajasthan Roadtrip (Demo)', 'Jaipur', 'Udaipur', '2026-12-01', '2026-12-06', 2500000, TRIP_STATUS.ACTIVE, now]
  );

  for (const row of memberRows) {
    await tx.query(
      `INSERT INTO members (id, trip_id, user_id, name, role, status, joined_at, left_at, token_hash, upi_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10)`,
      [...row, now]
    );
  }

  for (const [id, pos, name, arr, dep, dur, notes, mode] of stops) {
    await tx.query(
      `INSERT INTO stops (id, trip_id, position, name, arrival_at, departure_at, duration_hours, notes, travel_mode_to_next, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [id, tripId, pos, name, arr, dep, dur, notes, mode, amanId, now]
    );
  }
}

async function insertDemoExpensesAndPlans(tx, { tripId, expenses, plannerRows, amanId, now }) {
  for (const item of expenses) {
    const expenseInput = {
      ...item,
      originalAmountMinor: item.amountMinor,
      originalCurrency: 'INR',
      exchangeRate: 1,
      splitType: SPLIT_TYPES.EQUAL,
      adminOverride: false,
      sections: []
    };
    await insertExpenseRow(tx, {
      tripId,
      expenseInput,
      splits: computeEqualSplits(item.amountMinor, item.participants),
      createdBy: item.paidBy,
      now
    });
  }

  for (const p of plannerRows) {
    await tx.query(
      `INSERT INTO trip_items (id, trip_id, stop_id, kind, title, estimated_minor, status, notes, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [...p, amanId, now]
    );
  }

  await tx.query(
    `INSERT INTO activity_logs (id, trip_id, actor_name, action, detail, created_at)
     VALUES ($1, $2, 'Aman', $3, 'Loaded pre-filled Rajasthan Roadtrip demo workspace', $4)`,
    [newId('log', 10), tripId, AUDIT_ACTIONS.TRIP_DEMO_SEEDED, now]
  );
}

/**
 * Creates a fresh isolated Rajasthan Roadtrip demo trip for an existing or newly created demo user.
 * @param {object} repoOrDb
 * @param {object|null} [existingUser=null]
 * @returns {Promise<{ user: object, authToken: string|null, joinCode: string, adminId: string }>}
 */
export async function seedRajasthanDemoWorkspace(repoOrDb, existingUser = null) {
  const db = repoOrDb?.db || repoOrDb;
  const { user, authToken } = await resolveDemoUser(db, existingUser);

  let joinCode = generateJoinCode();
  while (await findTripIdByCode(db, joinCode)) {
    joinCode = generateJoinCode();
  }

  const now = nowIso();
  const { ids, memberRows, stops, expenses, plannerRows } = buildDemoEntities(user);

  await db.withTransaction(async (tx) => {
    await insertDemoTripBase(tx, { tripId: ids.tripId, joinCode, memberRows, stops, amanId: ids.amanId, now });
    await insertDemoExpensesAndPlans(tx, { tripId: ids.tripId, expenses, plannerRows, amanId: ids.amanId, now });
  });

  return { user, authToken, joinCode, adminId: ids.amanId };
}
