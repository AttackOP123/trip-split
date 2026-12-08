import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAppServer } from '../src/server/index.js';
import { checkPersistentRateLimit } from '../src/api/rate-limit.js';

async function startTestServer() {
  const { server, repo } = createAppServer({ sqlitePath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await repo.db.close();
    }
  };
}

test('Demo trip flow (Rajasthan), Left-Admin RBAC & Multi-payer fixed upfront cost', async () => {
  const srv = await startTestServer();
  try {
    const headersJson = { 'Content-Type': 'application/json' };

    // 1. Enter pre-filled Rajasthan demo trip while signed out
    const demoRes = await fetch(`${srv.baseUrl}/api/demo`, { method: 'POST', headers: headersJson, body: '{}' });
    assert.equal(demoRes.status, 201);
    const demo = await demoRes.json();
    assert.ok(demo.authToken);
    assert.equal(demo.snapshot.trip.name, 'Rajasthan Roadtrip (Demo)');
    assert.deepEqual(demo.snapshot.stops.map((s) => s.name), ['Jaipur', 'Ajmer', 'Pushkar', 'Udaipur']);
    assert.equal(demo.snapshot.analytics.totalMinor, 1260000);
    assert.equal(demo.snapshot.analytics.transfers.length, 3);

    // Non-member cannot access the demo trip (IDOR protected)
    const regOther = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST', headers: headersJson,
      body: JSON.stringify({ name: 'Other', email: 'other@example.com', password: 'StrongPassword123' })
    })).json();
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${demo.snapshot.trip.joinCode}`, {
      headers: { Authorization: `Bearer ${regOther.authToken}` }
    })).status, 403);

    // 2. Left-Admin RBAC check + Multi-payer fixed upfront cost
    const regA1 = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST', headers: headersJson,
      body: JSON.stringify({ name: 'AdminOne', email: 'la1@example.com', password: 'StrongPassword123' })
    })).json();
    const regA2 = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST', headers: headersJson,
      body: JSON.stringify({ name: 'AdminTwo', email: 'la2@example.com', password: 'StrongPassword123' })
    })).json();

    const t = await (await fetch(`${srv.baseUrl}/api/trips`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA1.authToken}` },
      body: JSON.stringify({ name: 'Two Admin Trip', origin: 'A', destination: 'B', startDate: '2026-12-01', endDate: '2026-12-05', baseCurrency: 'INR' })
    })).json();
    const tCode = t.trip.joinCode;
    const a1Id = t.memberId;

    const j2 = await (await fetch(`${srv.baseUrl}/api/trips/${tCode}/join`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA2.authToken}` },
      body: JSON.stringify({ joinedAt: '2026-12-01' })
    })).json();
    const a2Id = j2.memberId;

    const promoted = await (await fetch(`${srv.baseUrl}/api/trips/${tCode}/members/${a2Id}`, {
      method: 'PATCH',
      headers: { ...headersJson, Authorization: `Bearer ${regA1.authToken}` },
      body: JSON.stringify({ role: 'admin', expectedVersion: j2.trip.version })
    })).json();

    const a1Left = await (await fetch(`${srv.baseUrl}/api/trips/${tCode}/members/${a1Id}`, {
      method: 'PATCH',
      headers: { ...headersJson, Authorization: `Bearer ${regA1.authToken}` },
      body: JSON.stringify({ status: 'left', leftAt: '2026-12-03', expectedVersion: promoted.trip.version })
    })).json();

    // Left Admin must be rejected (403) when trying to close trip or reactivate self
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${tCode}/close`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA1.authToken}` },
      body: JSON.stringify({ expectedVersion: a1Left.trip.version })
    })).status, 403);

    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${tCode}/members/${a1Id}`, {
      method: 'PATCH',
      headers: { ...headersJson, Authorization: `Bearer ${regA1.authToken}` },
      body: JSON.stringify({ status: 'active', expectedVersion: a1Left.trip.version })
    })).status, 403);

    // 3. Multi-payer fixed upfront cost via HTTP API
    const multiRes = await fetch(`${srv.baseUrl}/api/trips/${tCode}/expenses`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA2.authToken}` },
      body: JSON.stringify({
        title: 'Advance Villa Booking',
        category: 'stay',
        expenseDate: '2026-12-01',
        amount: '9000',
        isFixedCost: true,
        payers: [
          { memberId: a1Id, amount: '6000' },
          { memberId: a2Id, amount: '3000' }
        ],
        participantIds: [a1Id, a2Id],
        expectedVersion: a1Left.trip.version
      })
    });
    assert.equal(multiRes.status, 201);
    const afterMulti = await multiRes.json();
    assert.equal(afterMulti.expenses.length, 2);
    assert.equal(afterMulti.analytics.totalMinor, 900000);
    assert.equal(afterMulti.analytics.memberBalances.find((m) => m.memberId === a1Id).netMinor, 150000);
    assert.equal(afterMulti.analytics.memberBalances.find((m) => m.memberId === a2Id).netMinor, -150000);
  } finally {
    await srv.close();
  }
});

test('Persistent rate limiter coordinates across separate DB connections / serverless instances', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tripsplit-rl-'));
  const dbPath = join(dir, 'rl.db');
  const { server: s1, repo: r1 } = createAppServer({ sqlitePath: dbPath });
  const { server: s2, repo: r2 } = createAppServer({ sqlitePath: dbPath });
  try {
    await r1.migrate();
    await r2.migrate();

    const rA = await checkPersistentRateLimit(r1.db, 'ip:1.2.3.4', { windowMs: 60_000, max: 2 });
    const rB = await checkPersistentRateLimit(r2.db, 'ip:1.2.3.4', { windowMs: 60_000, max: 2 });
    const rC = await checkPersistentRateLimit(r1.db, 'ip:1.2.3.4', { windowMs: 60_000, max: 2 });
    assert.equal(rA.allowed, true);
    assert.equal(rB.allowed, true);
    assert.equal(rC.allowed, false);
    assert.ok(rC.retryAfterSec >= 1);
  } finally {
    await new Promise((res) => s1.close(res));
    await new Promise((res) => s2.close(res));
    await r1.db.close();
    await r2.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
