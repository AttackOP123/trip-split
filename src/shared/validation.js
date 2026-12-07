/**
 * Strict deterministic validation and currency minor-unit conversion helpers.
 * Rejects malformed calendar dates, control characters, non-finite numbers, and invalid splits.
 */

import {
  CURRENCIES,
  EXPENSE_CATEGORIES,
  LIMITS,
  MEMBER_ROLES,
  PLANNER_KINDS,
  PLANNER_STATUSES,
  SPLIT_TYPES,
  TRAVEL_MODES
} from './constants.js';

/**
 * Strips ASCII control characters and normalizes whitespace.
 * @param {unknown} value
 * @param {number} maxLen
 * @returns {string}
 */
export function cleanText(value, maxLen = LIMITS.MAX_TEXT) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Normalizes multi-line notes safely while stripping control characters.
 * @param {unknown} value
 * @param {number} maxLen
 * @returns {string}
 */
export function cleanNotes(value, maxLen = LIMITS.MAX_NOTES) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

/**
 * Ensures text contains at least one letter or digit (rejects punctuation-only strings like "---").
 * @param {string} str
 */
export function hasReadableChars(str) {
  return /[\p{L}\p{N}]/u.test(str);
}

/**
 * Validates a join code format (3-16 uppercase alphanumeric, hyphen, underscore).
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeJoinCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,16}$/.test(code)) return null;
  return code;
}

/**
 * Validates UPI ID format when provided.
 * @param {unknown} value
 * @returns {string|null}
 */
