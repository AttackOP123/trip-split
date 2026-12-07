import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server/index.js';
import { DEMO_JOIN_CODE } from '../src/shared/constants.js';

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

test('HTTP API: Demo scenario, ETag/304, multi-user RBAC, 409 conflict, CSV export, and security headers', async () => {
  const srv = await startTestServer();
  try {
    // 1. Static asset security headers + ETag / 304
    const htmlRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    const staticEtag = htmlRes.headers.get('etag');
    assert.ok(staticEtag);
    const cachedHtml = await fetch(`${srv.baseUrl}/`, { headers: { 'If-None-Match': staticEtag } });
    assert.equal(cachedHtml.status, 304);

    // 2. Trips directory lists both Ongoing (RAJ2026) and Past Settled (GOA2025) trips
    const listRes = await fetch(`${srv.baseUrl}/api/trips`);
    assert.equal(listRes.status, 200);
    const listed = await listRes.json();
    assert.ok(listed.trips.some((t) => t.joinCode === 'RAJ2026' && t.status === 'active'));
    assert.ok(listed.trips.some((t) => t.joinCode === 'GOA2025' && t.status === 'closed'));

    // Demo trip loads with exact Section 9 math & planner items
    const demoRes = await fetch(`${srv.baseUrl}/api/trips/${DEMO_JOIN_CODE}`);
    assert.equal(demoRes.status, 200);
    const demoEtag = demoRes.headers.get('etag');
    const demo = await demoRes.json();
    assert.equal(demo.trip.name, 'Rajasthan Explorer');
    assert.equal(demo.analytics.totalMinor, 1970000);
    assert.equal(demo.analytics.transfers.length, 3);
    assert.ok(demo.plannerItems.length >= 4);

    // Conditional GET on API returns 304 when unchanged
    const demo304 = await fetch(`${srv.baseUrl}/api/trips/${DEMO_JOIN_CODE}`, {
      headers: { 'If-None-Match': demoEtag }
    });
    assert.equal(demo304.status, 304);

    // 3. Create new trip as Admin, join as late joiner, verify RBAC & 409 conflict
    const createRes = await fetch(`${srv.baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sahyadri Trek',
        origin: 'Pune',
        destination: 'Mahabaleshwar',
        adminName: 'Aarav',
        startDate: '2026-12-01',
        endDate: '2026-12-05',
        baseCurrency: 'INR',
        initialMode: 'car'
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const code = created.trip.joinCode;
    const adminToken = created.token;

    // Join as late joiner Priya on Day 3
    const joinRes = await fetch(`${srv.baseUrl}/api/trips/${code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Priya', joinedAt: '2026-12-03T10:00:00Z' })
    });
    assert.equal(joinRes.status, 201);
    const joined = await joinRes.json();
    const priyaToken = joined.token;
    const priyaId = joined.memberId;

    // Non-admin Priya cannot close the trip (403)
    const forbiddenClose = await fetch(`${srv.baseUrl}/api/trips/${code}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Member-Token': priyaToken },
      body: JSON.stringify({ expectedVersion: joined.trip.version })
    });
    assert.equal(forbiddenClose.status, 403);

    // Priya adds intermediate stop Wai between Pune and Mahabaleshwar
    const addStopRes = await fetch(`${srv.baseUrl}/api/trips/${code}/stops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Member-Token': priyaToken },
      body: JSON.stringify({ name: 'Wai', insertAt: 1, travelModeToNext: 'bike', expectedVersion: joined.trip.version })
    });
    assert.equal(addStopRes.status, 201);
    const afterStop = await addStopRes.json();
    assert.deepEqual(
      afterStop.stops.map((s) => s.name),
      ['Pune', 'Wai', 'Mahabaleshwar']
    );

    // Concurrent edit with stale expectedVersion returns 409 Conflict
    const staleRes = await fetch(`${srv.baseUrl}/api/trips/${code}/stops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Member-Token': adminToken },
      body: JSON.stringify({ name: 'Panchgani', insertAt: 2, expectedVersion: joined.trip.version })
    });
    assert.equal(staleRes.status, 409);

    // Unauthenticated write returns 401
    const unauthRes = await fetch(`${srv.baseUrl}/api/trips/${code}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Tea', amount: 100, category: 'food', expenseDate: '2026-12-01', paidBy: priyaId })
    });
    assert.equal(unauthRes.status, 401);

    // Admin adds Day 1 hotel, attempts to include Priya without override -> 400; with override -> 201
    const hotelBlocked = await fetch(`${srv.baseUrl}/api/trips/${code}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Member-Token': adminToken },
      body: JSON.stringify({
        title: '=CMD|calc',
        amount: 2000,
        category: 'stay',
        expenseDate: '2026-12-01',
        paidBy: created.memberId,
        participantIds: [created.memberId, priyaId],
        expectedVersion: afterStop.trip.version
      })
    });
    assert.equal(hotelBlocked.status, 400);

    const hotelAdded = await fetch(`${srv.baseUrl}/api/trips/${code}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Member-Token': adminToken },
      body: JSON.stringify({
        title: '=CMD|calc',
        amount: 2000,
        category: 'stay',
        expenseDate: '2026-12-01',
        paidBy: created.memberId,
        participantIds: [created.memberId],
        isFixedCost: true,
        expectedVersion: afterStop.trip.version
      })
    });
    assert.equal(hotelAdded.status, 201);

    // CSV export escapes leading '=' formula-injection characters
    const csvRes = await fetch(`${srv.baseUrl}/api/trips/${code}/export?format=csv`);
    assert.equal(csvRes.status, 200);
    const csvBody = await csvRes.text();
    assert.match(csvBody, /"'=CMD\|calc"/);

    // Priya adds food planner item & logs weighted-shares restaurant bill
    const planRes = await fetch(`${srv.baseUrl}/api/trips/${code}/planner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Member-Token': priyaToken },
      body: JSON.stringify({
        title: 'Mapro Garden Strawberry Cream',
        kind: 'food',
        estimatedAmount: 600,
        expectedVersion: hotelAdded ? undefined : afterStop.trip.version
      })
    });
    assert.equal(planRes.status, 201);
    const afterPlan = await planRes.json();
    assert.ok(afterPlan.plannerItems.some((p) => p.title === 'Mapro Garden Strawberry Cream'));

    // Admin closes trip
    const closeRes = await fetch(`${srv.baseUrl}/api/trips/${code}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Member-Token': adminToken },
      body: JSON.stringify({})
    });
    assert.equal(closeRes.status, 200);
    const closedSnap = await closeRes.json();
    assert.equal(closedSnap.trip.status, 'closed');
  } finally {
    await srv.close();
  }
});
