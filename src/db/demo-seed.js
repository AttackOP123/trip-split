/**
 * Seeds a pre-filled interactive Rajasthan Roadtrip demo workspace matching the TripSplit
 * late-joiner, mid-route stop insertion, fixed cost, and minimized settlement scenario.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { MEMBER_ROLES, MEMBER_STATUS, PLANNER_STATUSES, SPLIT_TYPES, TRIP_STATUS } from '../shared/constants.js';
import { computeEqualSplits } from '../shared/settlement.js';
import { generateJoinCode, generateMemberToken, hashPassword, stableTokenDigest } from '../api/auth.js';

/**
 * Creates a fresh isolated Rajasthan Roadtrip demo trip for an existing or newly created demo user.
 * @param {import('./repository.js').TripRepository} repo
 * @param {object|null} [existingUser=null]
 * @returns {Promise<{ user: object, authToken: string|null, joinCode: string, adminId: string }>}
 */
export async function seedRajasthanDemoWorkspace(repo, existingUser = null) {
  let user = existingUser;
  let authToken = null;

  if (!user) {
    const suffix = randomUUID().slice(0, 8);
    const randomPass = randomBytes(18).toString('base64url');
    user = await repo.createUser({
      name: 'Aman (Demo)',
      email: `demo-${suffix}@tripsplit.local`,
      passwordHash: hashPassword(randomPass),
      upiId: 'aman@okaxis'
    });
    authToken = generateMemberToken();
    await repo.createAuthSession({ tokenHash: stableTokenDigest(authToken), userId: user.id, ttlDays: 2 });
  }

  let joinCode = generateJoinCode();
  while (await repo.findTripIdByCode(joinCode)) {
    joinCode = generateJoinCode();
  }

  const now = new Date().toISOString();
  const tripId = `trip_${randomUUID().slice(0, 12)}`;
  const amanId = `mem_${randomUUID().slice(0, 12)}`;
  const riyaId = `mem_${randomUUID().slice(0, 12)}`;
  const karanId = `mem_${randomUUID().slice(0, 12)}`;
  const nehaId = `mem_${randomUUID().slice(0, 12)}`;

  const jaipurId = `stop_${randomUUID().slice(0, 12)}`;
  const ajmerId = `stop_${randomUUID().slice(0, 12)}`;
  const pushkarId = `stop_${randomUUID().slice(0, 12)}`;
  const udaipurId = `stop_${randomUUID().slice(0, 12)}`;

  await repo.db.withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO trips (id, join_code, invite_enabled, name, origin, destination, start_date, end_date, base_currency, budget_minor, status, version, created_at, updated_at)
       VALUES ($1, $2, 1, $3, $4, $5, $6, $7, 'INR', $8, $9, 1, $10, $10)`,
      [tripId, joinCode, 'Rajasthan Roadtrip (Demo)', 'Jaipur', 'Udaipur', '2026-12-01', '2026-12-06', 2500000, TRIP_STATUS.ACTIVE, now]
    );

    const memberRows = [
      [amanId, tripId, user.id, 'Aman', MEMBER_ROLES.ADMIN, MEMBER_STATUS.ACTIVE, '2026-12-01T00:00:00.000Z', stableTokenDigest(generateMemberToken()), user.upiId || 'aman@okaxis'],
      [riyaId, tripId, null, 'Riya', MEMBER_ROLES.MEMBER, MEMBER_STATUS.ACTIVE, '2026-12-01T08:00:00.000Z', stableTokenDigest(generateMemberToken()), 'riya@okicici'],
      [karanId, tripId, null, 'Karan', MEMBER_ROLES.MEMBER, MEMBER_STATUS.ACTIVE, '2026-12-01T08:00:00.000Z', stableTokenDigest(generateMemberToken()), 'karan@okhdfc'],
      [nehaId, tripId, null, 'Neha', MEMBER_ROLES.MEMBER, MEMBER_STATUS.ACTIVE, '2026-12-04T09:00:00.000Z', stableTokenDigest(generateMemberToken()), 'neha@oksbi']
    ];
    for (const row of memberRows) {
      await tx.query(
        `INSERT INTO members (id, trip_id, user_id, name, role, status, joined_at, left_at, token_hash, upi_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10)`,
        [...row, now]
      );
    }

    const stops = [
      [jaipurId, 0, 'Jaipur', '2026-12-01T08:00', '2026-12-02T09:00', 25, 'Amber Fort, Hawa Mahal & group check-in', 'car'],
      [ajmerId, 1, 'Ajmer', '2026-12-02T11:30', '2026-12-02T16:00', 4.5, 'Midpoint transit stop & Dargah visit', 'bike'],
      [pushkarId, 2, 'Pushkar', '2026-12-02T17:00', '2026-12-04T09:00', 40, 'Pushkar Lake ghats & Savitri sunset trek', 'bus'],
      [udaipurId, 3, 'Udaipur', '2026-12-04T15:00', '2026-12-06T18:00', 51, 'City Palace & Lake Pichola farewell dinner', '']
    ];
    for (const [id, pos, name, arr, dep, dur, notes, mode] of stops) {
      await tx.query(
        `INSERT INTO stops (id, trip_id, position, name, arrival_at, departure_at, duration_hours, notes, travel_mode_to_next, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
        [id, tripId, pos, name, arr, dep, dur, notes, mode, amanId, now]
      );
    }

    const demoExpenses = [
      {
        title: 'Heritage Haveli Stay (Fixed Advance)',
        amountMinor: 900000,
        category: 'stay',
        date: '2026-12-01',
        paidBy: amanId,
        isFixed: 1,
        stopId: jaipurId,
        venue: 'Zostel Jaipur',
        notes: 'Neha excluded automatically (joined Day 4)',
        participants: [amanId, riyaId, karanId]
      },
      {
        title: 'Dal Baati Group Dinner',
        amountMinor: 240000,
        category: 'food',
        date: '2026-12-02',
        paidBy: riyaId,
        isFixed: 0,
        stopId: jaipurId,
        venue: 'LMB Jaipur',
        notes: 'Split among Day 2 members',
        participants: [amanId, riyaId, karanId]
      },
      {
        title: 'Pushkar Scooter Rentals',
        amountMinor: 120000,
        category: 'transport',
        date: '2026-12-04',
        paidBy: karanId,
        isFixed: 0,
        stopId: pushkarId,
        venue: 'Pushkar Rentals',
        notes: 'Neha joined Day 4 and shares equally',
        participants: [amanId, riyaId, karanId, nehaId]
      }
    ];

    for (const item of demoExpenses) {
      const expId = `exp_${randomUUID().slice(0, 12)}`;
      await tx.query(
        `INSERT INTO expenses (id, trip_id, title, amount_minor, original_amount_minor, original_currency, exchange_rate, category, expense_date, paid_by, split_type, is_fixed_cost, admin_override, stop_id, venue_name, sections_json, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $4, 'INR', 1, $5, $6, $7, $8, $9, 0, $10, $11, '[]', $12, $7, $13, $13)`,
        [expId, tripId, item.title, item.amountMinor, item.category, item.date, item.paidBy, SPLIT_TYPES.EQUAL, item.isFixed, item.stopId, item.venue, item.notes, now]
      );
      const splits = computeEqualSplits(item.amountMinor, item.participants);
      await repo._insertSplitsBatch(tx, expId, splits);
    }

    const plannerRows = [
      [`item_${randomUUID().slice(0, 12)}`, tripId, pushkarId, 'activity', 'Savitri Mata Ropeway', 60000, PLANNER_STATUSES.BOOKED, 'Sunset viewpoint'],
      [`item_${randomUUID().slice(0, 12)}`, tripId, udaipurId, 'activity', 'Lake Pichola Sunset Boat', 120000, PLANNER_STATUSES.PLANNED, 'Book 4 PM slot']
    ];
    for (const p of plannerRows) {
      await tx.query(
        `INSERT INTO trip_items (id, trip_id, stop_id, kind, title, estimated_minor, status, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [...p, amanId, now]
      );
    }

    await tx.query(
      `INSERT INTO activity_logs (id, trip_id, actor_name, action, detail, created_at)
       VALUES ($1, $2, 'Aman', 'trip.demo_seeded', 'Loaded pre-filled Rajasthan Roadtrip demo workspace', $3)`,
      [`log_${randomUUID().slice(0, 10)}`, tripId, now]
    );
  });

  return { user, authToken, joinCode, adminId: amanId };
}
