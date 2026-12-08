/**
 * Trip creation, trip settings update, and member join validators.
 */

import { CURRENCIES, DEFAULT_TRAVEL_MODE, MEMBER_ROLES, TRAVEL_MODES } from '../constants.js';
import { toMinorUnits } from './money.js';
import { cleanText, hasReadableChars, normalizeDateInput, validateUpiId } from './text.js';

/**
 * Validates trip creation payload.
 * @param {Record<string, unknown>} input
 * @returns {{ value?: object, error?: string }}
 */
export function validateCreateTrip(input) {
  const name = cleanText(input?.name, 80);
  const origin = cleanText(input?.origin, 80);
  const destination = cleanText(input?.destination, 80);
  const adminName = cleanText(input?.adminName, 60);
  const startDate = normalizeDateInput(input?.startDate);
  const endDate = normalizeDateInput(input?.endDate);
  const baseCurrency = CURRENCIES[String(input?.baseCurrency || 'INR').toUpperCase()]?.code;
  const rawBudget = input?.budget === undefined || input?.budget === null ? '' : String(input.budget).trim();
  const budgetMinor = rawBudget === '' ? 0 : toMinorUnits(rawBudget, baseCurrency || 'INR');

  if (!name || name.length < 2 || !hasReadableChars(name)) return { error: 'Trip name must be at least 2 readable characters.' };
  if (!origin || !hasReadableChars(origin)) return { error: 'Valid origin city/place is required.' };
  if (!destination || !hasReadableChars(destination)) return { error: 'Valid destination city/place is required.' };
  if (!adminName || adminName.length < 2 || !hasReadableChars(adminName)) return { error: 'Trip Admin name must be at least 2 characters.' };
  if (!startDate || !endDate) return { error: 'Valid calendar start and end dates are required.' };
  if (endDate.slice(0, 10) < startDate.slice(0, 10)) return { error: 'End date cannot be earlier than start date.' };
  if (!baseCurrency) return { error: 'Unsupported base currency.' };
  if (budgetMinor === null) return { error: 'Budget must be a valid non-negative amount (up to 2 decimals).' };

  const initialMode = TRAVEL_MODES[input?.initialMode] ? input.initialMode : DEFAULT_TRAVEL_MODE;
  return {
    value: {
      name,
      origin,
      destination,
      adminName,
      startDate: startDate.slice(0, 10),
      endDate: endDate.slice(0, 10),
      baseCurrency,
      budgetMinor,
      initialMode
    }
  };
}

/**
 * Validates member join request payload.
 * @param {Record<string, unknown>} input
 * @returns {{ value?: object, error?: string }}
 */
export function validateJoinMember(input) {
  const name = cleanText(input?.name, 60);
  if (!name || name.length < 2 || !hasReadableChars(name)) {
    return { error: 'Member name must be at least 2 readable characters.' };
  }
  const joinedAt = input?.joinedAt ? normalizeDateInput(input.joinedAt) : new Date().toISOString();
  if (!joinedAt) return { error: 'Invalid join date/time.' };
  const role = input?.role === MEMBER_ROLES.ADMIN ? MEMBER_ROLES.ADMIN : MEMBER_ROLES.MEMBER;
  const upiId = validateUpiId(input?.upiId || '');
  if (upiId === null) return { error: 'Invalid UPI ID format (expected name@bank).' };
  return { value: { name, joinedAt, role, upiId } };
}

/**
 * Validates editable trip settings (`name`, `startDate`, `endDate`, `budgetMinor`).
 * @param {Record<string, unknown>} input
 * @param {string} [baseCurrency='INR']
 * @returns {{ value?: object, error?: string }}
 */
export function validateUpdateTrip(input, baseCurrency = 'INR') {
  const name = cleanText(input?.name, 80);
  if (!name || name.length < 2 || !hasReadableChars(name)) {
    return { error: 'Trip name must be at least 2 readable characters.' };
  }
  const startDate = normalizeDateInput(input?.startDate);
  const endDate = normalizeDateInput(input?.endDate);
  if (!startDate || !endDate) return { error: 'Valid calendar start and end dates are required.' };
  if (endDate.slice(0, 10) < startDate.slice(0, 10)) {
    return { error: 'End date cannot be earlier than start date.' };
  }
  const rawBudget = input?.budget === undefined || input?.budget === null ? '' : String(input.budget).trim();
  const budgetMinor = rawBudget === '' ? 0 : toMinorUnits(rawBudget, baseCurrency);
  if (budgetMinor === null) return { error: 'Budget must be a valid non-negative amount.' };
  return {
    value: {
      name,
      startDate: startDate.slice(0, 10),
      endDate: endDate.slice(0, 10),
      budgetMinor
    }
  };
}
