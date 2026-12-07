/**
 * Platform-agnostic Web Request/Response API router for TripSplit.
 * Shared identically by the standalone Node HTTP server and Netlify Functions.
 */

import {
  DEMO_JOIN_CODE,
  LIMITS,
  MEMBER_ROLES,
  MEMBER_STATUS,
  TRIP_STATUS
} from '../shared/constants.js';
import {
  cleanText,
  normalizeDateInput,
  normalizeJoinCode,
  validateCreateTrip,
  validateExpenseInput,
  validateJoinMember,
  validatePlannerItemInput,
  validateStopInput,
  validateUpiId
} from '../shared/validation.js';
import { computeTripAnalytics, resolveExpenseSplits } from '../shared/settlement.js';
import {
  generateJoinCode,
  generateMemberToken,
  isTripAdmin,
  resolveCallerMember,
  stableTokenDigest
} from './auth.js';
import { buildRouteInsights } from './suggestions.js';
import { ConflictError } from '../db/repository.js';
import { ensureDemoTripsSeeded, getDemoTokenForKey, seedDemoByCode } from '../db/seed-demo.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

const readyRepos = new WeakMap();

async function ensureRepoReady(repo) {
  let promise = readyRepos.get(repo);
  if (!promise) {
    promise = (async () => {
      await repo.migrate();
      await ensureDemoTripsSeeded(repo);
    })().catch((err) => {
      readyRepos.delete(repo);
      throw err;
    });
    readyRepos.set(repo, promise);
  }
  return promise;
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  });
}

