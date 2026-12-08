import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server/index.js';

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

async function setupAuthAndTrip(baseUrl) {
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
  const staticEtag = htmlRes.headers.get('etag');
  assert.ok(staticEtag);
  assert.equal((await fetch(`${baseUrl}/`, { headers: { 'If-None-Match': staticEtag } })).status, 304);
  assert.equal((await fetch(`${baseUrl}/api/trips`)).status, 401);

  const regAaravRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Aarav Sharma', email: 'aarav@example.com', password: 'StrongPassword123', upiId: 'aarav@okaxis' })
  });
  assert.equal(regAaravRes.status, 201);
  const aaravAuth = await regAaravRes.json();
  assert.ok(aaravAuth.authToken);
  assert.equal(aaravAuth.user.email, 'aarav@example.com');

  assert.equal((await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Aarav 2', email: 'AARAV@example.com', password: 'StrongPassword123' })
  })).status, 409);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'aarav@example.com', password: 'StrongPassword123' })
  });
  assert.equal(loginRes.status, 200);
  const aaravToken = (await loginRes.json()).authToken;

  const createRes = await fetch(`${baseUrl}/api/trips`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ name: 'Sahyadri Trek', origin: 'Pune', destination: 'Mahabaleshwar', startDate: '2026-12-01', endDate: '2026-12-05', baseCurrency: 'INR', initialMode: 'car' })
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  const initialCode = created.trip.joinCode;
  assert.match(initialCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);

  const tripGetRes = await fetch(`${baseUrl}/api/trips/${initialCode.slice(0, 4)}-${initialCode.slice(4)}`, { headers: { Authorization: `Bearer ${aaravToken}` } });
  assert.equal(tripGetRes.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/trips/${initialCode}`, { headers: { Authorization: `Bearer ${aaravToken}`, 'If-None-Match': tripGetRes.headers.get('etag') } })).status, 304);
  const myTrips = await (await fetch(`${baseUrl}/api/trips`, { headers: { Authorization: `Bearer ${aaravToken}` } })).json();
  assert.equal(myTrips.trips.length, 1);
  assert.equal(myTrips.trips[0].joinCode, initialCode);
  return { aaravToken, created, initialCode, adminMemberId: created.memberId };
}

async function verifyIdorAndInvites(baseUrl, { aaravToken, created, initialCode }) {
  const outsiderToken = (await (await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Outsider', email: 'outsider@example.com', password: 'StrongPassword123' })
  })).json()).authToken;

  assert.equal((await fetch(`${baseUrl}/api/trips/${initialCode}`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/trips/${initialCode}/export?format=csv`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/trips/${initialCode}`, { headers: { Authorization: `Bearer ${outsiderToken}` } })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/trips/${initialCode}/export?format=csv`, { headers: { Authorization: `Bearer ${outsiderToken}` } })).status, 403);

  const pauseRes = await fetch(`${baseUrl}/api/trips/${initialCode}/invite-toggle`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ inviteEnabled: false, expectedVersion: created.trip.version })
  });
  assert.equal(pauseRes.status, 200);
  const pausedSnap = await pauseRes.json();
  assert.equal(pausedSnap.trip.inviteEnabled, false);

  assert.equal((await fetch(`${baseUrl}/api/trips/${initialCode}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${outsiderToken}` },
    body: JSON.stringify({ name: 'Priya', joinedAt: '2026-12-03T10:00:00Z' })
  })).status, 403);

  const resumedSnap = await (await fetch(`${baseUrl}/api/trips/${initialCode}/invite-toggle`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ inviteEnabled: true, expectedVersion: pausedSnap.trip.version })
  })).json();

  const rotateRes = await fetch(`${baseUrl}/api/trips/${initialCode}/regenerate-code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ expectedVersion: resumedSnap.trip.version })
  });
  assert.equal(rotateRes.status, 200);
  const code = (await rotateRes.json()).trip.joinCode;
  assert.notEqual(code, initialCode);
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
  assert.equal((await fetch(`${baseUrl}/api/trips/${initialCode}`, { headers: { Authorization: `Bearer ${aaravToken}` } })).status, 404);
  return code;
}

async function verifyJoinStopAndConflict(baseUrl, { aaravToken, code }) {
  const priyaToken = (await (await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Priya', email: 'priya@example.com', password: 'StrongPassword123' })
  })).json()).authToken;
  const joinRes = await fetch(`${baseUrl}/api/trips/${code}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
    body: JSON.stringify({ joinedAt: '2026-12-03T10:00:00Z' })
  });
  assert.equal(joinRes.status, 201);
  const joined = await joinRes.json();
  const priyaId = joined.memberId;

  const priya2Token = (await (await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Priya', email: 'priya2@example.com', password: 'StrongPassword123' })
  })).json()).authToken;
  const joinPriya2Res = await fetch(`${baseUrl}/api/trips/${code}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priya2Token}` },
    body: JSON.stringify({ joinedAt: '2026-12-03T11:00:00Z' })
  });
  assert.equal(joinPriya2Res.status, 201);
  const joined2 = await joinPriya2Res.json();
  assert.equal(joined2.members.find((m) => m.id === priyaId).displayName, 'Priya (#1)');
  assert.equal(joined2.members.find((m) => m.id === joined2.memberId).displayName, 'Priya (#2)');

  assert.equal((await fetch(`${baseUrl}/api/trips/${code}/close`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
    body: JSON.stringify({ expectedVersion: joined2.trip.version })
  })).status, 403);

  const addStopRes = await fetch(`${baseUrl}/api/trips/${code}/stops`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
    body: JSON.stringify({ name: 'Wai', insertAt: 1, travelModeToNext: 'bike', expectedVersion: joined2.trip.version })
  });
  assert.equal(addStopRes.status, 201);
  const afterStop = await addStopRes.json();
  assert.deepEqual(afterStop.stops.map((s) => s.name), ['Pune', 'Wai', 'Mahabaleshwar']);

  assert.equal((await fetch(`${baseUrl}/api/trips/${code}/stops`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ name: 'Panchgani', insertAt: 2, expectedVersion: joined.trip.version })
  })).status, 409);

  return { priyaToken, priyaId, afterStop };
}

