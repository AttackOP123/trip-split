/**
 * Deterministic expense-splitting, late-joiner/early-leaver eligibility,
 * live balances, analytics, and minimal-transaction debt simplification engine.
 */

import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LIST, SECTION_MODES, SPLIT_TYPES } from './constants.js';
import { buildMemberDisplayMap, toMinorUnits } from './validation.js';

function parseTemporal(value) {
  const str = String(value || '').trim();
  const isDateOnly = str.length === 10;
  const day = str.slice(0, 10);
  const iso = isDateOnly
    ? `${day}T00:00:00Z`
    : (/[Zz]|[+-]\d{2}:\d{2}$/.test(str) ? str : `${str}Z`);
  const ms = new Date(iso).getTime();
  return { day, ms: Number.isNaN(ms) ? 0 : ms, isDateOnly };
}

/**
 * Determines whether a member was active at the expense timestamp.
 */
export function isMemberEligibleForExpense(member, expenseDate) {
  const exp = parseTemporal(expenseDate);
  const joined = parseTemporal(member.joinedAt);

  if (exp.isDateOnly || joined.isDateOnly) {
    if (joined.day > exp.day) return false;
  } else if (joined.ms > exp.ms) {
    return false;
  }

  if (member.leftAt) {
    const left = parseTemporal(member.leftAt);
    if (exp.isDateOnly || left.isDateOnly) {
      if (left.day < exp.day) return false;
    } else if (left.ms < exp.ms) {
      return false;
    }
  }

  return true;
}

/**
 * Exact equal split in integer minor units (sum === totalMinor).
 */
export function computeEqualSplits(totalMinor, participantIds) {
  const uniqueIds = [...new Set(participantIds)].filter(Boolean);
  if (uniqueIds.length === 0) {
    throw new Error('At least one participant is required for an expense split.');
  }
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) {
    throw new Error('Expense total must be a positive integer in minor units.');
  }

  const n = uniqueIds.length;
  const baseShare = Math.floor(totalMinor / n);
  const remainder = totalMinor % n;

  return uniqueIds.map((memberId, index) => ({
    memberId,
    shareMinor: baseShare + (index < remainder ? 1 : 0)
  }));
}

/**
 * Exact proportional share/weight split in integer minor units using BigInt scaling
 * and largest-remainder tie-breaking (sum === totalMinor always holds).
 * @param {number} totalMinor
 * @param {Array<{ memberId: string, shares: number }>} shareEntries
 * @returns {Array<{ memberId: string, shareMinor: number }>}
 */
export function computeWeightedSplits(totalMinor, shareEntries) {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) {
    throw new Error('Expense total must be a positive integer in minor units.');
  }
  if (!Array.isArray(shareEntries) || shareEntries.length === 0) {
    throw new Error('At least one participant with positive shares is required.');
  }
  const positive = shareEntries.filter((e) => e?.memberId && Number.isFinite(e.shares) && e.shares > 0);
  if (positive.length === 0) {
    throw new Error('Total shares must be greater than zero.');
  }

  const SCALE = 1_000_000;
  const scaled = positive.map((entry, idx) => ({
    memberId: entry.memberId,
    weight: BigInt(Math.max(1, Math.round(entry.shares * SCALE))),
    idx
  }));
  const totalWeight = scaled.reduce((sum, e) => sum + e.weight, 0n);
  const totalBig = BigInt(totalMinor);

  const floors = scaled.map((entry) => {
    const numer = totalBig * entry.weight;
    return {
      memberId: entry.memberId,
      shareMinor: Number(numer / totalWeight),
      rem: numer % totalWeight,
      idx: entry.idx
    };
  });

  const remainder = totalMinor - floors.reduce((s, f) => s + f.shareMinor, 0);
  const byRemainder = [...floors].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.idx - b.idx));
  for (let i = 0; i < remainder; i++) {
    byRemainder[i].shareMinor += 1;
  }

  return floors.map(({ memberId, shareMinor }) => ({ memberId, shareMinor }));
}

function labelFor(displayMap, member) {
  return displayMap?.get(member.id) || member.name;
}

function checkEligibility(members, expenseDate, adminOverride, callerIsAdmin, displayMap = null) {
  const outOfWindow = members.filter((m) => !isMemberEligibleForExpense(m, expenseDate));
  if (outOfWindow.length > 0) {
    if (!adminOverride) {
      const names = outOfWindow.map((m) => labelFor(displayMap, m)).join(', ');
      return {
        error: `${names} joined after or left before ${expenseDate.slice(0, 10)}. Enable Admin override to include them.`
      };
    }
    if (!callerIsAdmin) {
      return { error: 'Only a Trip Admin can override late-joiner or early-leaver eligibility.' };
    }
  }
  return { overrideSet: new Set(outOfWindow.map((m) => m.id)) };
}

