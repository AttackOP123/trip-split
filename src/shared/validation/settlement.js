/**
 * Settlement payment recording input validator.
 */

import { toMinorUnits } from './money.js';
import { cleanText, normalizeDateInput } from './text.js';

const ALLOWED_PAYMENT_METHODS = new Set(['upi', 'cash', 'bank', 'card', 'other']);

/**
 * Validates a recorded settlement repayment payload.
 * @param {Record<string, unknown>} input
 * @param {string} [baseCurrency='INR']
 * @returns {{ value?: object, error?: string }}
 */
export function validateSettlementPaymentInput(input, baseCurrency = 'INR') {
  const fromMemberId = cleanText(input?.fromMemberId, 64);
  const toMemberId = cleanText(input?.toMemberId, 64);
  if (!fromMemberId || !toMemberId) return { error: 'Both payer and receiver are required.' };
  if (fromMemberId === toMemberId) return { error: 'Payer and receiver cannot be the same member.' };

  const amountMinor = toMinorUnits(input?.amount, baseCurrency);
  if (amountMinor === null || amountMinor <= 0) {
    return { error: 'Settlement amount must be greater than zero.' };
  }

  const rawMethod = cleanText(input?.method || 'upi', 24).toLowerCase();
  const method = ALLOWED_PAYMENT_METHODS.has(rawMethod) ? rawMethod : 'other';
  const note = cleanText(input?.note || '', 160);
  const paidAt = input?.paidAt ? normalizeDateInput(input.paidAt) : new Date().toISOString();
  if (!paidAt) return { error: 'Invalid payment date/time.' };

  return { value: { fromMemberId, toMemberId, amountMinor, method, note, paidAt } };
}
