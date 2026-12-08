/**
 * Deterministic minor-unit expense split calculation and validation (equal, weighted, exact, sectioned).
 */

import { SECTION_MODES, SPLIT_TYPES } from '../constants.js';
import { buildMemberDisplayMap, toMinorUnits } from '../validation.js';
import { checkEligibility } from './eligibility.js';

const WEIGHT_SCALE = 1_000_000;
const MAX_SHARE_WEIGHT = 100;

/**
 * Exact equal split in integer minor units (`sum === totalMinor`).
 * @param {number} totalMinor
 * @param {Array<string>} participantIds
 * @returns {Array<{ memberId: string, shareMinor: number }>}
 */
export function computeEqualSplits(totalMinor, participantIds) {
  const uniqueIds = [...new Set(participantIds)].filter(Boolean);
  if (uniqueIds.length === 0) throw new Error('At least one participant is required for an expense split.');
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
 * Exact proportional share/weight split in integer minor units via BigInt scaling and largest-remainder tie-breaking.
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
  if (positive.length === 0) throw new Error('Total shares must be greater than zero.');

  const scaled = positive.map((entry, idx) => ({
    memberId: entry.memberId,
    weight: BigInt(Math.max(1, Math.round(entry.shares * WEIGHT_SCALE))),
    idx
  }));
  const totalWeight = scaled.reduce((sum, e) => sum + e.weight, 0n);
  const totalBig = BigInt(totalMinor);
  const floors = scaled.map((entry) => {
    const numer = totalBig * entry.weight;
    return { memberId: entry.memberId, shareMinor: Number(numer / totalWeight), rem: numer % totalWeight, idx: entry.idx };
  });

  const remainder = totalMinor - floors.reduce((s, f) => s + f.shareMinor, 0);
  const byRemainder = [...floors].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.idx - b.idx));
  for (let i = 0; i < remainder; i++) byRemainder[i].shareMinor += 1;

  return floors.map(({ memberId, shareMinor }) => ({ memberId, shareMinor }));
}

function labelFor(displayMap, member) {
  return displayMap?.get(member.id) || member.name;
}

function resolveExactEntries({ amountMinor, exactSplits, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin, currency }) {
  if (!Array.isArray(exactSplits) || exactSplits.length === 0) return { error: 'Exact split requires per-person amounts.' };
  const resolved = [];
  const seen = new Set();
  const overrideSet = new Set();
  let sumMinor = 0;

  for (const item of exactSplits) {
    const member = memberMap.get(item?.memberId);
    if (!member) return { error: 'Split includes an unknown member.' };
    if (seen.has(member.id)) return { error: 'Duplicate member in exact split.' };
    seen.add(member.id);

    const shareMinor = Number.isInteger(item.shareMinor) ? item.shareMinor : toMinorUnits(item.amount, currency);
    if (shareMinor === null || shareMinor < 0) return { error: `Invalid split amount for ${labelFor(displayMap, member)}.` };
    if (shareMinor === 0) continue;

    const check = checkEligibility([member], expenseDate, adminOverride, callerIsAdmin, displayMap);
    if (check.error) return { error: check.error };
    if (check.overrideSet.has(member.id)) overrideSet.add(member.id);

    sumMinor += shareMinor;
    resolved.push({ memberId: member.id, shareMinor, isOverride: check.overrideSet.has(member.id) ? 1 : 0 });
  }

  if (resolved.length === 0) return { error: 'At least one participant must have a non-zero share.' };
  if (sumMinor !== amountMinor) return { error: 'Exact split shares do not sum to the total amount.' };
  return { splits: resolved, overrideSet };
}

function resolveWeightedEntries({ amountMinor, shareSplits, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin }) {
  if (!Array.isArray(shareSplits) || shareSplits.length === 0) return { error: 'Shares split requires share counts per selected participant.' };
  const validEntries = [];
  const seen = new Set();

  for (const item of shareSplits) {
    const member = memberMap.get(item?.memberId);
    if (!member) return { error: 'Split includes an unknown member.' };
    if (seen.has(member.id)) return { error: 'Duplicate member in shares split.' };
    seen.add(member.id);
    const shares = Number(item.shares);
    if (!Number.isFinite(shares) || shares < 0 || shares > MAX_SHARE_WEIGHT) {
      return { error: `Invalid share weight for ${labelFor(displayMap, member)} (must be 0 to ${MAX_SHARE_WEIGHT}).` };
    }
    if (shares > 0) validEntries.push({ member, shares });
  }

  if (validEntries.length === 0) return { error: 'Select at least one participant with positive shares.' };
  const check = checkEligibility(validEntries.map((e) => e.member), expenseDate, adminOverride, callerIsAdmin, displayMap);
  if (check.error) return { error: check.error };

  const weighted = computeWeightedSplits(amountMinor, validEntries.map((e) => ({ memberId: e.member.id, shares: e.shares })));
  return {
    splits: weighted.map((s) => ({ memberId: s.memberId, shareMinor: s.shareMinor, isOverride: check.overrideSet.has(s.memberId) ? 1 : 0 })),
    overrideSet: check.overrideSet
  };
}

