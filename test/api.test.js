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

test('HTTP API: User registration, CSPRNG join codes, invite controls, ETag/304, RBAC, 409 conflict, settlement payments & CSV export', async () => {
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

    // Anonymous / logged-out requests to /api/trips are rejected (401)
    const anonList = await fetch(`${srv.baseUrl}/api/trips`);
    assert.equal(anonList.status, 401);

    // 2. Register Admin user Aarav & second user Priya
    const regAaravRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Aarav Sharma',
        email: 'aarav@example.com',
        password: 'StrongPassword123',
        upiId: 'aarav@okaxis'
      })
    });
    assert.equal(regAaravRes.status, 201);
    const aaravAuth = await regAaravRes.json();
    assert.ok(aaravAuth.authToken);
    assert.equal(aaravAuth.user.email, 'aarav@example.com');

    // Duplicate email rejected (409)
    const dupRegRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Aarav 2', email: 'AARAV@example.com', password: 'StrongPassword123' })
    });
    assert.equal(dupRegRes.status, 409);

    // Login works
    const loginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'aarav@example.com', password: 'StrongPassword123' })
    });
    assert.equal(loginRes.status, 200);
    const aaravToken = (await loginRes.json()).authToken;

    // 3. Create new trip as authenticated Aarav; verify 8-char CSPRNG join code
    const createRes = await fetch(`${srv.baseUrl}/api/trips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({
        name: 'Sahyadri Trek',
        origin: 'Pune',
        destination: 'Mahabaleshwar',
        startDate: '2026-12-01',
        endDate: '2026-12-05',
        baseCurrency: 'INR',
        initialMode: 'car'
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const initialCode = created.trip.joinCode;
    assert.match(initialCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    const adminMemberId = created.memberId;

    // Hyphenated code lookup works + ETag/304
    const hyphenCode = `${initialCode.slice(0, 4)}-${initialCode.slice(4)}`;
    const tripGetRes = await fetch(`${srv.baseUrl}/api/trips/${hyphenCode}`, {
      headers: { Authorization: `Bearer ${aaravToken}` }
    });
    assert.equal(tripGetRes.status, 200);
    const tripEtag = tripGetRes.headers.get('etag');
    const trip304 = await fetch(`${srv.baseUrl}/api/trips/${initialCode}`, {
      headers: { Authorization: `Bearer ${aaravToken}`, 'If-None-Match': tripEtag }
    });
    assert.equal(trip304.status, 304);

    // User's trip list includes Sahyadri Trek
    const myTripsRes = await fetch(`${srv.baseUrl}/api/trips`, {
      headers: { Authorization: `Bearer ${aaravToken}` }
    });
    const myTrips = await myTripsRes.json();
    assert.equal(myTrips.trips.length, 1);
    assert.equal(myTrips.trips[0].joinCode, initialCode);

    // Register Outsider (non-member) & verify IDOR defense on Aarav's trip
    const regOutRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Outsider', email: 'outsider@example.com', password: 'StrongPassword123' })
    });
    const outsiderToken = (await regOutRes.json()).authToken;

    // Logged-out user cannot read trip, export, or probe join code (401)
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${initialCode}`)).status, 401);
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${initialCode}/export?format=csv`)).status, 401);

    // Signed-in non-member (Outsider) cannot view or export Aarav's trip (403 IDOR blocked)
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${initialCode}`, {
      headers: { Authorization: `Bearer ${outsiderToken}` }
    })).status, 403);
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${initialCode}/export?format=csv`, {
      headers: { Authorization: `Bearer ${outsiderToken}` }
    })).status, 403);

    // Pause invites -> join by signed-in user returns 403; rotate code -> old code 404, new code works
    const pauseRes = await fetch(`${srv.baseUrl}/api/trips/${initialCode}/invite-toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({ inviteEnabled: false, expectedVersion: created.trip.version })
    });
    assert.equal(pauseRes.status, 200);
    const pausedSnap = await pauseRes.json();
    assert.equal(pausedSnap.trip.inviteEnabled, false);

    const blockedJoin = await fetch(`${srv.baseUrl}/api/trips/${initialCode}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${outsiderToken}` },
      body: JSON.stringify({ name: 'Priya', joinedAt: '2026-12-03T10:00:00Z' })
    });
    assert.equal(blockedJoin.status, 403);

    const resumeRes = await fetch(`${srv.baseUrl}/api/trips/${initialCode}/invite-toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({ inviteEnabled: true, expectedVersion: pausedSnap.trip.version })
    });
    const resumedSnap = await resumeRes.json();

    const rotateRes = await fetch(`${srv.baseUrl}/api/trips/${initialCode}/regenerate-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({ expectedVersion: resumedSnap.trip.version })
    });
    assert.equal(rotateRes.status, 200);
    const rotatedSnap = await rotateRes.json();
    const code = rotatedSnap.trip.joinCode;
    assert.notEqual(code, initialCode);
    assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);

    const oldCodeRes = await fetch(`${srv.baseUrl}/api/trips/${initialCode}`, {
      headers: { Authorization: `Bearer ${aaravToken}` }
    });
    assert.equal(oldCodeRes.status, 404);

    // 5. Register Priya & join as late joiner on Day 3
    const regPriyaRes = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Priya', email: 'priya@example.com', password: 'StrongPassword123' })
    });
    const priyaToken = (await regPriyaRes.json()).authToken;

    const joinRes = await fetch(`${srv.baseUrl}/api/trips/${code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
      body: JSON.stringify({ joinedAt: '2026-12-03T10:00:00Z' })
    });
    assert.equal(joinRes.status, 201);
    const joined = await joinRes.json();
    const priyaId = joined.memberId;

    // Second user with the exact same name "Priya" can also join and gets disambiguated displayName
    const regPriya2Res = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Priya', email: 'priya2@example.com', password: 'StrongPassword123' })
    });
    const priya2Token = (await regPriya2Res.json()).authToken;
    const joinPriya2Res = await fetch(`${srv.baseUrl}/api/trips/${code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priya2Token}` },
      body: JSON.stringify({ joinedAt: '2026-12-03T11:00:00Z' })
    });
    assert.equal(joinPriya2Res.status, 201);
    const joined2 = await joinPriya2Res.json();
    assert.equal(joined2.members.find((m) => m.id === priyaId).displayName, 'Priya (#1)');
    assert.equal(joined2.members.find((m) => m.id === joined2.memberId).displayName, 'Priya (#2)');

    // Non-admin Priya cannot close the trip (403)
    const forbiddenClose = await fetch(`${srv.baseUrl}/api/trips/${code}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
      body: JSON.stringify({ expectedVersion: joined2.trip.version })
    });
    assert.equal(forbiddenClose.status, 403);

    // Priya adds intermediate stop Wai between Pune and Mahabaleshwar
    const addStopRes = await fetch(`${srv.baseUrl}/api/trips/${code}/stops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
      body: JSON.stringify({ name: 'Wai', insertAt: 1, travelModeToNext: 'bike', expectedVersion: joined2.trip.version })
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
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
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

    // Admin adds Day 1 hotel, blocked for Priya without override -> 400; allowed for Aarav -> 201
    const hotelBlocked = await fetch(`${srv.baseUrl}/api/trips/${code}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({
        title: '=CMD|calc',
        amount: 2000,
        category: 'stay',
        expenseDate: '2026-12-01',
        paidBy: adminMemberId,
        participantIds: [adminMemberId, priyaId],
        expectedVersion: afterStop.trip.version
      })
    });
    assert.equal(hotelBlocked.status, 400);

    const hotelAdded = await fetch(`${srv.baseUrl}/api/trips/${code}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({
        title: '=CMD|calc',
        venueName: 'Zostel Mahabaleshwar',
        amount: 2000,
        category: 'stay',
        expenseDate: '2026-12-01',
        paidBy: adminMemberId,
        participantIds: [adminMemberId],
        isFixedCost: true,
        expectedVersion: afterStop.trip.version
      })
    });
    assert.equal(hotelAdded.status, 201);
    const afterHotel = await hotelAdded.json();
    assert.equal(afterHotel.expenses[0].venueName, 'Zostel Mahabaleshwar');

    // Authenticated CSV export escapes leading '=' formula-injection characters & includes venueName
    const csvRes = await fetch(`${srv.baseUrl}/api/trips/${code}/export?format=csv`, {
      headers: { Authorization: `Bearer ${aaravToken}` }
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.match(csvText, /"'=CMD\|calc"/);
    assert.match(csvText, /Zostel Mahabaleshwar/);

    // Sectioned bill (Automatic Equal + Manual Exact) on Day 4
    const secExpRes = await fetch(`${srv.baseUrl}/api/trips/${code}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({
        title: 'Hilltop Resort Dinner',
        venueName: 'Mapro Kitchen',
        amount: 1500,
        category: 'food',
        expenseDate: '2026-12-04',
        paidBy: adminMemberId,
        splitType: 'sections',
        sections: [
          { label: 'Shared Pizza', mode: 'auto_equal', amount: '1000', participantIds: [adminMemberId, priyaId] },
          { label: 'Drinks', mode: 'manual_exact', amount: '500', exactSplits: [{ memberId: priyaId, amount: '500' }] }
        ],
        expectedVersion: afterHotel.trip.version
      })
    });
    assert.equal(secExpRes.status, 201);
    const afterSecExp = await secExpRes.json();
    const secExp = afterSecExp.expenses.find((e) => e.title === 'Hilltop Resort Dinner');
    assert.equal(secExp.sections.length, 2);
    assert.equal(secExp.splits.find((s) => s.memberId === adminMemberId).shareMinor, 50000);
    assert.equal(secExp.splits.find((s) => s.memberId === priyaId).shareMinor, 100000);

    // Update trip settings & verify last active admin cannot mark self left
    const patchTripRes = await fetch(`${srv.baseUrl}/api/trips/${code}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({ name: 'Sahyadri Monsoon Trek', budget: '15000', expectedVersion: afterSecExp.trip.version })
    });
    assert.equal(patchTripRes.status, 200);
    const patchedTrip = await patchTripRes.json();
    assert.equal(patchedTrip.trip.name, 'Sahyadri Monsoon Trek');
    assert.equal(patchedTrip.trip.budgetMinor, 1500000);

    const lastAdminLeaveRes = await fetch(`${srv.baseUrl}/api/trips/${code}/members/${adminMemberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({ status: 'left', leftAt: '2026-12-03', expectedVersion: patchedTrip.trip.version })
    });
    assert.equal(lastAdminLeaveRes.status, 400);

    // Edit hotel expense -> close trip -> record settlement payment (1000 hotel + 1000 dinner = 2000)
    const expId = patchedTrip.expenses.find((e) => e.title === '=CMD|calc').id;
    const editExpRes = await fetch(`${srv.baseUrl}/api/trips/${code}/expenses/${expId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({
        title: 'Hotel Adjusted',
        amount: 2000,
        category: 'stay',
        expenseDate: '2026-12-04',
        paidBy: adminMemberId,
        participantIds: [adminMemberId, priyaId],
        expectedVersion: patchedTrip.trip.version
      })
    });
    assert.equal(editExpRes.status, 200);
    const afterEditExp = await editExpRes.json();
    assert.equal(afterEditExp.analytics.transfers.length, 1);

    const closeRes = await fetch(`${srv.baseUrl}/api/trips/${code}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aaravToken}` },
      body: JSON.stringify({ expectedVersion: afterEditExp.trip.version })
    });
    assert.equal(closeRes.status, 200);
    const closedSnap = await closeRes.json();
    assert.equal(closedSnap.trip.status, 'closed');

    const payRes = await fetch(`${srv.baseUrl}/api/trips/${code}/settlements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${priyaToken}` },
      body: JSON.stringify({
        fromMemberId: priyaId,
        toMemberId: adminMemberId,
        amount: 2000,
        method: 'upi',
        note: 'Settled via UPI',
        expectedVersion: closedSnap.trip.version
      })
    });
    assert.equal(payRes.status, 201);
    const afterPay = await payRes.json();
    assert.equal(afterPay.analytics.transfers.length, 0);
    assert.equal(afterPay.settlementPayments.length, 1);

    // Malformed URI encoding returns 400 (authenticated) & logout revokes token immediately (401)
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/%E0%A4%A`, {
      headers: { Authorization: `Bearer ${aaravToken}` }
    })).status, 400);
    assert.equal((await fetch(`${srv.baseUrl}/%E0%A4%A`)).status, 400);

    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aaravToken}` }
    });
    assert.equal(logoutRes.status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code}`, {
      headers: { Authorization: `Bearer ${aaravToken}` }
    })).status, 401);
  } finally {
    await srv.close();
  }
});