function resolveExactEntries({ amountMinor, exactSplits, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin, currency }) {
  if (!Array.isArray(exactSplits) || exactSplits.length === 0) {
    return { error: 'Exact split requires per-person amounts.' };
  }
  const resolved = [];
  const seen = new Set();
  const overrideSet = new Set();
  let sumMinor = 0;

  for (const item of exactSplits) {
    const member = memberMap.get(item?.memberId);
    if (!member) return { error: 'Split includes an unknown member.' };
    if (seen.has(member.id)) return { error: 'Duplicate member in exact split.' };
    seen.add(member.id);

    const shareMinor = Number.isInteger(item.shareMinor)
      ? item.shareMinor
      : toMinorUnits(item.amount, currency);

    if (shareMinor === null || shareMinor < 0) {
      return { error: `Invalid split amount for ${labelFor(displayMap, member)}.` };
    }
    if (shareMinor === 0) continue;

    const check = checkEligibility([member], expenseDate, adminOverride, callerIsAdmin, displayMap);
    if (check.error) return { error: check.error };
    if (check.overrideSet.has(member.id)) overrideSet.add(member.id);

    sumMinor += shareMinor;
    resolved.push({
      memberId: member.id,
      shareMinor,
      isOverride: check.overrideSet.has(member.id) ? 1 : 0
    });
  }

  if (resolved.length === 0) return { error: 'At least one participant must have a non-zero share.' };
  if (sumMinor !== amountMinor) return { error: 'Exact split shares do not sum to the total amount.' };
  return { splits: resolved, overrideSet };
}

function resolveWeightedEntries({ amountMinor, shareSplits, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin }) {
  if (!Array.isArray(shareSplits) || shareSplits.length === 0) {
    return { error: 'Shares split requires share counts per selected participant.' };
  }
  const validEntries = [];
  const seen = new Set();
  for (const item of shareSplits) {
    const member = memberMap.get(item?.memberId);
    if (!member) return { error: 'Split includes an unknown member.' };
    if (seen.has(member.id)) return { error: 'Duplicate member in shares split.' };
    seen.add(member.id);
    const shares = Number(item.shares);
    if (!Number.isFinite(shares) || shares < 0 || shares > 100) {
      return { error: `Invalid share weight for ${labelFor(displayMap, member)} (must be 0 to 100).` };
    }
    if (shares === 0) continue;
    validEntries.push({ member, shares });
  }
  if (validEntries.length === 0) return { error: 'Select at least one participant with positive shares.' };
  const check = checkEligibility(validEntries.map((e) => e.member), expenseDate, adminOverride, callerIsAdmin, displayMap);
  if (check.error) return { error: check.error };

  const weighted = computeWeightedSplits(
    amountMinor,
    validEntries.map((e) => ({ memberId: e.member.id, shares: e.shares }))
  );
  return {
    splits: weighted.map((s) => ({
      memberId: s.memberId,
      shareMinor: s.shareMinor,
      isOverride: check.overrideSet.has(s.memberId) ? 1 : 0
    })),
    overrideSet: check.overrideSet
  };
}

function resolveEqualEntries({ amountMinor, participantIds, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin }) {
  const uniqueIds = [...new Set(participantIds)].filter((id) => memberMap.has(id));
  if (uniqueIds.length === 0) {
    return { error: 'Select at least one participant to split this expense.' };
  }
  const targetMembers = uniqueIds.map((id) => memberMap.get(id));
  const check = checkEligibility(targetMembers, expenseDate, adminOverride, callerIsAdmin, displayMap);
  if (check.error) return { error: check.error };

  const equalShares = computeEqualSplits(amountMinor, uniqueIds);
  return {
    splits: equalShares.map((s) => ({
      memberId: s.memberId,
      shareMinor: s.shareMinor,
      isOverride: check.overrideSet.has(s.memberId) ? 1 : 0
    })),
    overrideSet: check.overrideSet
  };
}

/**
 * Resolves and validates expense splits (equal, exact, shares, or multi-section) with late-joiner guards.
 */