async function verifyExpensesAndCsvExport(baseUrl, { aaravToken, adminMemberId, priyaId, code, afterStop }) {
  assert.equal((await fetch(`${baseUrl}/api/trips/${code}/expenses`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Tea', amount: 100, category: 'food', expenseDate: '2026-12-01', paidBy: priyaId })
  })).status, 401);

  assert.equal((await fetch(`${baseUrl}/api/trips/${code}/expenses`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ title: '=CMD|calc', amount: 2000, category: 'stay', expenseDate: '2026-12-01', paidBy: adminMemberId, participantIds: [adminMemberId, priyaId], expectedVersion: afterStop.trip.version })
  })).status, 400);

  const hotelRes = await fetch(`${baseUrl}/api/trips/${code}/expenses`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ title: '=CMD|calc', venueName: 'Zostel Mahabaleshwar', amount: 2000, category: 'stay', expenseDate: '2026-12-01', paidBy: adminMemberId, participantIds: [adminMemberId], isFixedCost: true, expectedVersion: afterStop.trip.version })
  });
  assert.equal(hotelRes.status, 201);
  const afterHotel = await hotelRes.json();
  assert.equal(afterHotel.expenses[0].venueName, 'Zostel Mahabaleshwar');

  const csvRes = await fetch(`${baseUrl}/api/trips/${code}/export?format=csv`, { headers: { Authorization: `Bearer ${aaravToken}` } });
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.match(csvText, /"'=CMD\|calc"/);
  assert.match(csvText, /Zostel Mahabaleshwar/);

  const secRes = await fetch(`${baseUrl}/api/trips/${code}/expenses`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({
      title: 'Hilltop Resort Dinner', venueName: 'Mapro Kitchen', amount: 1500, category: 'food', expenseDate: '2026-12-04', paidBy: adminMemberId, splitType: 'sections',
      sections: [
        { label: 'Shared Pizza', mode: 'auto_equal', amount: '1000', participantIds: [adminMemberId, priyaId] },
        { label: 'Drinks', mode: 'manual_exact', amount: '500', exactSplits: [{ memberId: priyaId, amount: '500' }] }
      ],
      expectedVersion: afterHotel.trip.version
    })
  });
  assert.equal(secRes.status, 201);
  const afterSec = await secRes.json();
  const secExp = afterSec.expenses.find((e) => e.title === 'Hilltop Resort Dinner');
  assert.equal(secExp.sections.length, 2);
  assert.equal(secExp.splits.find((s) => s.memberId === adminMemberId).shareMinor, 50000);
  assert.equal(secExp.splits.find((s) => s.memberId === priyaId).shareMinor, 100000);
  return afterSec;
}

