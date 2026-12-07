/**
 * Safe CSV export builder with formula-injection neutralization and currency minor-factor accuracy.
 */

import { buildMemberDisplayMap, getCurrencyInfo, fromMinorUnits } from '../shared/validation.js';

function csvCell(val) {
  const raw = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatMinorCsv(minor, currencyCode) {
  const info = getCurrencyInfo(currencyCode);
  const decimals = info.minorFactor === 1 ? 0 : 2;
  return fromMinorUnits(minor, currencyCode).toFixed(decimals);
}

export function buildCsvExport(snapshot, analytics) {
  const memberById = buildMemberDisplayMap(snapshot.members);
  const baseCurrency = snapshot.trip.baseCurrency;
  const lines = [
    ['Section', 'Date', 'Title / Member', 'Category / Role', 'Amount', 'Currency', 'Paid By / Net', 'Details']
      .map(csvCell)
      .join(',')
  ];

  for (const exp of snapshot.expenses) {
    const splitSummary = exp.splits
      .map((s) => `${memberById.get(s.memberId) || s.memberId}:${formatMinorCsv(s.shareMinor, baseCurrency)}`)
      .join('; ');
    const details = [exp.venueName ? `Place: ${exp.venueName}` : null, splitSummary].filter(Boolean).join(' | ');
    lines.push(
      [
        'Expense',
        exp.expenseDate,
        exp.title,
        exp.category,
        formatMinorCsv(exp.amountMinor, baseCurrency),
        baseCurrency,
        memberById.get(exp.paidBy) || exp.paidBy,
        details
      ]
        .map(csvCell)
        .join(',')
    );
  }

  for (const pay of snapshot.settlementPayments || []) {
    lines.push(
      [
        'Settled Payment',
        pay.paidAt.slice(0, 10),
        `${memberById.get(pay.fromMemberId)} -> ${memberById.get(pay.toMemberId)}`,
        pay.method,
        formatMinorCsv(pay.amountMinor, baseCurrency),
        baseCurrency,
        memberById.get(pay.fromMemberId),
        pay.note || 'Recorded settlement payment'
      ]
        .map(csvCell)
        .join(',')
    );
  }

  for (const t of analytics.transfers) {
    lines.push(
      [
        'Remaining Settlement',
        snapshot.trip.endDate,
        `${memberById.get(t.fromMemberId)} -> ${memberById.get(t.toMemberId)}`,
        'transfer',
        formatMinorCsv(t.amountMinor, baseCurrency),
        baseCurrency,
        memberById.get(t.fromMemberId),
        `Pay ${memberById.get(t.toMemberId)}`
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return lines.join('\r\n');
}
