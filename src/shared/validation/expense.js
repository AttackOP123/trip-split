/**
 * Expense input validator covering tax/tip basis points, currency conversion, payers, and sections.
 */

import { CURRENCIES, EXPENSE_CATEGORIES, LIMITS, SECTION_MODES, SPLIT_TYPES } from '../constants.js';
import { convertToBaseMinor, getDefaultExchangeRate, toMinorUnits } from './money.js';
import { cleanNotes, cleanText, hasReadableChars, normalizeDateInput } from './text.js';

const BASIS_POINTS_SCALE = 10000;
const MAX_EXCHANGE_RATE = 10000;

function computeTaxAndCurrency(input, originalCurrency, baseCurrency) {
  const baseSubtotalMinor = toMinorUnits(input?.amount, originalCurrency);
  if (baseSubtotalMinor === null || baseSubtotalMinor <= 0) {
    return { error: 'Expense amount must be greater than zero (max 2 decimals).' };
  }
  const taxPercent = input?.taxPercent !== undefined && input?.taxPercent !== '' ? Number(input.taxPercent) : 0;
  const tipPercent = input?.tipPercent !== undefined && input?.tipPercent !== '' ? Number(input.tipPercent) : 0;
  if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) {
    return { error: 'Tax percentage must be between 0 and 100.' };
  }
  if (!Number.isFinite(tipPercent) || tipPercent < 0 || tipPercent > 100) {
    return { error: 'Tip percentage must be between 0 and 100.' };
  }

  const basisPoints = Math.round((taxPercent + tipPercent) * 100);
  const originalAmountMinor = Math.round((baseSubtotalMinor * (BASIS_POINTS_SCALE + basisPoints)) / BASIS_POINTS_SCALE);
  if (!Number.isSafeInteger(originalAmountMinor) || originalAmountMinor <= 0) {
    return { error: 'Calculated expense total must be positive.' };
  }

  let exchangeRate = 1;
  let amountMinor = originalAmountMinor;
  if (originalCurrency !== baseCurrency) {
    const rawRate = Number(input?.exchangeRate ?? getDefaultExchangeRate(originalCurrency, baseCurrency));
    if (!Number.isFinite(rawRate) || rawRate <= 0 || rawRate > MAX_EXCHANGE_RATE) {
      return { error: 'Exchange rate must be a positive number up to 10,000.' };
    }
    exchangeRate = rawRate;
    amountMinor = convertToBaseMinor(originalAmountMinor, originalCurrency, baseCurrency, exchangeRate);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      return { error: 'Converted base amount must be greater than zero.' };
    }
  }
  return { baseSubtotalMinor, originalAmountMinor, exchangeRate, amountMinor };
}

function allocateByWeight(weights, total) {
  const totalSub = weights.reduce((s, x) => s + x.pMinor, 0);
  let rem = total;
  return weights.map((x, idx) => {
    const val = idx === weights.length - 1 ? rem : Math.floor((total * x.pMinor) / totalSub);
    rem -= val;
    return val;
  });
}

function parsePayersList(rawPayers, originalCurrency, baseSubtotalMinor, amountMinor, originalAmountMinor) {
  if (!Array.isArray(rawPayers) || rawPayers.length === 0) return { payers: [] };
  const seen = new Set();
  const weights = [];
  let sum = 0;

  for (const p of rawPayers) {
    const memberId = cleanText(p?.memberId, 64);
    if (!memberId) return { error: 'Each payer entry requires a valid member.' };
    if (seen.has(memberId)) return { error: 'Duplicate member in payers list.' };
    seen.add(memberId);
    const pMinor = Number.isInteger(p?.amountMinor) ? p.amountMinor : toMinorUnits(p?.amount, originalCurrency);
    if (pMinor === null || pMinor <= 0) return { error: 'Each payer contribution must be greater than zero.' };
    sum += pMinor;
    weights.push({ memberId, pMinor });
  }
  if (sum !== baseSubtotalMinor) return { error: 'Sum of payer amounts must equal the expense subtotal.' };
  if (weights.length === 1) return { payers: [], singlePaidBy: weights[0].memberId };

  const baseShares = allocateByWeight(weights, amountMinor);
  const origShares = allocateByWeight(weights, originalAmountMinor);
  return {
    payers: weights.map((x, idx) => ({
      memberId: x.memberId,
      amountMinor: baseShares[idx],
      originalAmountMinor: origShares[idx]
    })),
    singlePaidBy: weights[0].memberId
  };
}