async function readJsonBody(req) {
  try {
    const text = await req.text();
    if (!text) return {};
    if (text.length > 100_000) return { __tooLarge: true };
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function sanitizeMember(m) {
  return {
    id: m.id,
    tripId: m.tripId,
    name: m.name,
    role: m.role,
    status: m.status,
    joinedAt: m.joinedAt,
    leftAt: m.leftAt,
    upiId: m.upiId || '',
    createdAt: m.createdAt
  };
}

async function serializeSnapshot(snapshot, caller, allowAi = false) {
  const analytics = computeTripAnalytics(
    snapshot.trip,
    snapshot.members,
    snapshot.expenses,
    snapshot.stops
  );
  const routeInsights = await buildRouteInsights(snapshot.stops, allowAi);
  return {
    trip: snapshot.trip,
    members: snapshot.members.map(sanitizeMember),
    stops: snapshot.stops,
    expenses: snapshot.expenses,
    plannerItems: snapshot.plannerItems || [],
    logs: snapshot.logs,
    analytics,
    routeInsights,
    viewer: caller
      ? { id: caller.id, name: caller.name, role: caller.role, status: caller.status }
      : null
  };
}

function csvCell(val) {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildCsvExport(snapshot, analytics) {
  const memberById = new Map(snapshot.members.map((m) => [m.id, m.name]));
  const lines = [
    ['Section', 'Date', 'Title / Member', 'Category / Role', 'Amount', 'Currency', 'Paid By / Net', 'Details']
      .map(csvCell)
      .join(',')
  ];

  for (const exp of snapshot.expenses) {
    const splitSummary = exp.splits
      .map((s) => `${memberById.get(s.memberId) || s.memberId}:${(s.shareMinor / 100).toFixed(2)}`)
      .join('; ');
    lines.push(
      [
        'Expense',
        exp.expenseDate,
        exp.title,
        exp.category,
        (exp.amountMinor / 100).toFixed(2),
        snapshot.trip.baseCurrency,
        memberById.get(exp.paidBy) || exp.paidBy,
        splitSummary
      ]
        .map(csvCell)
        .join(',')
    );
  }

  for (const t of analytics.transfers) {
    lines.push(
      [
        'Settlement',
        snapshot.trip.endDate,
        `${memberById.get(t.fromMemberId)} -> ${memberById.get(t.toMemberId)}`,
        'transfer',
        (t.amountMinor / 100).toFixed(2),
        snapshot.trip.baseCurrency,
        memberById.get(t.fromMemberId),
        `Pay ${memberById.get(t.toMemberId)}`
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return lines.join('\r\n');
}

/**
 * Handles all `/api/*` requests.
 */
export async function handleApiRequest(req, repo) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  try {
    await ensureRepoReady(repo);
  } catch (err) {
    return json(
      {
        error: 'Database unavailable. Configure DATABASE_URL for production or check local SQLite permissions.',
        detail: err?.message || 'Unknown error'
      },
      503
    );
  }

  if (path === '/api/health' && method === 'GET') {
    return json({ ok: true, db: repo.db.kind, demoCode: DEMO_JOIN_CODE });
  }

  if (path === '/api/trips' && method === 'GET') {
    const trips = await repo.listRecentPublicTrips();
    return json({ trips });
  }

  if (path === '/api/trips' && method === 'POST') {
    const body = await readJsonBody(req);
    if (!body || body.__tooLarge) return json({ error: 'Invalid or oversized JSON payload.' }, 400);
    const { error, value } = validateCreateTrip(body);
    if (error) return json({ error }, 400);

    let joinCode = generateJoinCode();
    while (await repo.findTripIdByCode(joinCode)) {
      joinCode = generateJoinCode();
    }

    const rawToken = generateMemberToken();
    const { adminId } = await repo.createTrip({
      tripInput: value,
      joinCode,
      adminTokenHash: stableTokenDigest(rawToken)
    });

    const snapshot = await repo.getTripSnapshotByCode(joinCode);
    const admin = snapshot.members.find((m) => m.id === adminId);
    const payload = await serializeSnapshot(snapshot, admin, false);
    return json({ ...payload, token: rawToken, memberId: adminId }, 201);
  }

  const tripMatch = path.match(/^\/api\/trips\/([^/]+)(\/.*)?$/);
  if (!tripMatch) return json({ error: 'API route not found.' }, 404);

  const joinCode = normalizeJoinCode(decodeURIComponent(tripMatch[1]));
  if (!joinCode) return json({ error: 'Invalid trip code format.' }, 400);

  const subPath = tripMatch[2] || '';
  const snapshot = await repo.getTripSnapshotByCode(joinCode);
  if (!snapshot) return json({ error: `Trip "${joinCode}" not found.` }, 404);

  const caller = resolveCallerMember(req, snapshot.members);

  if (subPath === '' && method === 'GET') {
    const viewerKey = caller ? caller.id : 'anon';
    const etag = `W/"${snapshot.trip.joinCode}-v${snapshot.trip.version}-${viewerKey}"`;
    if (req.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS }
      });
    }
    const allowAi = url.searchParams.get('insights') === 'ai';
    const payload = await serializeSnapshot(snapshot, caller, allowAi);
    return json(payload, 200, { ETag: etag, 'Cache-Control': 'no-cache' });
  }

  if (subPath === '/export' && method === 'GET') {
    const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
    const analytics = computeTripAnalytics(snapshot.trip, snapshot.members, snapshot.expenses, snapshot.stops);
    if (format === 'csv') {
      return new Response(buildCsvExport(snapshot, analytics), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="tripsplit-${joinCode}.csv"`,
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS
        }
      });
    }
    const data = await serializeSnapshot(snapshot, caller, false);
    return new Response(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="tripsplit-${joinCode}.json"`,
        'Cache-Control': 'no-store',
        ...SECURITY_HEADERS
      }
    });
  }

  if (subPath === '/demo-session' && method === 'POST') {
    if (!snapshot.trip.isDemo) {
      return json({ error: 'Quick member switching is only enabled on demo trips.' }, 403);
    }
    const body = await readJsonBody(req);
    const memberId = cleanText(body?.memberId, 64);
    const target = snapshot.members.find((m) => m.id === memberId);
    if (!target) return json({ error: 'Demo member not found.' }, 404);
    const token = getDemoTokenForKey(joinCode, target.name);
    const refreshed = await serializeSnapshot(snapshot, target, false);
    return json({ ...refreshed, memberId: target.id, token });
  }

  if (subPath === '/demo-reset' && method === 'POST') {
    if (!snapshot.trip.isDemo) {
      return json({ error: 'Reset is only available for demo trips.' }, 403);
    }
    await seedDemoByCode(repo, joinCode, true);
    const fresh = await repo.getTripSnapshotByCode(joinCode);
    const admin = fresh.members[0];
    const payload = await serializeSnapshot(fresh, admin, false);
    return json({ ...payload, memberId: admin.id, token: getDemoTokenForKey(joinCode, admin.name) });
  }

  if (subPath === '/join' && method === 'POST') {
    if (snapshot.trip.status === TRIP_STATUS.CLOSED) {
      return json({ error: 'This trip is closed and no longer accepting new members.' }, 400);
    }
    if (snapshot.members.length >= LIMITS.MAX_MEMBERS) {
      return json({ error: `Member limit (${LIMITS.MAX_MEMBERS}) reached.` }, 400);
    }
    const body = await readJsonBody(req);
    if (!body || body.__tooLarge) return json({ error: 'Invalid request body.' }, 400);
    const { error, value } = validateJoinMember({ ...body, role: MEMBER_ROLES.MEMBER });
    if (error) return json({ error }, 400);

    const duplicate = snapshot.members.find((m) => m.name.toLowerCase() === value.name.toLowerCase());
    if (duplicate) {
      return json({ error: `A member named "${duplicate.name}" is already in this trip.` }, 409);
    }

    const rawToken = generateMemberToken();
    const memberId = await repo.addMember({
      tripId: snapshot.trip.id,
      memberInput: value,
      tokenHash: stableTokenDigest(rawToken),
      actorName: value.name
    });

    const fresh = await repo.getTripSnapshotByCode(joinCode);
    const joinedMember = fresh.members.find((m) => m.id === memberId);
    const payload = await serializeSnapshot(fresh, joinedMember, false);
    return json({ ...payload, memberId, token: rawToken }, 201);
  }

  if (!caller) {
    return json({ error: 'Join this trip or select an active member session to edit.' }, 401);
  }

  const body = await readJsonBody(req);
  if (body === null || body?.__tooLarge) {
    return json({ error: 'Invalid or oversized JSON payload.' }, 400);
  }

  const expectedVersion = body?.expectedVersion;

  try {
    if (subPath === '/close' && method === 'POST') {
      if (!isTripAdmin(caller)) return json({ error: 'Only a Trip Admin can close the trip.' }, 403);
      await repo.setTripStatus({ tripId: snapshot.trip.id, status: TRIP_STATUS.CLOSED, expectedVersion, actorName: caller.name });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
    }

    if (subPath === '/reopen' && method === 'POST') {
      if (!isTripAdmin(caller)) return json({ error: 'Only a Trip Admin can reopen the trip.' }, 403);
      await repo.setTripStatus({ tripId: snapshot.trip.id, status: TRIP_STATUS.ACTIVE, expectedVersion, actorName: caller.name });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
    }

    if (snapshot.trip.status === TRIP_STATUS.CLOSED) {
      return json({ error: 'Trip is closed. Reopen it as Admin to make edits.' }, 400);
    }

    const memberMatch = subPath.match(/^\/members\/([A-Za-z0-9_-]+)$/);
    if (memberMatch && method === 'PATCH') {
      const target = snapshot.members.find((m) => m.id === memberMatch[1]);
      if (!target) return json({ error: 'Member not found.' }, 404);

      const isSelf = caller.id === target.id;
      const admin = isTripAdmin(caller);
      if (!admin && !isSelf) return json({ error: 'Only a Trip Admin can manage other members.' }, 403);

      const patch = {};
      const detailParts = [];
      let nextJoined = target.joinedAt;

      if (body.joinedAt !== undefined) {
        if (!admin) return json({ error: 'Only a Trip Admin can edit join dates.' }, 403);
        const joinedAt = normalizeDateInput(body.joinedAt);
        if (!joinedAt) return json({ error: 'Invalid join date/time.' }, 400);
        nextJoined = joinedAt;
        patch.joinedAt = joinedAt;
        detailParts.push(`${target.name} join date -> ${joinedAt.slice(0, 10)}`);
      }

      if (body.role !== undefined) {
        if (!admin) return json({ error: 'Only a Trip Admin can change member roles.' }, 403);
        if (body.role !== MEMBER_ROLES.ADMIN && body.role !== MEMBER_ROLES.MEMBER) {
          return json({ error: 'Invalid role.' }, 400);
        }
        const activeAdmins = snapshot.members.filter((m) => m.role === MEMBER_ROLES.ADMIN && m.status === MEMBER_STATUS.ACTIVE);
        if (target.role === MEMBER_ROLES.ADMIN && body.role === MEMBER_ROLES.MEMBER && activeAdmins.length <= 1) {
          return json({ error: 'At least one active Trip Admin is required.' }, 400);
        }
        patch.role = body.role;
        detailParts.push(`role -> ${body.role}`);
      }

      if (body.status !== undefined) {
        if (!admin && !(isSelf && body.status === MEMBER_STATUS.LEFT)) {
          return json({ error: 'Only a Trip Admin can reactivate members.' }, 403);
        }
        if (body.status === MEMBER_STATUS.LEFT) {
          const leftAt = body.leftAt ? normalizeDateInput(body.leftAt) : new Date().toISOString();
          if (!leftAt) return json({ error: 'Invalid exit date/time.' }, 400);
          if (leftAt.slice(0, 10) < nextJoined.slice(0, 10)) {
            return json({ error: 'Exit date cannot be earlier than join date.' }, 400);
          }
          patch.status = MEMBER_STATUS.LEFT;
          patch.leftAt = leftAt;
          detailParts.push(`${target.name} marked left (${leftAt.slice(0, 10)})`);
        } else if (body.status === MEMBER_STATUS.ACTIVE) {
          patch.status = MEMBER_STATUS.ACTIVE;
          patch.leftAt = null;
          detailParts.push(`${target.name} reactivated`);
        } else {
          return json({ error: 'Invalid member status.' }, 400);
        }
      }

      if (body.upiId !== undefined) {
        const upi = validateUpiId(body.upiId);
        if (upi === null) return json({ error: 'Invalid UPI ID format (expected name@bank).' }, 400);
        patch.upiId = upi;
        detailParts.push(`updated UPI ID for ${target.name}`);
      }

      if (Object.keys(patch).length === 0) return json({ error: 'No valid member fields provided.' }, 400);
      patch.detail = detailParts.join(', ');
      await repo.updateMember({ tripId: snapshot.trip.id, memberId: target.id, patch, expectedVersion, actorName: caller.name });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
    }

    if (subPath === '/stops' && method === 'POST') {
      if (snapshot.stops.length >= LIMITS.MAX_STOPS) return json({ error: `Stop limit (${LIMITS.MAX_STOPS}) reached.` }, 400);
      const { error, value } = validateStopInput(body);
      if (error) return json({ error }, 400);
      await repo.insertStop({ tripId: snapshot.trip.id, stopInput: value, createdBy: caller.id, actorName: caller.name, expectedVersion });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false), 201);
    }

    if (subPath === '/stops/reorder' && method === 'POST') {
      const orderedIds = Array.isArray(body?.orderedStopIds) ? body.orderedStopIds : null;
      if (!orderedIds || orderedIds.length !== snapshot.stops.length) {
        return json({ error: 'orderedStopIds must include all stops.' }, 400);
      }
      await repo.reorderStops({ tripId: snapshot.trip.id, orderedStopIds: orderedIds, expectedVersion, actorName: caller.name });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
    }

    const stopMatch = subPath.match(/^\/stops\/([A-Za-z0-9_-]+)$/);
    if (stopMatch) {
      const stopId = stopMatch[1];
      const existing = snapshot.stops.find((s) => s.id === stopId);
      if (!existing) return json({ error: 'Stop not found.' }, 404);

      if (method === 'PATCH') {
        const merged = {
          name: body.name ?? existing.name,
          arrivalAt: body.arrivalAt ?? existing.arrivalAt,
          departureAt: body.departureAt ?? existing.departureAt,
          durationHours: body.durationHours ?? existing.durationHours,
          notes: body.notes ?? existing.notes,
          travelModeToNext: body.travelModeToNext ?? existing.travelModeToNext
        };
        const { error, value } = validateStopInput(merged);
        if (error) return json({ error }, 400);
        await repo.updateStop({
          tripId: snapshot.trip.id,
          stopId,
          patch: {
            ...value,
            detail:
              body.travelModeToNext && body.travelModeToNext !== existing.travelModeToNext
                ? `Changed travel mode from ${existing.name} to ${value.travelModeToNext}`
                : `Updated stop "${value.name}"`
          },
          expectedVersion,
          actorName: caller.name
        });
        return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
      }

      if (method === 'DELETE') {
        if (snapshot.stops.length <= 2) return json({ error: 'A trip route must keep at least origin and destination stops.' }, 400);
        await repo.deleteStop({ tripId: snapshot.trip.id, stopId, expectedVersion, actorName: caller.name });
        return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
      }
    }

    if (subPath === '/expenses' && method === 'POST') {
      if (snapshot.expenses.length >= LIMITS.MAX_EXPENSES) return json({ error: `Expense limit (${LIMITS.MAX_EXPENSES}) reached.` }, 400);
      const { error, value } = validateExpenseInput(body, snapshot.trip.baseCurrency);
      if (error) return json({ error }, 400);

      if (!snapshot.members.some((m) => m.id === value.paidBy)) {
        return json({ error: 'Selected payer is not a member of this trip.' }, 400);
      }
      if (value.stopId && !snapshot.stops.some((s) => s.id === value.stopId)) {
        return json({ error: 'Selected stop does not belong to this trip.' }, 400);
      }

      const splitResult = resolveExpenseSplits({
        amountMinor: value.amountMinor,
        splitType: value.splitType,
        expenseDate: value.expenseDate,
        adminOverride: value.adminOverride,
        callerIsAdmin: isTripAdmin(caller),
        participantIds: value.participantIds,
        exactSplits: value.exactSplits,
        shareSplits: value.shareSplits,
        members: snapshot.members,
        baseCurrency: snapshot.trip.baseCurrency
      });
      if (splitResult.error) return json({ error: splitResult.error }, 400);

      await repo.addExpense({
        tripId: snapshot.trip.id,
        expenseInput: value,
        splits: splitResult.splits,
        createdBy: caller.id,
        actorName: caller.name,
        expectedVersion
      });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false), 201);
    }

    const expMatch = subPath.match(/^\/expenses\/([A-Za-z0-9_-]+)$/);
    if (expMatch && method === 'DELETE') {
      const existing = snapshot.expenses.find((e) => e.id === expMatch[1]);
      if (!existing) return json({ error: 'Expense not found.' }, 404);
      if (!isTripAdmin(caller) && existing.createdBy !== caller.id && existing.paidBy !== caller.id) {
        return json({ error: 'Only a Trip Admin or the expense creator/payer can delete this expense.' }, 403);
      }
      await repo.deleteExpense({ tripId: snapshot.trip.id, expenseId: existing.id, expectedVersion, actorName: caller.name });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
    }

    // Collaborative Food, Stay, Activity & Checklist Planner routes
    if (subPath === '/planner' && method === 'POST') {
      if ((snapshot.plannerItems || []).length >= LIMITS.MAX_PLANNER_ITEMS) {
        return json({ error: `Planner item limit (${LIMITS.MAX_PLANNER_ITEMS}) reached.` }, 400);
      }
      const { error, value } = validatePlannerItemInput(body, snapshot.trip.baseCurrency);
      if (error) return json({ error }, 400);
      if (value.stopId && !snapshot.stops.some((s) => s.id === value.stopId)) {
        return json({ error: 'Selected stop does not belong to this trip.' }, 400);
      }
      await repo.addPlannerItem({
        tripId: snapshot.trip.id,
        itemInput: value,
        createdBy: caller.id,
        actorName: caller.name,
        expectedVersion
      });
      return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false), 201);
    }

    const itemMatch = subPath.match(/^\/planner\/([A-Za-z0-9_-]+)$/);
    if (itemMatch) {
      const existing = (snapshot.plannerItems || []).find((p) => p.id === itemMatch[1]);
      if (!existing) return json({ error: 'Planner item not found.' }, 404);

      if (method === 'PATCH') {
        const merged = {
          title: body.title ?? existing.title,
          kind: body.kind ?? existing.kind,
          status: body.status ?? existing.status,
          estimatedAmount: body.estimatedAmount ?? (existing.estimatedMinor / 100),
          stopId: body.stopId !== undefined ? body.stopId : existing.stopId,
          notes: body.notes ?? existing.notes
        };
        const { error, value } = validatePlannerItemInput(merged, snapshot.trip.baseCurrency);
        if (error) return json({ error }, 400);
        await repo.updatePlannerItem({
          tripId: snapshot.trip.id,
          itemId: existing.id,
          patch: {
            title: value.title,
            status: value.status,
            estimatedMinor: value.estimatedMinor,
            stopId: value.stopId,
            notes: value.notes,
            detail: `${value.title} → ${value.status}`
          },
          expectedVersion,
          actorName: caller.name
        });
        return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
      }

      if (method === 'DELETE') {
        await repo.deletePlannerItem({ tripId: snapshot.trip.id, itemId: existing.id, expectedVersion, actorName: caller.name });
        return json(await serializeSnapshot(await repo.getTripSnapshotByCode(joinCode), caller, false));
      }
    }

    return json({ error: 'Endpoint not found.' }, 404);
  } catch (err) {
    if (err instanceof ConflictError || err?.status === 409) {
      const latest = await repo.getTripSnapshotByCode(joinCode);
      return json(
        {
          error: err.message,
          conflict: true,
          latestVersion: latest?.trip.version ?? err.latestVersion,
          snapshot: latest ? await serializeSnapshot(latest, caller, false) : null
        },
        409
      );
    }
    return json({ error: err?.message || 'Internal server error.' }, 500);
  }
}
