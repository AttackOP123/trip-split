/**
 * Declarative trip sub-route tables and domain handlers (lifecycle, stops, expenses, planner, settlements).
 */

import { LIMITS, TRIP_STATUS } from '../shared/constants.js';
import { AppError } from '../shared/errors.js';
import {
  fromMinorUnits,
  validateExpenseInput,
  validatePlannerItemInput,
  validateSettlementPaymentInput,
  validateStopInput,
  validateUpdateTrip
} from '../shared/validation.js';
import { allocateMultiPayerSplits, resolveExpenseSplits } from '../shared/settlement.js';
import { isTripAdmin } from './auth.js';
import { handleMemberPatch } from './member-routes.js';
import { generateUniqueJoinCode } from './trip-collection-routes.js';

function assertTripStop(snapshot, stopId) {
  if (stopId && !snapshot.stops.some((s) => s.id === stopId)) {
    throw new AppError(400, 'Selected stop does not belong to this trip.');
  }
}

function validateAndResolveExpense(body, snapshot, caller) {
  const { error, value } = validateExpenseInput(body, snapshot.trip.baseCurrency);
  if (error) throw new AppError(400, error);
  if (!snapshot.members.some((m) => m.id === value.paidBy)) {
    throw new AppError(400, 'Selected payer is not a member of this trip.');
  }
  for (const p of value.payers || []) {
    if (!snapshot.members.some((m) => m.id === p.memberId)) {
      throw new AppError(400, 'One or more selected payers are not members of this trip.');
    }
  }
  assertTripStop(snapshot, value.stopId);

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
  if (splitResult.error) throw new AppError(400, splitResult.error);
  return { value, splits: splitResult.splits };
}