function parseBillSections(rawSections, originalCurrency, baseSubtotalMinor) {
  if (!Array.isArray(rawSections) || rawSections.length === 0 || rawSections.length > LIMITS.MAX_SECTIONS) {
    return { error: `Sectioned bills require 1 to ${LIMITS.MAX_SECTIONS} sections.` };
  }
  const allowedModes = new Set(Object.values(SECTION_MODES));
  const sections = [];
  let sectionSum = 0;

  for (let i = 0; i < rawSections.length; i++) {
    const rawSec = rawSections[i] || {};
    const label = cleanText(rawSec.label || '', 60);
    if (!label || !hasReadableChars(label)) {
      return { error: `Section ${i + 1} needs a readable title (e.g. Room, Food, Drinks).` };
    }
    const mode = allowedModes.has(rawSec.mode) ? rawSec.mode : SECTION_MODES.AUTO_EQUAL;
    const secMinor = Number.isInteger(rawSec.amountMinor)
      ? rawSec.amountMinor
      : toMinorUnits(rawSec.amount, originalCurrency);
    if (secMinor === null || secMinor <= 0) {
      return { error: `Section "${label}" amount must be greater than zero.` };
    }
    sectionSum += secMinor;
    sections.push({
      label,
      mode,
      amountMinor: secMinor,
      participantIds: Array.isArray(rawSec.participantIds) ? rawSec.participantIds : [],
      exactSplits: Array.isArray(rawSec.exactSplits) ? rawSec.exactSplits : [],
      shareSplits: Array.isArray(rawSec.shareSplits) ? rawSec.shareSplits : []
    });
  }
  if (sectionSum !== baseSubtotalMinor) return { error: 'Sum of section amounts must match the bill subtotal.' };
  return { sections };
}

function validateExpenseHeader(input, baseCurrency) {
  const title = cleanText(input?.title, 100);
  if (!title || title.length < 2 || !hasReadableChars(title)) {
    return { error: 'Expense title must be at least 2 readable characters.' };
  }
  const category = EXPENSE_CATEGORIES[input?.category] ? input.category : null;
  if (!category) return { error: 'Valid expense category is required.' };
  const expenseDate = normalizeDateInput(input?.expenseDate);
  if (!expenseDate) return { error: 'Valid calendar expense date is required.' };
  const originalCurrency = CURRENCIES[String(input?.originalCurrency || baseCurrency).toUpperCase()]?.code;
  if (!originalCurrency) return { error: 'Unsupported currency selected.' };
  return { title, category, expenseDate, originalCurrency };
}

/**
 * Validates an expense payload including multi-currency conversion, tax/tip, payers, and sections.
 * @param {Record<string, unknown>} input
 * @param {string} [baseCurrency='INR']
 * @returns {{ value?: object, error?: string }}
 */
export function validateExpenseInput(input, baseCurrency = 'INR') {
  const header = validateExpenseHeader(input, baseCurrency);
  if (header.error) return { error: header.error };

  const amounts = computeTaxAndCurrency(input, header.originalCurrency, baseCurrency);
  if (amounts.error) return { error: amounts.error };

  const payerRes = parsePayersList(input?.payers, header.originalCurrency, amounts.baseSubtotalMinor, amounts.amountMinor, amounts.originalAmountMinor);
  if (payerRes.error) return { error: payerRes.error };

  const paidBy = payerRes.singlePaidBy || cleanText(input?.paidBy, 64);
  if (!paidBy) return { error: 'Payer is required.' };

  const splitType = Object.values(SPLIT_TYPES).includes(input?.splitType) ? input.splitType : SPLIT_TYPES.EQUAL;
  let sections = [];
  if (splitType === SPLIT_TYPES.SECTIONS) {
    const secRes = parseBillSections(input?.sections, header.originalCurrency, amounts.baseSubtotalMinor);
    if (secRes.error) return { error: secRes.error };
    sections = secRes.sections;
  }

  return {
    value: {
      ...header,
      originalAmountMinor: amounts.originalAmountMinor,
      exchangeRate: amounts.exchangeRate,
      amountMinor: amounts.amountMinor,
      paidBy,
      payers: payerRes.payers,
      splitType,
      isFixedCost: Boolean(input?.isFixedCost),
      adminOverride: Boolean(input?.adminOverride),
      stopId: cleanText(input?.stopId || '', 64) || null,
      venueName: cleanText(input?.venueName || '', 100),
      sections,
      notes: cleanNotes(input?.notes || ''),
      participantIds: Array.isArray(input?.participantIds) ? input.participantIds : [],
      exactSplits: Array.isArray(input?.exactSplits) ? input.exactSplits : [],
      shareSplits: Array.isArray(input?.shareSplits) ? input.shareSplits : []
    }
  };
}