async function verifyCloseSettleAndLogout(baseUrl, { aaravToken, adminMemberId, priyaToken, priyaId, code, afterSec }) {
  const patchedTrip = await (await fetch(`${baseUrl}/api/trips/${code}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ name: 'Sahyadri Monsoon Trek', budget: '15000', expectedVersion: afterSec.trip.version })
  })).json();
  assert.equal(patchedTrip.trip.name, 'Sahyadri Monsoon Trek');
  assert.equal(patchedTrip.trip.budgetMinor, 1500000);
  assert.equal((await fetch(`${baseUrl}/api/trips/${code}/members/${adminMemberId}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ status: 'left', leftAt: '2026-12-03', expectedVersion: patchedTrip.trip.version })
  })).status, 400);

  const expId = patchedTrip.expenses.find((e) => e.title === '=CMD|calc').id;
  const afterEdit = await (await fetch(`${baseUrl}/api/trips/${code}/expenses/${expId}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ title: 'Hotel Adjusted', amount: 2000, category: 'stay', expenseDate: '2026-12-04', paidBy: adminMemberId, participantIds: [adminMemberId, priyaId], expectedVersion: patchedTrip.trip.version })
  })).json();
  assert.equal(afterEdit.analytics.transfers.length, 1);

  const closedSnap = await (await fetch(`${baseUrl}/api/trips/${code}/close`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
    body: JSON.stringify({ expectedVersion: afterEdit.trip.version })
  })).json();
  assert.equal(closedSnap.trip.status, 'closed');

  const payRes = await fetch(`${baseUrl}/api/trips/${code}/settlements`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
    body: JSON.stringify({ fromMemberId: priyaId, toMemberId: adminMemberId, amount: 2000, method: 'upi', note: 'Settled via UPI', expectedVersion: closedSnap.trip.version })
  });
  assert.equal(payRes.status, 201);
  const afterPay = await payRes.json();
  assert.equal(afterPay.analytics.transfers.length, 0);
  assert.equal(afterPay.settlementPayments.length, 1);

  assert.equal((await fetch(`${baseUrl}/api/trips/%E0%A4%A`, { headers: { Authorization: `Bearer ${aaravToken}` } })).status, 400);
  assert.equal((await fetch(`${baseUrl}/%E0%A4%A`)).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${aaravToken}` } })).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/trips/${code}`, { headers: { Authorization: `Bearer ${aaravToken}` } })).status, 401);
}

test('HTTP API: User registration, CSPRNG join codes, invite controls, ETag/304, RBAC, 409 conflict, settlement payments & CSV export', async () => {
  const srv = await startTestServer();
  try {
    const authCtx = await setupAuthAndTrip(srv.baseUrl);
    const code = await verifyIdorAndInvites(srv.baseUrl, authCtx);
    const joinCtx = await verifyJoinStopAndConflict(srv.baseUrl, { ...authCtx, code });
    const afterSec = await verifyExpensesAndCsvExport(srv.baseUrl, { ...authCtx, ...joinCtx, code });
    await verifyCloseSettleAndLogout(srv.baseUrl, { ...authCtx, ...joinCtx, code, afterSec });
  } finally {
    await srv.close();
  }
});
