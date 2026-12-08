/**
 * Modular trip sub-route handlers (expenses, planner items, settlement payments, stops, members).
 */

import { LIMITS, MEMBER_ROLES, MEMBER_STATUS } from '../shared/constants.js';
import {
  fromMinorUnits,
  isTimestampAfter,
  normalizeDateInput,
  validateExpenseInput,
  validatePlannerItemInput,
  validateSettlementPaymentInput,
  validateStopInput,
  validateUpiId
} from '../shared/validation.js';
import { allocateMultiPayerSplits, resolveExpenseSplits } from '../shared/settlement.js';
import { isTripAdmin } from './auth.js';

function validateAndResolveExpense(body, snapshot, caller) {
  const { error, value } = validateExpenseInput(body, snapshot.trip.baseCurrency);
  if (error) return { error };
  if (!snapshot.members.some((m) => m.id === value.paidBy)) {
    return { error: 'Selected payer is not a member of this trip.' };
  }
  for (const p of value.payers || []) {
    if (!snapshot.members.some((m) => m.id === p.memberId)) {
      return { error: 'One or more selected payers are not members of this trip.' };
    }
  }
  if (value.stopId && !snapshot.stops.some((s) => s.id === value.stopId)) {
    return { error: 'Selected stop does not belong to this trip.' };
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
    sections: value.sections,
    members: snapshot.members,
    baseCurrency: snapshot.trip.baseCurrency,
    originalCurrency: value.originalCurrency
  });
  if (splitResult.error) return { error: splitResult.error };
  return { value, splits: splitResult.splits };
}

