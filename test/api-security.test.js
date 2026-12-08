import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server/index.js';
import { checkRateLimit, resetRateLimits } from '../src/api/rate-limit.js';

async function startTestServer() {
  const { server, repo } = createAppServer({ sqlitePath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await repo.db.close();
    }
  };
}

async function seedSecurityScenario(baseUrl) {
  const headersJson = { 'Content-Type': 'application/json' };
  const register = (name, email) => fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: headersJson, body: JSON.stringify({ name, email, password: 'StrongPassword123' })
  }).then((r) => r.json());

  const [regA, regB, regC] = await Promise.all([
    register('AdminOne', 'a1@example.com'),
    register('MemberTwo', 'm2@example.com'),
    register('MemberThree', 'm3@example.com')
  ]);

  const trip1 = await fetch(`${baseUrl}/api/trips`, {
    method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
    body: JSON.stringify({ name: 'Trip Alpha', origin: 'Delhi', destination: 'Jaipur', startDate: '2026-12-01', endDate: '2026-12-05', baseCurrency: 'INR' })
  }).then((r) => r.json());
  const trip2 = await fetch(`${baseUrl}/api/trips`, {
    method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
    body: JSON.stringify({ name: 'Trip Beta', origin: 'Mumbai', destination: 'Goa', startDate: '2026-12-10', endDate: '2026-12-14', baseCurrency: 'INR' })
  }).then((r) => r.json());

  const code1 = trip1.trip.joinCode;
  const joinB = await fetch(`${baseUrl}/api/trips/${code1}/join`, {
    method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` }, body: JSON.stringify({ joinedAt: '2026-12-01' })
  }).then((r) => r.json());
  const joinC = await fetch(`${baseUrl}/api/trips/${code1}/join`, {
    method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regC.authToken}` }, body: JSON.stringify({ joinedAt: '2026-12-01' })
  }).then((r) => r.json());

  const expRes = await fetch(`${baseUrl}/api/trips/${code1}/expenses`, {
    method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
    body: JSON.stringify({
      title: 'Cab Ride', amount: 1000, category: 'transport', expenseDate: '2026-12-01',
      paidBy: trip1.members[0].id, participantIds: [trip1.members[0].id, joinB.memberId], expectedVersion: joinC.trip.version
    })
  }).then((r) => r.json());

  return { headersJson, regA, regB, regC, code1, adminId: trip1.members[0].id, memberBId: joinB.memberId, foreignStopId: trip2.stops[0].id, expRes };
}

test('Security & Edge Cases: left member guard, foreign stopId rejection, settlement spoofing, 413 payload limit & rate limiter', async () => {
  const srv = await startTestServer();
  try {
    const ctx = await seedSecurityScenario(srv.baseUrl);
    const { headersJson, regA, regB, regC, code1, adminId, memberBId, foreignStopId, expRes } = ctx;

    const planAddRes = await fetch(`${srv.baseUrl}/api/trips/${code1}/planner`, {
      method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({ title: 'Amber Fort', kind: 'activity', expectedVersion: expRes.trip.version })
    });
    assert.equal(planAddRes.status, 201);
    const planAdd = await planAddRes.json();

    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}/planner/${planAdd.plannerItems[0].id}`, {
      method: 'PATCH', headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({ stopId: foreignStopId, expectedVersion: planAdd.trip.version })
    })).status, 400);

    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}/settlements`, {
      method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regC.authToken}` },
      body: JSON.stringify({ fromMemberId: memberBId, toMemberId: adminId, amount: 500, method: 'upi', expectedVersion: planAdd.trip.version })
    })).status, 403);

    const markLeft = await fetch(`${srv.baseUrl}/api/trips/${code1}/members/${memberBId}`, {
      method: 'PATCH', headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({ status: 'left', leftAt: '2026-12-03', expectedVersion: planAdd.trip.version })
    }).then((r) => r.json());

    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}`, { headers: { Authorization: `Bearer ${regB.authToken}` } })).status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}/stops`, {
      method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` },
      body: JSON.stringify({ name: 'Udaipur', insertAt: 1, expectedVersion: markLeft.trip.version })
    })).status, 403);
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}/expenses`, {
      method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` },
      body: JSON.stringify({ title: 'Chai', amount: 50, category: 'food', expenseDate: '2026-12-02', paidBy: memberBId, participantIds: [memberBId], expectedVersion: markLeft.trip.version })
    })).status, 403);
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}/settlements`, {
      method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` },
      body: JSON.stringify({ fromMemberId: memberBId, toMemberId: adminId, amount: 500, method: 'upi', expectedVersion: markLeft.trip.version })
    })).status, 201);

    assert.equal((await fetch(`${srv.baseUrl}/api/trips`, {
      method: 'POST', headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({ name: 'X'.repeat(140_000) })
    })).status, 413);

    resetRateLimits();
    for (let i = 0; i < 3; i++) assert.equal(checkRateLimit('test-ip', { windowMs: 60_000, max: 3 }).allowed, true);
    const blocked = checkRateLimit('test-ip', { windowMs: 60_000, max: 3 });
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);
    resetRateLimits();
  } finally {
    await srv.close();
  }
});