export function validateUpiId(value) {
  const cleaned = cleanText(value || '', 80);
  if (!cleaned) return '';
  if (!/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Validates an ISO date or datetime string strictly (no calendar rollover like Feb 30).
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeDateInput(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/
  );
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (year < 2000 || year > 2100) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return trimmed;
}

export function getCurrencyInfo(code) {
  const upper = typeof code === 'string' ? code.toUpperCase() : 'INR';
  return CURRENCIES[upper] || CURRENCIES.INR;
}

/**
 * Converts a major currency input into exact integer minor units without IEEE-754 float drift.
 * Rejects negative numbers, NaN, Infinity, scientific notation, and excess precision.
 */
export function toMinorUnits(amountMajor, currencyCode = 'INR') {
  const { minorFactor } = getCurrencyInfo(currencyCode);
  const decimals = minorFactor === 1 ? 0 : 2;
  const raw = typeof amountMajor === 'number'
    ? (Number.isFinite(amountMajor) ? amountMajor.toFixed(decimals) : '')
    : (typeof amountMajor === 'string' ? amountMajor.trim() : '');

  if (!/^\d+(\.\d+)?$/.test(raw)) return null;
  const [wholeStr, fracStr = ''] = raw.split('.');
  if (fracStr.length > decimals && Number(fracStr.slice(decimals)) !== 0) {
    return null;
  }
  const whole = Number(wholeStr);
  const paddedFrac = (fracStr + '0'.repeat(decimals)).slice(0, decimals);
  const frac = decimals === 0 ? 0 : Number(paddedFrac);
  const minor = whole * minorFactor + frac;
  if (!Number.isSafeInteger(minor) || minor < 0 || whole > LIMITS.MAX_AMOUNT_MAJOR) {
    return null;
  }
  return minor;
}

/**
 * Converts an integer minor amount from one currency to another accurately across minor factors.
 */
export function convertToBaseMinor(originalMinor, fromCode, toCode, rate) {
  if (fromCode === toCode) return originalMinor;
  const origFactor = getCurrencyInfo(fromCode).minorFactor;
  const baseFactor = getCurrencyInfo(toCode).minorFactor;
  return Math.round((originalMinor / origFactor) * rate * baseFactor);
}

export function fromMinorUnits(minor, currencyCode = 'INR') {
  const { minorFactor } = getCurrencyInfo(currencyCode);
  return minor / minorFactor;
}

export function formatCurrency(minor, currencyCode = 'INR') {
  const info = getCurrencyInfo(currencyCode);
  const sign = minor < 0 ? '-' : '';
  const absMinor = Math.abs(Math.round(minor));
  const major = absMinor / info.minorFactor;
  const decimals = info.minorFactor === 1 ? 0 : 2;
  const locale = info.code === 'INR' ? 'en-IN' : 'en-US';
  const formatted = major.toLocaleString(locale, {
    minimumFractionDigits: absMinor % info.minorFactor === 0 ? 0 : decimals,
    maximumFractionDigits: decimals
  });
  return `${sign}${info.symbol}${formatted}`;
}

export function getDefaultExchangeRate(fromCode, toCode) {
  const from = getCurrencyInfo(fromCode);
  const to = getCurrencyInfo(toCode);
  if (from.code === to.code) return 1;
  return Number((from.rateToInr / to.rateToInr).toFixed(4));
}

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
  if (endDate.slice(0, 10) < startDate.slice(0, 10)) {
    return { error: 'End date cannot be earlier than start date.' };
  }
  if (!baseCurrency) return { error: 'Unsupported base currency.' };
  if (budgetMinor === null) return { error: 'Budget must be a valid non-negative amount (up to 2 decimals).' };

  const initialMode = TRAVEL_MODES[input?.initialMode] ? input.initialMode : 'car';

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

export function validateStopInput(input) {
  const name = cleanText(input?.name, 80);
  if (!name || !hasReadableChars(name)) return { error: 'Valid stop name is required.' };

  const arrivalAt = input?.arrivalAt ? normalizeDateInput(input.arrivalAt) : '';
  const departureAt = input?.departureAt ? normalizeDateInput(input.departureAt) : '';
  if (input?.arrivalAt && !arrivalAt) return { error: 'Invalid arrival date/time.' };
  if (input?.departureAt && !departureAt) return { error: 'Invalid departure date/time.' };
  if (arrivalAt && departureAt && departureAt < arrivalAt) {
    return { error: 'Departure cannot be earlier than arrival.' };
  }

  let durationHours = Number(input?.durationHours ?? 0);
  if (!Number.isFinite(durationHours) || durationHours < 0 || durationHours > 720) {
    return { error: 'Duration of stay must be between 0 and 720 hours.' };
  }
  if (durationHours === 0 && arrivalAt && departureAt) {
    const ms = new Date(departureAt).getTime() - new Date(arrivalAt).getTime();
    if (ms > 0) durationHours = Math.round((ms / 3600000) * 10) / 10;
  }

  const travelModeToNext = input?.travelModeToNext
    ? (TRAVEL_MODES[input.travelModeToNext] ? input.travelModeToNext : null)
    : '';
  if (travelModeToNext === null) {
    return { error: 'Invalid travel mode.' };
  }

  const notes = cleanNotes(input?.notes || '');
  const insertAt = Number.isInteger(input?.insertAt) ? input.insertAt : null;

  return {
    value: { name, arrivalAt, departureAt, durationHours, notes, travelModeToNext, insertAt }
  };
}

export function validateExpenseInput(input, baseCurrency = 'INR') {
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

  const originalAmountMinor = Math.round(baseSubtotalMinor * (1 + (taxPercent + tipPercent) / 100));
  if (!Number.isSafeInteger(originalAmountMinor) || originalAmountMinor <= 0) {
    return { error: 'Calculated expense total must be positive.' };
  }

  let exchangeRate = 1;
  let amountMinor = originalAmountMinor;
  if (originalCurrency !== baseCurrency) {
    const rawRate = Number(input?.exchangeRate ?? getDefaultExchangeRate(originalCurrency, baseCurrency));
    if (!Number.isFinite(rawRate) || rawRate <= 0 || rawRate > 10000) {
      return { error: 'Exchange rate must be a positive number up to 10,000.' };
    }
    exchangeRate = rawRate;
    amountMinor = convertToBaseMinor(originalAmountMinor, originalCurrency, baseCurrency, exchangeRate);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      return { error: 'Converted base amount must be greater than zero.' };
    }
  }

  const paidBy = cleanText(input?.paidBy, 64);
  if (!paidBy) return { error: 'Payer is required.' };

  let splitType = SPLIT_TYPES.EQUAL;
  if (input?.splitType === SPLIT_TYPES.EXACT) splitType = SPLIT_TYPES.EXACT;
  else if (input?.splitType === SPLIT_TYPES.SHARES) splitType = SPLIT_TYPES.SHARES;

  const isFixedCost = Boolean(input?.isFixedCost);
  const adminOverride = Boolean(input?.adminOverride);
  const stopId = cleanText(input?.stopId || '', 64) || null;
  const notes = cleanNotes(input?.notes || '');

  return {
    value: {
      title,
      category,
      expenseDate,
      originalCurrency,
      originalAmountMinor,
      exchangeRate,
      amountMinor,
      paidBy,
      splitType,
      isFixedCost,
      adminOverride,
      stopId,
      notes,
      participantIds: Array.isArray(input?.participantIds) ? input.participantIds : [],
      exactSplits: Array.isArray(input?.exactSplits) ? input.exactSplits : [],
      shareSplits: Array.isArray(input?.shareSplits) ? input.shareSplits : []
    }
  };
}

export function validatePlannerItemInput(input, baseCurrency = 'INR') {
  const title = cleanText(input?.title, 100);
  if (!title || title.length < 2 || !hasReadableChars(title)) {
    return { error: 'Item title must be at least 2 readable characters.' };
  }
  const kind = PLANNER_KINDS[input?.kind] ? input.kind : null;
  if (!kind) return { error: 'Valid planner item type (food, stay, activity, checklist) is required.' };

  const statusValues = Object.values(PLANNER_STATUSES);
  const status = statusValues.includes(input?.status) ? input.status : PLANNER_STATUSES.PLANNED;
  const rawEst = input?.estimatedAmount === undefined || input?.estimatedAmount === null ? '' : String(input.estimatedAmount).trim();
  const estimatedMinor = rawEst === '' ? 0 : toMinorUnits(rawEst, baseCurrency);
  if (estimatedMinor === null) return { error: 'Estimated cost must be a valid non-negative amount.' };

  const stopId = cleanText(input?.stopId || '', 64) || null;
  const notes = cleanNotes(input?.notes || '');

  return {
    value: { title, kind, status, estimatedMinor, stopId, notes }
  };
}