export function resolveExpenseSplits({
  amountMinor,
  splitType,
  expenseDate,
  adminOverride,
  callerIsAdmin,
  participantIds,
  exactSplits,
  shareSplits,
  sections,
  members,
  baseCurrency,
  originalCurrency
}) {
  const memberMap = new Map(members.map((m) => [m.id, m]));
  const displayMap = buildMemberDisplayMap(members);

  if (splitType === SPLIT_TYPES.EXACT) {
    const res = resolveExactEntries({ amountMinor, exactSplits, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin, currency: baseCurrency });
    return res.error ? { error: res.error } : { splits: res.splits };
  }

  if (splitType === SPLIT_TYPES.SHARES) {
    const res = resolveWeightedEntries({ amountMinor, shareSplits, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin });
    return res.error ? { error: res.error } : { splits: res.splits };
  }

  if (splitType === SPLIT_TYPES.SECTIONS) {
    if (!Array.isArray(sections) || sections.length === 0) {
      return { error: 'Sectioned split requires at least one bill section.' };
    }
    const perMemberSubtotal = new Map();
    const allOverrides = new Set();
    const secCurrency = originalCurrency || baseCurrency;

    for (const sec of sections) {
      let secRes;
      if (sec.mode === SECTION_MODES.MANUAL_EXACT) {
        secRes = resolveExactEntries({
          amountMinor: sec.amountMinor,
          exactSplits: sec.exactSplits,
          memberMap,
          displayMap,
          expenseDate,
          adminOverride,
          callerIsAdmin,
          currency: secCurrency
        });
      } else if (sec.mode === SECTION_MODES.AUTO_SHARES) {
        secRes = resolveWeightedEntries({
          amountMinor: sec.amountMinor,
          shareSplits: sec.shareSplits,
          memberMap,
          displayMap,
          expenseDate,
          adminOverride,
          callerIsAdmin
        });
      } else {
        secRes = resolveEqualEntries({
          amountMinor: sec.amountMinor,
          participantIds: sec.participantIds,
          memberMap,
          displayMap,
          expenseDate,
          adminOverride,
          callerIsAdmin
        });
      }
      if (secRes.error) return { error: `Section "${sec.label}": ${secRes.error}` };
      for (const id of secRes.overrideSet) allOverrides.add(id);
      for (const sp of secRes.splits) {
        perMemberSubtotal.set(sp.memberId, (perMemberSubtotal.get(sp.memberId) || 0) + sp.shareMinor);
      }
    }

    const entries = [...perMemberSubtotal.entries()]
      .filter(([, minor]) => minor > 0)
      .map(([memberId, minor]) => ({ memberId, shares: minor }));
    if (entries.length === 0) return { error: 'At least one participant must have a positive share.' };

    const scaled = computeWeightedSplits(amountMinor, entries);
    return {
      splits: scaled.map((s) => ({
        memberId: s.memberId,
        shareMinor: s.shareMinor,
        isOverride: allOverrides.has(s.memberId) ? 1 : 0
      }))
    };
  }

  const res = resolveEqualEntries({ amountMinor, participantIds, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin });
  return res.error ? { error: res.error } : { splits: res.splits };
}

/**
 * Distributes a resolved expense's participant shares across multiple payers atomically
 * so every payer sub-expense sums to its paid amount AND every participant's total share
 * across sub-expenses equals their exact target share (zero float drift).
 * @param {Array<{ memberId: string, amountMinor: number, originalAmountMinor?: number }>} payerEntries
 * @param {Array<{ memberId: string, shareMinor: number, isOverride: number }>} targetSplits
 * @returns {Array<{ paidBy: string, amountMinor: number, originalAmountMinor: number, splits: Array<{ memberId: string, shareMinor: number, isOverride: number }> }>}
 */
export function allocateMultiPayerSplits(payerEntries, targetSplits) {
  const overrideMap = new Map(targetSplits.map((s) => [s.memberId, s.isOverride ? 1 : 0]));
  const remaining = new Map(targetSplits.map((s) => [s.memberId, s.shareMinor]));
  const out = [];

  for (let i = 0; i < payerEntries.length; i++) {
    const payer = payerEntries[i];
    const isLast = i === payerEntries.length - 1;
    let rowSplits;
    if (isLast) {
      rowSplits = [...remaining.entries()]
        .filter(([, share]) => share > 0)
        .map(([memberId, shareMinor]) => ({
          memberId,
          shareMinor,
          isOverride: overrideMap.get(memberId) || 0
        }));
    } else {
      const activeEntries = [...remaining.entries()]
        .filter(([, share]) => share > 0)
        .map(([memberId, share]) => ({ memberId, shares: share }));
      const allocated = computeWeightedSplits(payer.amountMinor, activeEntries);
      rowSplits = allocated.map((sp) => {
        remaining.set(sp.memberId, remaining.get(sp.memberId) - sp.shareMinor);
        return {
          memberId: sp.memberId,
          shareMinor: sp.shareMinor,
          isOverride: overrideMap.get(sp.memberId) || 0
        };
      });
    }

    out.push({
      paidBy: payer.memberId,
      amountMinor: payer.amountMinor,
      originalAmountMinor: payer.originalAmountMinor ?? payer.amountMinor,
      splits: rowSplits
    });
  }
  return out;
}

