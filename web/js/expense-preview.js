/**
 * Live split calculation preview helpers for the expense form.
 */

import { SPLIT_TYPES } from '/shared/constants.js';
import { convertToBaseMinor, toMinorUnits, validateExpenseInput } from '/shared/validation.js';
import { computeEqualSplits, computeWeightedSplits, resolveExpenseSplits } from '/shared/settlement.js';
import { formatMoney } from './dom.js';

/**
 * Compute base-currency total minor units including tax, tip, and FX conversion.
 * @param {object} params
 * @returns {number|null}
 */
export function computeBaseAmountMinor({ amountValue, currency, baseCurrency, exchangeRate, taxValue, tipValue }) {
  const subtotalMinor = toMinorUnits(amountValue, currency);
  if (!subtotalMinor || subtotalMinor <= 0) return null;
  const tax = Number(taxValue || 0);
  const tip = Number(tipValue || 0);
  if (!Number.isFinite(tax) || tax < 0 || tax > 100 || !Number.isFinite(tip) || tip < 0 || tip > 100) return null;
  const basisPoints = Math.round((tax + tip) * 100);
  const origTotal = Math.round((subtotalMinor * (10000 + basisPoints)) / 10000);
  if (currency === baseCurrency) return origTotal;
  const rate = Number(exchangeRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return convertToBaseMinor(origTotal, currency, baseCurrency, rate);
}

function formatSharesLine(prefix, shares, memberById, baseCurrency) {
  const parts = shares.map((s) => {
    const member = memberById.get(s.memberId);
    return `${member?.displayName || member?.name || s.memberId}: ${formatMoney(s.shareMinor, baseCurrency)}`;
  });
  return `${prefix} ${parts.join(' · ')}`;
}

function computeSectionsPreview({ totalMinor, trip, members, memberById, isAdmin, adminOverride, values, sections }) {
  const check = validateExpenseInput({
    title: 'Preview',
    category: values.category,
    expenseDate: values.expenseDate,
    amount: values.amount,
    originalCurrency: values.currency,
    exchangeRate: Number(values.exchangeRate || 1),
    taxPercent: values.tax,
    tipPercent: values.tip,
    paidBy: values.paidBy,
    splitType: SPLIT_TYPES.SECTIONS,
    adminOverride: isAdmin && adminOverride,
    sections
  }, trip.baseCurrency);
  if (check.error) return check.error;

  const res = resolveExpenseSplits({
    amountMinor: check.value.amountMinor,
    splitType: SPLIT_TYPES.SECTIONS,
    expenseDate: check.value.expenseDate,
    adminOverride: check.value.adminOverride,
    callerIsAdmin: isAdmin,
    sections: check.value.sections,
    members,
    baseCurrency: trip.baseCurrency,
    originalCurrency: check.value.originalCurrency
  });
  if (res.error) return res.error;
  return formatSharesLine(`Combined Total ${formatMoney(totalMinor, trip.baseCurrency)} ·`, res.splits, memberById, trip.baseCurrency);
}

/**
 * Produce human-readable preview text for the current split breakdown state.
 * @param {object} ctx
 * @returns {string}
 */
export function buildExpensePreviewText(ctx) {
  const { totalMinor, splitType, trip, memberById, selectedIds, exactAmounts, shareWeights } = ctx;
  if (!totalMinor) {
    return splitType === SPLIT_TYPES.SECTIONS
      ? 'Enter positive amounts in your bill sections to preview per-person totals.'
      : 'Enter a positive amount to preview exact per-person shares.';
  }
  if (splitType === SPLIT_TYPES.SECTIONS) return computeSectionsPreview(ctx);

  if (splitType === SPLIT_TYPES.EQUAL) {
    const ids = [...selectedIds];
    if (ids.length === 0) return 'Select at least one eligible participant.';
    return formatSharesLine(`Total ${formatMoney(totalMinor, trip.baseCurrency)} ·`, computeEqualSplits(totalMinor, ids), memberById, trip.baseCurrency);
  }

  if (splitType === SPLIT_TYPES.SHARES) {
    const entries = [...selectedIds]
      .map((id) => ({ memberId: id, shares: Number(shareWeights.get(id) ?? 1) }))
      .filter((e) => Number.isFinite(e.shares) && e.shares > 0);
    if (entries.length === 0) return 'Assign positive shares to at least one participant.';
    return formatSharesLine(`Total ${formatMoney(totalMinor, trip.baseCurrency)} ·`, computeWeightedSplits(totalMinor, entries), memberById, trip.baseCurrency);
  }

  let sumMinor = 0;
  for (const id of selectedIds) sumMinor += toMinorUnits(exactAmounts.get(id) || '0', trip.baseCurrency) || 0;
  const diffMinor = totalMinor - sumMinor;
  if (diffMinor === 0) return `Balanced: ${formatMoney(sumMinor, trip.baseCurrency)} matches total.`;
  const delta = diffMinor > 0 ? `${formatMoney(diffMinor, trip.baseCurrency)} left` : `${formatMoney(-diffMinor, trip.baseCurrency)} over`;
  return `Sum: ${formatMoney(sumMinor, trip.baseCurrency)} (${delta}).`;
}