test('Security & Edge Cases: left member guard, foreign stopId rejection, settlement spoofing, 413 payload limit & rate limiter', async () => {
  const srv = await startTestServer();
  try {
    const headersJson = { 'Content-Type': 'application/json' };
    const regA = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST', headers: headersJson,
      body: JSON.stringify({ name: 'AdminOne', email: 'a1@example.com', password: 'StrongPassword123' })
    })).json();
    const regB = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST', headers: headersJson,
      body: JSON.stringify({ name: 'MemberTwo', email: 'm2@example.com', password: 'StrongPassword123' })
    })).json();
    const regC = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST', headers: headersJson,
      body: JSON.stringify({ name: 'MemberThree', email: 'm3@example.com', password: 'StrongPassword123' })
    })).json();

    const trip1 = await (await fetch(`${srv.baseUrl}/api/trips`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({
        name: 'Trip Alpha', origin: 'Delhi', destination: 'Jaipur',
        startDate: '2026-12-01', endDate: '2026-12-05', baseCurrency: 'INR'
      })
    })).json();
    const trip2 = await (await fetch(`${srv.baseUrl}/api/trips`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({
        name: 'Trip Beta', origin: 'Mumbai', destination: 'Goa',
        startDate: '2026-12-10', endDate: '2026-12-14', baseCurrency: 'INR'
      })
    })).json();

    const code1 = trip1.trip.joinCode;
    const adminId = trip1.members[0].id;
    const foreignStopId = trip2.stops[0].id;

    const joinB = await (await fetch(`${srv.baseUrl}/api/trips/${code1}/join`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` },
      body: JSON.stringify({ joinedAt: '2026-12-01' })
    })).json();
    const memberBId = joinB.memberId;

    const joinC = await (await fetch(`${srv.baseUrl}/api/trips/${code1}/join`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regC.authToken}` },
      body: JSON.stringify({ joinedAt: '2026-12-01' })
    })).json();

    // Admin adds expense between AdminOne and MemberTwo (MemberTwo owes 500)
    const expRes = await (await fetch(`${srv.baseUrl}/api/trips/${code1}/expenses`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({
        title: 'Cab Ride', amount: 1000, category: 'transport',
        expenseDate: '2026-12-01', paidBy: adminId, participantIds: [adminId, memberBId],
        expectedVersion: joinC.trip.version
      })
    })).json();

    // Admin creates planner item on Trip Alpha
    const planAddRes = await fetch(`${srv.baseUrl}/api/trips/${code1}/planner`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({
        title: 'Amber Fort', kind: 'activity', expectedVersion: expRes.trip.version
      })
    });
    assert.equal(planAddRes.status, 201);
    const planAdd = await planAddRes.json();
    const plannerId = planAdd.plannerItems[0].id;

    // Cross-trip foreign stopId on PATCH /planner/:id is rejected with 400
    const badStopPatch = await fetch(`${srv.baseUrl}/api/trips/${code1}/planner/${plannerId}`, {
      method: 'PATCH',
      headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({ stopId: foreignStopId, expectedVersion: planAdd.trip.version })
    });
    assert.equal(badStopPatch.status, 400);

    // Non-participant MemberThree cannot spoof settlement between MemberTwo and AdminOne (403)
    const spoofPay = await fetch(`${srv.baseUrl}/api/trips/${code1}/settlements`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regC.authToken}` },
      body: JSON.stringify({
        fromMemberId: memberBId, toMemberId: adminId, amount: 500,
        method: 'upi', expectedVersion: planAdd.trip.version
      })
    });
    assert.equal(spoofPay.status, 403);

    // Admin marks MemberTwo as left; MemberTwo becomes read-only for stops/expenses/planner (403) but can view & settle (201)
    const markLeft = await (await fetch(`${srv.baseUrl}/api/trips/${code1}/members/${memberBId}`, {
      method: 'PATCH',
      headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({ status: 'left', leftAt: '2026-12-03', expectedVersion: planAdd.trip.version })
    })).json();

    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}`, {
      headers: { Authorization: `Bearer ${regB.authToken}` }
    })).status, 200);

    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}/stops`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` },
      body: JSON.stringify({ name: 'Udaipur', insertAt: 1, expectedVersion: markLeft.trip.version })
    })).status, 403);

    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${code1}/expenses`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` },
      body: JSON.stringify({
        title: 'Chai', amount: 50, category: 'food', expenseDate: '2026-12-02',
        paidBy: memberBId, participantIds: [memberBId], expectedVersion: markLeft.trip.version
      })
    })).status, 403);

    const leftSettle = await fetch(`${srv.baseUrl}/api/trips/${code1}/settlements`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regB.authToken}` },
      body: JSON.stringify({
        fromMemberId: memberBId, toMemberId: adminId, amount: 500,
        method: 'upi', expectedVersion: markLeft.trip.version
      })
    });
    assert.equal(leftSettle.status, 201);

    // Oversized body (>128 KB) rejected with 413 Payload Too Large
    const hugeRes = await fetch(`${srv.baseUrl}/api/trips`, {
      method: 'POST',
      headers: { ...headersJson, Authorization: `Bearer ${regA.authToken}` },
      body: JSON.stringify({ name: 'X'.repeat(140_000) })
    });
    assert.equal(hugeRes.status, 413);

    // Rate limiter enforces max threshold and resets cleanly
    resetRateLimits();
    for (let i = 0; i < 3; i++) {
      assert.equal(checkRateLimit('test-ip', { windowMs: 60_000, max: 3 }).allowed, true);
    }
    const blocked = checkRateLimit('test-ip', { windowMs: 60_000, max: 3 });
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);
    resetRateLimits();
  } finally {
    await srv.close();
  }
});

test('Demo trip flow (Rajasthan) & Left-Admin RBAC enforcement', async () => {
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

    // Another registered user cannot access the demo trip (IDOR protected)
    const regOther = await (await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST', headers: headersJson,
      body: JSON.stringify({ name: 'Other', email: 'other@example.com', password: 'StrongPassword123' })
    })).json();
    assert.equal((await fetch(`${srv.baseUrl}/api/trips/${demo.snapshot.trip.joinCode}`, {
      headers: { Authorization: `Bearer ${regOther.authToken}` }
    })).status, 403);

    // 2. Left-Admin RBAC check: promote second admin, mark first admin left, verify left admin gets 403 on admin endpoints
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

    // Left Admin must be rejected (403) when trying to close trip, toggle invites, or reactivate self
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
  } finally {
    await srv.close();
  }
});