/**
 * Minimizes settlement transactions using exact-pair elimination (O(N log N)) + greedy min-cash-flow.
 * @param {Array<{ memberId: string, netMinor: number }>} balances
 * @returns {Array<{ fromMemberId: string, toMemberId: string, amountMinor: number }>}
 */
export function simplifyDebts(balances) {
  const creditors = [];
  const debtors = [];

  for (const b of balances) {
    if (b.netMinor > 0) creditors.push({ memberId: b.memberId, amount: b.netMinor });
    else if (b.netMinor < 0) debtors.push({ memberId: b.memberId, amount: -b.netMinor });
  }

  const sortDesc = (a, b) => (b.amount - a.amount) || a.memberId.localeCompare(b.memberId);
  creditors.sort(sortDesc);
  debtors.sort(sortDesc);

  const transfers = [];
  const creditorsByAmount = new Map();
  for (const c of creditors) {
    const bucket = creditorsByAmount.get(c.amount) || [];
    bucket.push(c);
    creditorsByAmount.set(c.amount, bucket);
  }

  for (const d of debtors) {
    if (d.amount === 0) continue;
    const bucket = creditorsByAmount.get(d.amount);
    if (bucket && bucket.length > 0) {
      const matchedCreditor = bucket.shift();
      transfers.push({
        fromMemberId: d.memberId,
        toMemberId: matchedCreditor.memberId,
        amountMinor: d.amount
      });
      d.amount = 0;
      matchedCreditor.amount = 0;
    }
  }

  let cIdx = 0;
  let dIdx = 0;
  const remCreditors = creditors.filter((c) => c.amount > 0).sort(sortDesc);
  const remDebtors = debtors.filter((d) => d.amount > 0).sort(sortDesc);

  while (cIdx < remCreditors.length && dIdx < remDebtors.length) {
    const creditor = remCreditors[cIdx];
    const debtor = remDebtors[dIdx];
    const transferMinor = Math.min(creditor.amount, debtor.amount);

    if (transferMinor > 0 && debtor.memberId !== creditor.memberId) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        amountMinor: transferMinor
      });
    }

    creditor.amount -= transferMinor;
    debtor.amount -= transferMinor;

    if (creditor.amount === 0) cIdx++;
    if (debtor.amount === 0) dIdx++;
  }

  return transfers;
}

/**
 * Counts irreducible pairwise debts before circular-debt simplification.
 * @param {Array<object>} expenses
 * @returns {number}
 */
function computeRawPairwiseCount(expenses) {
  const pairLedger = new Map();
  for (const exp of expenses) {
    for (const split of exp.splits || []) {
      if (split.memberId === exp.paidBy || split.shareMinor <= 0) continue;
      const forward = `${split.memberId}->${exp.paidBy}`;
      const reverse = `${exp.paidBy}->${split.memberId}`;
      if (pairLedger.has(reverse)) {
        const diff = pairLedger.get(reverse) - split.shareMinor;
        if (diff > 0) pairLedger.set(reverse, diff);
        else if (diff < 0) {
          pairLedger.delete(reverse);
          pairLedger.set(forward, -diff);
        } else {
          pairLedger.delete(reverse);
        }
      } else {
        pairLedger.set(forward, (pairLedger.get(forward) || 0) + split.shareMinor);
      }
    }
  }
  return pairLedger.size;
}

/**
 * Computes deterministic trip spend totals, member balances, minimized settlement transfers,
 * category/day/stop breakdowns, and budget utilization in integer minor units.
 * @param {object} trip
 * @param {Array<object>} members
 * @param {Array<object>} expenses
 * @param {Array<object>} [stops=[]]
 * @param {Array<object>} [settlementPayments=[]]
 * @returns {object}
 */
