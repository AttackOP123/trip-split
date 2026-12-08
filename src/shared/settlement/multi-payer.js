/**
 * Atomic multi-payer split matrix allocation preserving per-payer and per-participant totals.
 */

import { computeWeightedSplits } from './splits.js';

/**
 * Distributes resolved participant shares across multiple payers so every payer sub-expense
 * sums to its paid amount AND every participant's total across sub-expenses equals their target share.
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
    let rowSplits;
    if (i === payerEntries.length - 1) {
      rowSplits = [...remaining.entries()]
        .filter(([, share]) => share > 0)
        .map(([memberId, shareMinor]) => ({ memberId, shareMinor, isOverride: overrideMap.get(memberId) || 0 }));
    } else {
      const active = [...remaining.entries()]
        .filter(([, share]) => share > 0)
        .map(([memberId, shares]) => ({ memberId, shares }));
      rowSplits = computeWeightedSplits(payer.amountMinor, active).map((sp) => {
        remaining.set(sp.memberId, remaining.get(sp.memberId) - sp.shareMinor);
        return { memberId: sp.memberId, shareMinor: sp.shareMinor, isOverride: overrideMap.get(sp.memberId) || 0 };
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
