import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConflictError, createDatabaseAdapter, TripRepository } from '../src/db/repository.js';
import { stableTokenDigest } from '../src/api/auth.js';

test('Repository persists data across DB reopen, inserts stops mid-route, and enforces optimistic concurrency', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tripsplit-db-'));
  const dbPath = join(dir, 'test.db');

  try {
    const adapter1 = createDatabaseAdapter({ sqlitePath: dbPath });
    const repo1 = new TripRepository(adapter1);
    await repo1.migrate();

    const created = await repo1.createTrip({
      tripInput: {
        name: 'Konkan Trail',
        origin: 'Pune',
        destination: 'Goa',
        adminName: 'Aarav',
        startDate: '2026-12-10',
        endDate: '2026-12-14',
        baseCurrency: 'INR',
        budgetMinor: 2000000,
        initialMode: 'car'
      },
      joinCode: 'KONKAN1',
      adminTokenHash: stableTokenDigest('tok-aarav')
    });

    // Insert Kolhapur between Pune (0) and Goa (1)
    await repo1.insertStop({
      tripId: created.tripId,
      stopInput: {
        name: 'Kolhapur',
        arrivalAt: '2026-12-11T12:00',
        departureAt: '2026-12-12T08:00',
        durationHours: 20,
        notes: 'Mahalaxmi temple & Tambada Pandhara',
        travelModeToNext: 'bus',
        insertAt: 1
      },
      createdBy: created.adminId,
      actorName: 'Aarav',
      expectedVersion: 1
    });

    // Stale expectedVersion=1 must throw ConflictError (current version is 2)
    await assert.rejects(
      () =>
        repo1.insertStop({
          tripId: created.tripId,
          stopInput: {
            name: 'Satara',
            arrivalAt: '',
            departureAt: '',
            durationHours: 0,
            notes: '',
            travelModeToNext: 'car',
            insertAt: 1
          },
          createdBy: created.adminId,
          actorName: 'Aarav',
          expectedVersion: 1
        }),
      (err) => err instanceof ConflictError && err.status === 409 && err.latestVersion === 2
    );

    await adapter1.close();

    // Reopen database from disk to verify persistence
    const adapter2 = createDatabaseAdapter({ sqlitePath: dbPath });
    const repo2 = new TripRepository(adapter2);
    await repo2.migrate();
    const snap = await repo2.getTripSnapshotByCode('KONKAN1');
    assert.equal(snap.trip.name, 'Konkan Trail');
    assert.deepEqual(
      snap.stops.map((s) => s.name),
      ['Pune', 'Kolhapur', 'Goa']
    );
    assert.equal(snap.stops[1].travelModeToNext, 'bus');
    await adapter2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Repository migrate() upgrades legacy SQLite schemas missing invite_enabled and user_id columns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tripsplit-legacy-'));
  const dbPath = join(dir, 'legacy.db');

  try {
    const adapter1 = createDatabaseAdapter({ sqlitePath: dbPath });
    await adapter1.query(`CREATE TABLE trips (id TEXT PRIMARY KEY, join_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, origin TEXT NOT NULL, destination TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, base_currency TEXT NOT NULL DEFAULT 'INR', budget_minor INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', is_demo INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT)`);
    await adapter1.query(`CREATE TABLE members (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', status TEXT NOT NULL DEFAULT 'active', joined_at TEXT NOT NULL, left_at TEXT, upi_id TEXT DEFAULT '', created_at TEXT NOT NULL)`);

    const repo = new TripRepository(adapter1);
    await repo.migrate();
    const created = await repo.createTrip({
      tripInput: { name: 'Upgraded Trip', origin: 'A', destination: 'B', adminName: 'Host', startDate: '2026-12-10', endDate: '2026-12-12', baseCurrency: 'INR', budgetMinor: 0, initialMode: 'car' },
      joinCode: 'UPGR1234',
      adminTokenHash: stableTokenDigest('tok-host')
    });
    assert.ok(created.tripId);
    const snap = await repo.getTripSnapshotByCode('UPGR1234');
    assert.equal(snap.trip.inviteEnabled, true);
    await adapter1.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createDatabaseAdapter respects explicit sqlitePath even when DATABASE_URL is set', async () => {
  const prev = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/ignored_during_sqlite_override';
  try {
    const adapter = createDatabaseAdapter({ sqlitePath: ':memory:' });
    assert.equal(adapter.kind, 'sqlite');
    await adapter.close();
  } finally {
    if (prev === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prev;
  }
});

test('Repository reorderStops rejects duplicate stop IDs and updates order cleanly when valid', async () => {
  const adapter = createDatabaseAdapter({ sqlitePath: ':memory:' });
  const repo = new TripRepository(adapter);
  await repo.migrate();

  try {
    const created = await repo.createTrip({
      tripInput: {
        name: 'Rajasthan Trip',
        origin: 'Jaipur',
        destination: 'Udaipur',
        adminName: 'Aman',
        startDate: '2026-12-01',
        endDate: '2026-12-06',
        baseCurrency: 'INR',
        budgetMinor: 0,
        initialMode: 'car'
      },
      joinCode: 'RAJASTH1',
      adminTokenHash: stableTokenDigest('tok-aman')
    });

    await repo.insertStop({
      tripId: created.tripId,
      stopInput: { name: 'Pushkar', arrivalAt: '', departureAt: '', durationHours: 0, notes: '', travelModeToNext: 'bus', insertAt: 1 },
      createdBy: created.adminId,
      actorName: 'Aman',
      expectedVersion: 1
    });

    await repo.insertStop({
      tripId: created.tripId,
      stopInput: { name: 'Ajmer', arrivalAt: '', departureAt: '', durationHours: 0, notes: '', travelModeToNext: 'bike', insertAt: 1 },
      createdBy: created.adminId,
      actorName: 'Aman',
      expectedVersion: 2
    });

    const snap = await repo.getTripSnapshotByCode('RAJASTH1');
    assert.deepEqual(snap.stops.map((s) => s.name), ['Jaipur', 'Ajmer', 'Pushkar', 'Udaipur']);

    const ids = snap.stops.map((s) => s.id);
    await assert.rejects(
      () => repo.reorderStops({ tripId: created.tripId, orderedStopIds: [ids[0], ids[0], ids[1], ids[2]], expectedVersion: 3, actorName: 'Aman' }),
      /without duplicates/
    );

    await repo.reorderStops({ tripId: created.tripId, orderedStopIds: [ids[0], ids[2], ids[1], ids[3]], expectedVersion: 3, actorName: 'Aman' });
    const reordered = await repo.getTripSnapshotByCode('RAJASTH1');
    assert.deepEqual(reordered.stops.map((s) => s.name), ['Jaipur', 'Pushkar', 'Ajmer', 'Udaipur']);
  } finally {
    await adapter.close();
  }
});