export function computeTripAnalytics(trip, members, expenses, stops = [], settlementPayments = []) {
  const displayMap = buildMemberDisplayMap(members);
  const memberStats = new Map();
  for (const m of members) {
    memberStats.set(m.id, {
      memberId: m.id,
      name: m.name,
      displayName: displayMap.get(m.id) || m.name,
      role: m.role,
      status: m.status,
      joinedAt: m.joinedAt,
      leftAt: m.leftAt || null,
      upiId: m.upiId || '',
      paidMinor: 0,
      consumedMinor: 0,
      settledPaidMinor: 0,
      settledReceivedMinor: 0,
      netMinor: 0,
      paidCount: 0
    });
  }

  const categoryTotals = new Map(
    EXPENSE_CATEGORY_LIST.map((c) => [c.id, { category: c.id, label: c.label, color: c.color, totalMinor: 0, count: 0 }])
  );
  const dayTotals = new Map();
  const stopTotals = new Map();
  let totalMinor = 0;

  for (const exp of expenses) {
    totalMinor += exp.amountMinor;

    const payerStat = memberStats.get(exp.paidBy);
    if (payerStat) {
      payerStat.paidMinor += exp.amountMinor;
      payerStat.paidCount += 1;
    }

    for (const split of exp.splits || []) {
      const partStat = memberStats.get(split.memberId);
      if (partStat) partStat.consumedMinor += split.shareMinor;
    }

    const catEntry = categoryTotals.get(exp.category) || categoryTotals.get('other');
    catEntry.totalMinor += exp.amountMinor;
    catEntry.count += 1;

    const dayKey = String(exp.expenseDate || '').slice(0, 10);
    const dayEntry = dayTotals.get(dayKey) || { date: dayKey, totalMinor: 0, count: 0 };
    dayEntry.totalMinor += exp.amountMinor;
    dayEntry.count += 1;
    dayTotals.set(dayKey, dayEntry);

    const stopKey = exp.stopId || 'unassigned';
    stopTotals.set(stopKey, (stopTotals.get(stopKey) || 0) + exp.amountMinor);
  }

  let totalSettledMinor = 0;
  for (const pay of settlementPayments || []) {
    const amount = Number(pay.amountMinor || 0);
    if (amount <= 0) continue;
    totalSettledMinor += amount;
    const fromStat = memberStats.get(pay.fromMemberId);
    const toStat = memberStats.get(pay.toMemberId);
    if (fromStat) fromStat.settledPaidMinor += amount;
    if (toStat) toStat.settledReceivedMinor += amount;
  }

  const memberBalances = [...memberStats.values()].map((m) => ({
    ...m,
    netMinor: m.paidMinor - m.consumedMinor + m.settledPaidMinor - m.settledReceivedMinor
  }));

  const transfers = simplifyDebts(memberBalances);
  const rawPairwiseCount = computeRawPairwiseCount(expenses);

  const categoryBreakdown = [...categoryTotals.values()]
    .map((c) => ({
      ...c,
      percent: totalMinor > 0 ? Math.round((c.totalMinor / totalMinor) * 1000) / 10 : 0
    }))
    .sort((a, b) => b.totalMinor - a.totalMinor);

  let cumulativeMinor = 0;
  const dayTrend = [...dayTotals.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      cumulativeMinor += d.totalMinor;
      return { ...d, cumulativeMinor };
    });

  const stopBreakdown = stops.map((s) => ({
    stopId: s.id,
    name: s.name,
    totalMinor: stopTotals.get(s.id) || 0
  }));
  if (stopTotals.has('unassigned')) {
    stopBreakdown.push({
      stopId: 'unassigned',
      name: 'General / Trip-wide',
      totalMinor: stopTotals.get('unassigned')
    });
  }

  const memberCountSafe = Math.max(1, members.length);
  const perPersonAverageMinor = Math.round(totalMinor / memberCountSafe);

  return {
    totalMinor,
    totalSettledMinor,
    settledCount: (settlementPayments || []).length,
    expenseCount: expenses.length,
    memberCount: members.length,
    perPersonAverageMinor,
    budgetMinor: trip?.budgetMinor || 0,
    budgetUsedPercent: trip?.budgetMinor > 0 ? Math.round((totalMinor / trip.budgetMinor) * 100) : 0,
    memberBalances,
    transfers,
    rawPairwiseCount,
    savedTransactions: Math.max(0, rawPairwiseCount - transfers.length),
    categoryBreakdown,
    dayTrend,
    stopBreakdown
  };
}

export { EXPENSE_CATEGORIES };