async function handleCloseTrip({ repo, snapshot, caller, expectedVersion }) {
  if (!isTripAdmin(caller)) throw new AppError(403, 'Only a Trip Admin can close the trip.');
  await repo.setTripStatus({ tripId: snapshot.trip.id, status: TRIP_STATUS.CLOSED, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

async function handleReopenTrip({ repo, snapshot, caller, expectedVersion }) {
  if (!isTripAdmin(caller)) throw new AppError(403, 'Only a Trip Admin can reopen the trip.');
  await repo.setTripStatus({ tripId: snapshot.trip.id, status: TRIP_STATUS.ACTIVE, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

async function handleInviteToggle({ repo, snapshot, body, caller, expectedVersion }) {
  if (!isTripAdmin(caller)) throw new AppError(403, 'Only a Trip Admin can pause or resume invites.');
  const inviteEnabled = typeof body.inviteEnabled === 'boolean' ? body.inviteEnabled : !snapshot.trip.inviteEnabled;
  await repo.setInviteEnabled({ tripId: snapshot.trip.id, inviteEnabled, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

async function handleRegenerateCode({ repo, snapshot, caller, expectedVersion }) {
  if (!isTripAdmin(caller)) throw new AppError(403, 'Only a Trip Admin can regenerate the join code.');
  const newJoinCode = await generateUniqueJoinCode(repo);
  await repo.regenerateJoinCode({ tripId: snapshot.trip.id, newJoinCode, expectedVersion, actorName: caller.name });
  return { status: 200, joinCode: newJoinCode };
}

async function handleUpdateTrip({ repo, snapshot, body, caller, expectedVersion }) {
  if (!isTripAdmin(caller)) throw new AppError(403, 'Only a Trip Admin can update trip settings.');
  const merged = {
    name: body.name ?? snapshot.trip.name,
    startDate: body.startDate ?? snapshot.trip.startDate,
    endDate: body.endDate ?? snapshot.trip.endDate,
    budget: body.budget !== undefined ? body.budget : fromMinorUnits(snapshot.trip.budgetMinor, snapshot.trip.baseCurrency)
  };
  const { error, value } = validateUpdateTrip(merged, snapshot.trip.baseCurrency);
  if (error) throw new AppError(400, error);
  await repo.updateTrip({
    tripId: snapshot.trip.id,
    patch: { ...value, detail: `Updated trip settings (${value.name})` },
    expectedVersion,
    actorName: caller.name
  });
  return { status: 200 };
}

async function handleAddStop({ repo, snapshot, body, caller, expectedVersion }) {
  if (snapshot.stops.length >= LIMITS.MAX_STOPS) throw new AppError(400, `Stop limit (${LIMITS.MAX_STOPS}) reached.`);
  const { error, value } = validateStopInput(body);
  if (error) throw new AppError(400, error);
  await repo.insertStop({ tripId: snapshot.trip.id, stopInput: value, createdBy: caller.id, actorName: caller.name, expectedVersion });
  return { status: 201 };
}

async function handleReorderStops({ repo, snapshot, body, caller, expectedVersion }) {
  const orderedIds = Array.isArray(body?.orderedStopIds) ? body.orderedStopIds : null;
  if (!orderedIds || orderedIds.length !== snapshot.stops.length) {
    throw new AppError(400, 'orderedStopIds must include all stops.');
  }
  await repo.reorderStops({ tripId: snapshot.trip.id, orderedStopIds: orderedIds, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

function findStopOrThrow(snapshot, stopId) {
  const existing = snapshot.stops.find((s) => s.id === stopId);
  if (!existing) throw new AppError(404, 'Stop not found.');
  return existing;
}

async function handleUpdateStop({ repo, snapshot, match, body, caller, expectedVersion }) {
  const existing = findStopOrThrow(snapshot, match[1]);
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
  if (error) throw new AppError(400, error);
  const detail = body.travelModeToNext && body.travelModeToNext !== existing.travelModeToNext
    ? `Changed travel mode from ${existing.name} to ${value.travelModeToNext}`
    : `Updated stop "${value.name}"`;
  await repo.updateStop({ tripId: snapshot.trip.id, stopId: existing.id, patch: { ...value, detail }, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

async function handleDeleteStop({ repo, snapshot, match, caller, expectedVersion }) {
  const existing = findStopOrThrow(snapshot, match[1]);
  if (snapshot.stops.length <= 2) throw new AppError(400, 'A trip route must keep at least origin and destination stops.');
  await repo.deleteStop({ tripId: snapshot.trip.id, stopId: existing.id, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

async function handleAddExpense({ repo, snapshot, body, caller, expectedVersion }) {
  const resolved = validateAndResolveExpense(body, snapshot, caller);
  const payerCount = resolved.value.payers?.length || 1;
  if (snapshot.expenses.length + payerCount > LIMITS.MAX_EXPENSES) {
    throw new AppError(400, `Expense limit (${LIMITS.MAX_EXPENSES}) reached.`);
  }
  if (payerCount > 1) {
    const memberById = new Map(snapshot.members.map((m) => [m.id, m]));
    const entries = allocateMultiPayerSplits(resolved.value.payers, resolved.splits).map((b) => ({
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
    await repo.addExpensesBatch({ tripId: snapshot.trip.id, entries, createdBy: caller.id, actorName: caller.name, expectedVersion });
  } else {
    await repo.addExpense({ tripId: snapshot.trip.id, expenseInput: resolved.value, splits: resolved.splits, createdBy: caller.id, actorName: caller.name, expectedVersion });
  }
  return { status: 201 };
}

function findExpenseAndCheckAuth(snapshot, expenseId, caller, actionWord) {
  const existing = snapshot.expenses.find((e) => e.id === expenseId);
  if (!existing) throw new AppError(404, 'Expense not found.');
  if (!isTripAdmin(caller) && existing.createdBy !== caller.id && existing.paidBy !== caller.id) {
    throw new AppError(403, `Only a Trip Admin or the expense creator/payer can ${actionWord} this expense.`);
  }
  return existing;
}

async function handleUpdateExpense({ repo, snapshot, match, body, caller, expectedVersion }) {
  const existing = findExpenseAndCheckAuth(snapshot, match[1], caller, 'edit');
  const resolved = validateAndResolveExpense(body, snapshot, caller);
  await repo.updateExpense({ tripId: snapshot.trip.id, expenseId: existing.id, expenseInput: resolved.value, splits: resolved.splits, actorName: caller.name, expectedVersion });
  return { status: 200 };
}

async function handleDeleteExpense({ repo, snapshot, match, caller, expectedVersion }) {
  const existing = findExpenseAndCheckAuth(snapshot, match[1], caller, 'delete');
  await repo.deleteExpense({ tripId: snapshot.trip.id, expenseId: existing.id, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

async function handleAddPlanner({ repo, snapshot, body, caller, expectedVersion }) {
  if ((snapshot.plannerItems || []).length >= LIMITS.MAX_PLANNER_ITEMS) {
    throw new AppError(400, `Planner item limit (${LIMITS.MAX_PLANNER_ITEMS}) reached.`);
  }
  const { error, value } = validatePlannerItemInput(body, snapshot.trip.baseCurrency);
  if (error) throw new AppError(400, error);
  assertTripStop(snapshot, value.stopId);
  await repo.addPlannerItem({ tripId: snapshot.trip.id, itemInput: value, createdBy: caller.id, actorName: caller.name, expectedVersion });
  return { status: 201 };
}

async function handleUpdatePlanner({ repo, snapshot, match, body, caller, expectedVersion }) {
  const existing = (snapshot.plannerItems || []).find((p) => p.id === match[1]);
  if (!existing) throw new AppError(404, 'Planner item not found.');
  const merged = {
    title: body.title ?? existing.title,
    kind: body.kind ?? existing.kind,
    status: body.status ?? existing.status,
    estimatedAmount: body.estimatedAmount ?? fromMinorUnits(existing.estimatedMinor, snapshot.trip.baseCurrency),
    stopId: body.stopId !== undefined ? body.stopId : existing.stopId,
    notes: body.notes ?? existing.notes
  };
  const { error, value } = validatePlannerItemInput(merged, snapshot.trip.baseCurrency);
  if (error) throw new AppError(400, error);
  assertTripStop(snapshot, value.stopId);
  await repo.updatePlannerItem({
    tripId: snapshot.trip.id,
    itemId: existing.id,
    patch: { ...value, detail: `${value.title} → ${value.status}` },
    expectedVersion,
    actorName: caller.name
  });
  return { status: 200 };
}

async function handleDeletePlanner({ repo, snapshot, match, caller, expectedVersion }) {
  const existing = (snapshot.plannerItems || []).find((p) => p.id === match[1]);
  if (!existing) throw new AppError(404, 'Planner item not found.');
  await repo.deletePlannerItem({ tripId: snapshot.trip.id, itemId: existing.id, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

async function handleRecordSettlement({ repo, snapshot, body, caller, expectedVersion }) {
  const { error, value } = validateSettlementPaymentInput(body, snapshot.trip.baseCurrency);
  if (error) throw new AppError(400, error);
  const fromMember = snapshot.members.find((m) => m.id === value.fromMemberId);
  const toMember = snapshot.members.find((m) => m.id === value.toMemberId);
  if (!fromMember || !toMember) throw new AppError(400, 'Both settlement members must belong to this trip.');
  if (!isTripAdmin(caller) && caller.id !== value.fromMemberId && caller.id !== value.toMemberId) {
    throw new AppError(403, 'You can only record settlement payments you are involved in, unless you are a Trip Admin.');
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

async function handleDeleteSettlement({ repo, snapshot, match, caller, expectedVersion }) {
  const existing = (snapshot.settlementPayments || []).find((p) => p.id === match[1]);
  if (!existing) throw new AppError(404, 'Settlement payment not found.');
  const allowed = isTripAdmin(caller) || existing.createdBy === caller.id || existing.fromMemberId === caller.id || existing.toMemberId === caller.id;
  if (!allowed) throw new AppError(403, 'Only an Admin or payment participant can revert this settlement record.');
  await repo.deleteSettlementPayment({ tripId: snapshot.trip.id, paymentId: existing.id, expectedVersion, actorName: caller.name });
  return { status: 200 };
}

export const TRIP_ROUTE_TABLE = [
  // Lifecycle
  { method: 'POST', pattern: /^\/close$/, handle: handleCloseTrip, closedOk: true },
  { method: 'POST', pattern: /^\/reopen$/, handle: handleReopenTrip, closedOk: true },
  { method: 'POST', pattern: /^\/invite-toggle$/, handle: handleInviteToggle },
  { method: 'POST', pattern: /^\/regenerate-code$/, handle: handleRegenerateCode },
  { method: 'PATCH', pattern: /^$/, handle: handleUpdateTrip },
  // Members
  { method: 'PATCH', pattern: /^\/members\/([A-Za-z0-9_-]+)$/, handle: handleMemberPatch },
  // Stops
  { method: 'POST', pattern: /^\/stops$/, handle: handleAddStop, editsContent: true },
  { method: 'POST', pattern: /^\/stops\/reorder$/, handle: handleReorderStops, editsContent: true },
  { method: 'PATCH', pattern: /^\/stops\/([A-Za-z0-9_-]+)$/, handle: handleUpdateStop, editsContent: true },
  { method: 'DELETE', pattern: /^\/stops\/([A-Za-z0-9_-]+)$/, handle: handleDeleteStop, editsContent: true },
  // Expenses
  { method: 'POST', pattern: /^\/expenses$/, handle: handleAddExpense, editsContent: true },
  { method: 'PATCH', pattern: /^\/expenses\/([A-Za-z0-9_-]+)$/, handle: handleUpdateExpense, editsContent: true },
  { method: 'DELETE', pattern: /^\/expenses\/([A-Za-z0-9_-]+)$/, handle: handleDeleteExpense, editsContent: true },
  // Planner
  { method: 'POST', pattern: /^\/planner$/, handle: handleAddPlanner, editsContent: true },
  { method: 'PATCH', pattern: /^\/planner\/([A-Za-z0-9_-]+)$/, handle: handleUpdatePlanner, editsContent: true },
  { method: 'DELETE', pattern: /^\/planner\/([A-Za-z0-9_-]+)$/, handle: handleDeletePlanner, editsContent: true },
  // Settlements
  { method: 'POST', pattern: /^\/settlements$/, handle: handleRecordSettlement, closedOk: true },
  { method: 'DELETE', pattern: /^\/settlements\/([A-Za-z0-9_-]+)$/, handle: handleDeleteSettlement, closedOk: true }
];