export async function handleMemberPatch({ repo, snapshot, memberId, body, caller, expectedVersion, json }) {
  const target = snapshot.members.find((m) => m.id === memberId);
  if (!target) return json({ error: 'Member not found.' }, 404);

  const isSelf = caller.id === target.id;
  const admin = isTripAdmin(caller);
  if (caller.status === MEMBER_STATUS.LEFT) {
    const onlyOwnUpi = isSelf && body.upiId !== undefined
      && body.joinedAt === undefined && body.role === undefined && body.status === undefined;
    if (!onlyOwnUpi) {
      return json({ error: 'Members who left the trip have read-only membership.' }, 403);
    }
  } else if (!admin && !isSelf) {
    return json({ error: 'Only a Trip Admin can manage other members.' }, 403);
  }

  const patch = {};
  const detailParts = [];
  let nextJoined = target.joinedAt;
  const activeAdmins = snapshot.members.filter((m) => m.role === MEMBER_ROLES.ADMIN && m.status === MEMBER_STATUS.ACTIVE);

  if (body.joinedAt !== undefined) {
    if (!admin) return json({ error: 'Only a Trip Admin can edit join dates.' }, 403);
    const joinedAt = normalizeDateInput(body.joinedAt);
    if (!joinedAt) return json({ error: 'Invalid join date/time.' }, 400);
    if (target.leftAt && isTimestampAfter(joinedAt, target.leftAt)) {
      return json({ error: 'Join date cannot be later than existing exit date.' }, 400);
    }
    nextJoined = joinedAt;
    patch.joinedAt = joinedAt;
    detailParts.push(`${target.name} join date -> ${joinedAt.slice(0, 10)}`);
  }

  if (body.role !== undefined) {
    if (!admin) return json({ error: 'Only a Trip Admin can change member roles.' }, 403);
    if (body.role !== MEMBER_ROLES.ADMIN && body.role !== MEMBER_ROLES.MEMBER) {
      return json({ error: 'Invalid role.' }, 400);
    }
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
      if (target.role === MEMBER_ROLES.ADMIN && target.status === MEMBER_STATUS.ACTIVE && activeAdmins.length <= 1) {
        return json({ error: 'Promote another member to Trip Admin before leaving.' }, 400);
      }
      const leftAt = body.leftAt ? normalizeDateInput(body.leftAt) : new Date().toISOString();
      if (!leftAt) return json({ error: 'Invalid exit date/time.' }, 400);
      if (isTimestampAfter(nextJoined, leftAt)) {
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
  return null;
}

export async function handleStopRoute({ repo, snapshot, subPath, method, body, caller, expectedVersion, json }) {
  if (caller.status === MEMBER_STATUS.LEFT) {
    return { response: json({ error: 'Members who left the trip have read-only access.' }, 403) };
  }
  if (subPath === '/stops' && method === 'POST') {
    if (snapshot.stops.length >= LIMITS.MAX_STOPS) return { response: json({ error: `Stop limit (${LIMITS.MAX_STOPS}) reached.` }, 400) };
    const { error, value } = validateStopInput(body);
    if (error) return { response: json({ error }, 400) };
    await repo.insertStop({ tripId: snapshot.trip.id, stopInput: value, createdBy: caller.id, actorName: caller.name, expectedVersion });
    return { status: 201 };
  }

  if (subPath === '/stops/reorder' && method === 'POST') {
    const orderedIds = Array.isArray(body?.orderedStopIds) ? body.orderedStopIds : null;
    if (!orderedIds || orderedIds.length !== snapshot.stops.length) {
      return { response: json({ error: 'orderedStopIds must include all stops.' }, 400) };
    }
    await repo.reorderStops({ tripId: snapshot.trip.id, orderedStopIds: orderedIds, expectedVersion, actorName: caller.name });
    return { status: 200 };
  }

  const stopMatch = subPath.match(/^\/stops\/([A-Za-z0-9_-]+)$/);
  if (!stopMatch) return null;

  const stopId = stopMatch[1];
  const existing = snapshot.stops.find((s) => s.id === stopId);
  if (!existing) return { response: json({ error: 'Stop not found.' }, 404) };

  if (method === 'PATCH') {
    const isLastStop = existing.position === snapshot.stops.length - 1;
    const merged = {
      name: body.name ?? existing.name,
      arrivalAt: body.arrivalAt ?? existing.arrivalAt,
      departureAt: body.departureAt ?? existing.departureAt,
      durationHours: body.durationHours ?? existing.durationHours,
      notes: body.notes ?? existing.notes,
      travelModeToNext: isLastStop ? '' : (body.travelModeToNext ?? existing.travelModeToNext)
    };
    const { error, value } = validateStopInput(merged);
    if (error) return { response: json({ error }, 400) };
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
    return { status: 200 };
  }

  if (method === 'DELETE') {
    if (snapshot.stops.length <= 2) {
      return { response: json({ error: 'A trip route must keep at least origin and destination stops.' }, 400) };
    }
    await repo.deleteStop({ tripId: snapshot.trip.id, stopId, expectedVersion, actorName: caller.name });
    return { status: 200 };
  }

  return null;
}

export async function handleExpenseRoute({ repo, snapshot, subPath, method, body, caller, expectedVersion, json }) {
  if (caller.status === MEMBER_STATUS.LEFT) {
    return { response: json({ error: 'Members who left the trip have read-only access.' }, 403) };
  }
  if (subPath === '/expenses' && method === 'POST') {
    const resolved = validateAndResolveExpense(body, snapshot, caller);
    if (resolved.error) return { response: json({ error: resolved.error }, 400) };
    const payerCount = resolved.value.payers?.length || 1;
    if (snapshot.expenses.length + payerCount > LIMITS.MAX_EXPENSES) {
      return { response: json({ error: `Expense limit (${LIMITS.MAX_EXPENSES}) reached.` }, 400) };
    }
    if (payerCount > 1) {
      const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
      const batches = allocateMultiPayerSplits(resolved.value.payers, resolved.splits);
      const entries = batches.map((b) => ({
        baseTitle: resolved.value.title,
        expenseInput: {
          ...resolved.value,
          title: `${resolved.value.title} (Paid by ${memberById.get(b.paidBy)?.name || 'Member'})`.slice(0, 100),
          paidBy: b.paidBy,
          amountMinor: b.amountMinor,
          originalAmountMinor: b.originalAmountMinor
        },
        splits: b.splits
      }));
      await repo.addExpensesBatch({
        tripId: snapshot.trip.id,
        entries,
        createdBy: caller.id,
        actorName: caller.name,
        expectedVersion
      });
    } else {
      await repo.addExpense({
        tripId: snapshot.trip.id,
        expenseInput: resolved.value,
        splits: resolved.splits,
        createdBy: caller.id,
        actorName: caller.name,
        expectedVersion
      });
    }
    return { status: 201 };
  }

  const expMatch = subPath.match(/^\/expenses\/([A-Za-z0-9_-]+)$/);
  if (!expMatch) return null;

  const existing = snapshot.expenses.find((e) => e.id === expMatch[1]);
  if (!existing) return { response: json({ error: 'Expense not found.' }, 404) };

  const canModify = isTripAdmin(caller) || existing.createdBy === caller.id || existing.paidBy === caller.id;

  if (method === 'PATCH') {
    if (!canModify) return { response: json({ error: 'Only a Trip Admin or the expense creator/payer can edit this expense.' }, 403) };
    const resolved = validateAndResolveExpense(body, snapshot, caller);
    if (resolved.error) return { response: json({ error: resolved.error }, 400) };
    await repo.updateExpense({
      tripId: snapshot.trip.id,
      expenseId: existing.id,
      expenseInput: resolved.value,
      splits: resolved.splits,
      actorName: caller.name,
      expectedVersion
    });
    return { status: 200 };
  }

  if (method === 'DELETE') {
    if (!canModify) return { response: json({ error: 'Only a Trip Admin or the expense creator/payer can delete this expense.' }, 403) };
    await repo.deleteExpense({ tripId: snapshot.trip.id, expenseId: existing.id, expectedVersion, actorName: caller.name });
    return { status: 200 };
  }

  return null;
}

export async function handlePlannerRoute({ repo, snapshot, subPath, method, body, caller, expectedVersion, json }) {
  if (caller.status === MEMBER_STATUS.LEFT) {
    return { response: json({ error: 'Members who left the trip have read-only access.' }, 403) };
  }
  if (subPath === '/planner' && method === 'POST') {
    if ((snapshot.plannerItems || []).length >= LIMITS.MAX_PLANNER_ITEMS) {
      return { response: json({ error: `Planner item limit (${LIMITS.MAX_PLANNER_ITEMS}) reached.` }, 400) };
    }
    const { error, value } = validatePlannerItemInput(body, snapshot.trip.baseCurrency);
    if (error) return { response: json({ error }, 400) };
    if (value.stopId && !snapshot.stops.some((s) => s.id === value.stopId)) {
      return { response: json({ error: 'Selected stop does not belong to this trip.' }, 400) };
    }
    await repo.addPlannerItem({ tripId: snapshot.trip.id, itemInput: value, createdBy: caller.id, actorName: caller.name, expectedVersion });
    return { status: 201 };
  }

  const itemMatch = subPath.match(/^\/planner\/([A-Za-z0-9_-]+)$/);
  if (!itemMatch) return null;

  const existing = (snapshot.plannerItems || []).find((p) => p.id === itemMatch[1]);
  if (!existing) return { response: json({ error: 'Planner item not found.' }, 404) };

  if (method === 'PATCH') {
    const merged = {
      title: body.title ?? existing.title,
      kind: body.kind ?? existing.kind,
      status: body.status ?? existing.status,
      estimatedAmount: body.estimatedAmount ?? fromMinorUnits(existing.estimatedMinor, snapshot.trip.baseCurrency),
      stopId: body.stopId !== undefined ? body.stopId : existing.stopId,
      notes: body.notes ?? existing.notes
    };
    const { error, value } = validatePlannerItemInput(merged, snapshot.trip.baseCurrency);
    if (error) return { response: json({ error }, 400) };
    if (value.stopId && !snapshot.stops.some((s) => s.id === value.stopId)) {
      return { response: json({ error: 'Selected stop does not belong to this trip.' }, 400) };
    }
    await repo.updatePlannerItem({
      tripId: snapshot.trip.id,
      itemId: existing.id,
      patch: {
        kind: value.kind,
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
    return { status: 200 };
  }

  if (method === 'DELETE') {
    await repo.deletePlannerItem({ tripId: snapshot.trip.id, itemId: existing.id, expectedVersion, actorName: caller.name });
    return { status: 200 };
  }

  return null;
}

export async function handleSettlementRoute({ repo, snapshot, subPath, method, body, caller, expectedVersion, json }) {
  if (subPath === '/settlements' && method === 'POST') {
    const { error, value } = validateSettlementPaymentInput(body, snapshot.trip.baseCurrency);
    if (error) return { response: json({ error }, 400) };
    const fromMember = snapshot.members.find((m) => m.id === value.fromMemberId);
    const toMember = snapshot.members.find((m) => m.id === value.toMemberId);
    if (!fromMember || !toMember) {
      return { response: json({ error: 'Both settlement members must belong to this trip.' }, 400) };
    }
    if (!isTripAdmin(caller) && caller.id !== value.fromMemberId && caller.id !== value.toMemberId) {
      return { response: json({ error: 'You can only record settlement payments you are involved in, unless you are a Trip Admin.' }, 403) };
    }
    await repo.addSettlementPayment({
      tripId: snapshot.trip.id,
      paymentInput: { ...value, detail: `${fromMember.name} paid ${toMember.name} (${value.method.toUpperCase()})` },
      createdBy: caller.id,
      actorName: caller.name,
      expectedVersion
    });
    return { status: 201 };
  }

  const payMatch = subPath.match(/^\/settlements\/([A-Za-z0-9_-]+)$/);
  if (payMatch && method === 'DELETE') {
    const existing = (snapshot.settlementPayments || []).find((p) => p.id === payMatch[1]);
    if (!existing) return { response: json({ error: 'Settlement payment not found.' }, 404) };
    const allowed = isTripAdmin(caller) || existing.createdBy === caller.id || existing.fromMemberId === caller.id || existing.toMemberId === caller.id;
    if (!allowed) return { response: json({ error: 'Only an Admin or payment participant can revert this settlement record.' }, 403) };
    await repo.deleteSettlementPayment({ tripId: snapshot.trip.id, paymentId: existing.id, expectedVersion, actorName: caller.name });
    return { status: 200 };
  }

  return null;
}
