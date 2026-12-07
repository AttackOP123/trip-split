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
