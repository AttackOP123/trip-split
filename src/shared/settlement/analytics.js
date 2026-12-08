/**
 * Deterministic trip spend analytics: member balances, category totals, daily trends, and stop breakdowns.
 */

import { EXPENSE_CATEGORY_LIST } from '../constants.js';
import { buildMemberDisplayMap } from '../validation.js';
import { computeRawPairwiseCount, simplifyDebts } from './simplify.js';

function initMemberStats(members, displayMap) {
  const memberStats = new Map();
  for (const m of members) {
    memberStats.set(m.id, {
      memberId: m.id, name: m.name, displayName: displayMap.get(m.id) || m.name,
      role: m.role, status: m.status, joinedAt: m.joinedAt, leftAt: m.leftAt || null, upiId: m.upiId || '',
      paidMinor: 0, consumedMinor: 0, settledPaidMinor: 0, settledReceivedMinor: 0, netMinor: 0, paidCount: 0
    });
  }
  return memberStats;
}

function accumulateExpenseTotals(expenses, memberStats) {
  const categoryTotals = new Map(
    EXPENSE_CATEGORY_LIST.map((c) => [c.id, { category: c.id, label: c.label, color: c.color, totalMinor: 0, count: 0 }])
  );
  const dayTotals = new Map();
  const stopTotals = new Map();
  let totalMinor = 0;

  for (const exp of expenses) {
    totalMinor += exp.amountMinor;
    const payerStat = memberStats.get(exp.paidBy);
    if (payerStat) { payerStat.paidMinor += exp.amountMinor; payerStat.paidCount += 1; }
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
  return { totalMinor, categoryTotals, dayTotals, stopTotals };
}

function applySettlementPayments(settlementPayments, memberStats) {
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
  return totalSettledMinor;
}

function computeCategoryBreakdown(categoryTotals, totalMinor) {
  return [...categoryTotals.values()]
    .map((c) => ({ ...c, percent: totalMinor > 0 ? Math.round((c.totalMinor / totalMinor) * 1000) / 10 : 0 }))
    .sort((a, b) => b.totalMinor - a.totalMinor);
}

function computeDailyTrend(dayTotals) {
  let cumulativeMinor = 0;
  return [...dayTotals.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      cumulativeMinor += d.totalMinor;
      return { ...d, cumulativeMinor };
    });
}

function computeStopBreakdown(stops, stopTotals) {
  const stopBreakdown = stops.map((s) => ({ stopId: s.id, name: s.name, totalMinor: stopTotals.get(s.id) || 0 }));
  if (stopTotals.has('unassigned')) {
    stopBreakdown.push({ stopId: 'unassigned', name: 'General / Trip-wide', totalMinor: stopTotals.get('unassigned') });
  }
  return stopBreakdown;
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
  const memberStats = initMemberStats(members, buildMemberDisplayMap(members));
  const { totalMinor, categoryTotals, dayTotals, stopTotals } = accumulateExpenseTotals(expenses, memberStats);
  const totalSettledMinor = applySettlementPayments(settlementPayments, memberStats);

  const memberBalances = [...memberStats.values()].map((m) => ({
    ...m,
    netMinor: m.paidMinor - m.consumedMinor + m.settledPaidMinor - m.settledReceivedMinor
  }));
  const transfers = simplifyDebts(memberBalances);
  const rawPairwiseCount = computeRawPairwiseCount(expenses);

  return {
    totalMinor,
    totalSettledMinor,
    settledCount: (settlementPayments || []).length,
    expenseCount: expenses.length,
    memberCount: members.length,
    perPersonAverageMinor: Math.round(totalMinor / Math.max(1, members.length)),
    budgetMinor: trip?.budgetMinor || 0,
    budgetUsedPercent: trip?.budgetMinor > 0 ? Math.round((totalMinor / trip.budgetMinor) * 100) : 0,
    memberBalances,
    transfers,
    rawPairwiseCount,
    savedTransactions: Math.max(0, rawPairwiseCount - transfers.length),
    categoryBreakdown: computeCategoryBreakdown(categoryTotals, totalMinor),
    dayTrend: computeDailyTrend(dayTotals),
    stopBreakdown: computeStopBreakdown(stops, stopTotals)
  };
}
