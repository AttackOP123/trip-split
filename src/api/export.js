/**
 * Safe CSV export builder with formula-injection neutralization and currency minor-factor accuracy.
 */

import { buildMemberDisplayMap, fromMinorUnits, getCurrencyInfo } from '../shared/validation.js';

function csvCell(val) {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function csvRow(cells) {
  return cells.map(csvCell).join(',');
}

function formatMinorCsv(minor, currencyCode) {
  const info = getCurrencyInfo(currencyCode);
  const decimals = info.minorFactor === 1 ? 0 : 2;
  return fromMinorUnits(minor, currencyCode).toFixed(decimals);
}

function formatExpenseCsvRow(exp, memberById, baseCurrency) {
  const splitSummary = exp.splits
    .map((s) => `${memberById.get(s.memberId) || s.memberId}:${formatMinorCsv(s.shareMinor, baseCurrency)}`)
    .join('; ');
  const details = [exp.venueName ? `Place: ${exp.venueName}` : null, splitSummary].filter(Boolean).join(' | ');
  return csvRow([
    'Expense', exp.expenseDate, exp.title, exp.category,
    formatMinorCsv(exp.amountMinor, baseCurrency), baseCurrency,
    memberById.get(exp.paidBy) || exp.paidBy, details
  ]);
}

function formatPaymentCsvRow(pay, memberById, baseCurrency) {
  return csvRow([
    'Settled Payment', pay.paidAt.slice(0, 10),
    `${memberById.get(pay.fromMemberId)} -> ${memberById.get(pay.toMemberId)}`, pay.method,
    formatMinorCsv(pay.amountMinor, baseCurrency), baseCurrency,
    memberById.get(pay.fromMemberId), pay.note || 'Recorded settlement payment'
  ]);
}

function formatTransferCsvRow(t, memberById, endDate, baseCurrency) {
  return csvRow([
    'Remaining Settlement', endDate,
    `${memberById.get(t.fromMemberId)} -> ${memberById.get(t.toMemberId)}`, 'transfer',
    formatMinorCsv(t.amountMinor, baseCurrency), baseCurrency,
    memberById.get(t.fromMemberId), `Pay ${memberById.get(t.toMemberId)}`
  ]);
}

/**
 * Builds a formula-injection-safe CSV export string for expenses, payments, and remaining transfers.
 * @param {object} snapshot
 * @param {object} analytics
 * @returns {string}
 */
export function buildCsvExport(snapshot, analytics) {
  const memberById = buildMemberDisplayMap(snapshot.members);
  const baseCurrency = snapshot.trip.baseCurrency;
  const lines = [
    csvRow(['Section', 'Date', 'Title / Member', 'Category / Role', 'Amount', 'Currency', 'Paid By / Net', 'Details']),
    ...snapshot.expenses.map((exp) => formatExpenseCsvRow(exp, memberById, baseCurrency)),
    ...(snapshot.settlementPayments || []).map((pay) => formatPaymentCsvRow(pay, memberById, baseCurrency)),
    ...analytics.transfers.map((t) => formatTransferCsvRow(t, memberById, snapshot.trip.endDate, baseCurrency))
  ];
  return lines.join('\r\n');
}