function resolveEqualEntries({ amountMinor, participantIds, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin }) {
  const uniqueIds = [...new Set(participantIds)].filter((id) => memberMap.has(id));
  if (uniqueIds.length === 0) return { error: 'Select at least one participant to split this expense.' };
  const check = checkEligibility(uniqueIds.map((id) => memberMap.get(id)), expenseDate, adminOverride, callerIsAdmin, displayMap);
  if (check.error) return { error: check.error };

  const equalShares = computeEqualSplits(amountMinor, uniqueIds);
  return {
    splits: equalShares.map((s) => ({ memberId: s.memberId, shareMinor: s.shareMinor, isOverride: check.overrideSet.has(s.memberId) ? 1 : 0 })),
    overrideSet: check.overrideSet
  };
}

function resolveSectionedSplits({ amountMinor, sections, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin, secCurrency }) {
  if (!Array.isArray(sections) || sections.length === 0) return { error: 'Sectioned split requires at least one bill section.' };
  const perMemberSubtotal = new Map();
  const allOverrides = new Set();

  for (const sec of sections) {
    const sharedArgs = { amountMinor: sec.amountMinor, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin };
    const secRes = sec.mode === SECTION_MODES.MANUAL_EXACT
      ? resolveExactEntries({ ...sharedArgs, exactSplits: sec.exactSplits, currency: secCurrency })
      : sec.mode === SECTION_MODES.AUTO_SHARES
      ? resolveWeightedEntries({ ...sharedArgs, shareSplits: sec.shareSplits })
      : resolveEqualEntries({ ...sharedArgs, participantIds: sec.participantIds });

    if (secRes.error) return { error: `Section "${sec.label}": ${secRes.error}` };
    for (const id of secRes.overrideSet) allOverrides.add(id);
    for (const sp of secRes.splits) perMemberSubtotal.set(sp.memberId, (perMemberSubtotal.get(sp.memberId) || 0) + sp.shareMinor);
  }

  const entries = [...perMemberSubtotal.entries()].filter(([, m]) => m > 0).map(([memberId, shares]) => ({ memberId, shares }));
  if (entries.length === 0) return { error: 'At least one participant must have a positive share.' };
  const scaled = computeWeightedSplits(amountMinor, entries);
  return {
    splits: scaled.map((s) => ({ memberId: s.memberId, shareMinor: s.shareMinor, isOverride: allOverrides.has(s.memberId) ? 1 : 0 }))
  };
}

/**
 * Resolves and validates expense splits (`equal`, `exact`, `shares`, or `sections`) with late-joiner guards.
 * @param {object} params
 * @returns {{ splits?: Array<{ memberId: string, shareMinor: number, isOverride: number }>, error?: string }}
 */
export function resolveExpenseSplits({
  amountMinor, splitType, expenseDate, adminOverride, callerIsAdmin,
  participantIds, exactSplits, shareSplits, sections, members, baseCurrency, originalCurrency
}) {
  const memberMap = new Map(members.map((m) => [m.id, m]));
  const displayMap = buildMemberDisplayMap(members);
  const baseArgs = { amountMinor, memberMap, displayMap, expenseDate, adminOverride, callerIsAdmin };

  const res = splitType === SPLIT_TYPES.EXACT
    ? resolveExactEntries({ ...baseArgs, exactSplits, currency: baseCurrency })
    : splitType === SPLIT_TYPES.SHARES
    ? resolveWeightedEntries({ ...baseArgs, shareSplits })
    : splitType === SPLIT_TYPES.SECTIONS
    ? resolveSectionedSplits({ ...baseArgs, sections, secCurrency: originalCurrency || baseCurrency })
    : resolveEqualEntries({ ...baseArgs, participantIds });

  return res.error ? { error: res.error } : { splits: res.splits };
}
