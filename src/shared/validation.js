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
  SECTION_MODES,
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
 * Normalizes and validates a join code (strips spaces/hyphens, 4-16 uppercase chars).
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeJoinCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!/^[A-Z0-9_]{4,16}$/.test(code)) return null;
  return code;
}

/**
 * Formats an 8-character join code as XXXX-XXXX for readable display.
 * @param {string} code
 * @returns {string}
 */
export function formatJoinCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

/**
 * Produces unambiguous display names when multiple trip members share the same name
 * (e.g., "Aman (#1)", "Aman (#2)"), keeping unique names unchanged.
 * @param {Array<{ id: string, name: string }>} members
 * @returns {Map<string, string>}
 */
export function buildMemberDisplayMap(members) {
  const counts = new Map();
  for (const m of members || []) {
    const key = String(m.name || '').trim().toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const seen = new Map();
  const displayMap = new Map();
  for (const m of members || []) {
    const key = String(m.name || '').trim().toLowerCase();
    if (counts.get(key) > 1) {
      const idx = (seen.get(key) || 0) + 1;
      seen.set(key, idx);
      displayMap.set(m.id, `${m.name} (#${idx})`);
    } else {
      displayMap.set(m.id, m.name);
    }
  }
  return displayMap;
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return null;
  }
  return email;
}

export function validateRegisterUser(input) {
  const name = cleanText(input?.name, 60);
  if (!name || name.length < 2 || !hasReadableChars(name)) {
    return { error: 'Full name must be at least 2 readable characters.' };
  }
  const email = normalizeEmail(input?.email);
  if (!email) return { error: 'A valid email address is required.' };
  const password = typeof input?.password === 'string' ? input.password : '';
  if (password.length < 8 || password.length > 128) {
    return { error: 'Password must be between 8 and 128 characters.' };
  }
  const upiId = validateUpiId(input?.upiId || '');
  if (upiId === null) return { error: 'Invalid UPI ID format (expected name@bank).' };
  return { value: { name, email, password, upiId } };
}

export function validateLoginUser(input) {
  const email = normalizeEmail(input?.email);
  if (!email) return { error: 'Enter a valid email address.' };
  const password = typeof input?.password === 'string' ? input.password : '';
  if (!password) return { error: 'Password is required.' };
  return { value: { email, password } };
}

export function validateUpdateProfile(input) {
  const name = cleanText(input?.name, 60);
  if (!name || name.length < 2 || !hasReadableChars(name)) {
    return { error: 'Full name must be at least 2 readable characters.' };
  }
  const upiId = validateUpiId(input?.upiId || '');
  if (upiId === null) return { error: 'Invalid UPI ID format (expected name@bank).' };
  return { value: { name, upiId } };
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
 * Checks if an earlier ISO date/datetime occurs strictly after a later one (order violation).
 * Compares calendar day when either value is date-only (`YYYY-MM-DD`), otherwise UTC timestamps.
 * @param {string} earlierIso
 * @param {string} laterIso
 * @returns {boolean}
 */
export function isTimestampAfter(earlierIso, laterIso) {
  const a = String(earlierIso || '').trim();
  const b = String(laterIso || '').trim();
  if (!a || !b) return false;
  if (a.length === 10 || b.length === 10) return b.slice(0, 10) < a.slice(0, 10);
  const norm = (s) => (/[Zz]|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`);
  const ta = new Date(norm(a)).getTime();
  const tb = new Date(norm(b)).getTime();
  if (Number.isFinite(ta) && Number.isFinite(tb)) return tb < ta;
  return b.slice(0, 10) < a.slice(0, 10);
}

/**
 * Converts a major currency input into exact integer minor units without IEEE-754 float drift.
 * Rejects negative numbers, NaN, Infinity, scientific notation, and excess precision.
 * @param {number|string} amountMajor
 * @param {string} [currencyCode='INR']
 * @returns {number|null}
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
 * @param {number} originalMinor
 * @param {string} fromCode
 * @param {string} toCode
 * @param {number} rate
 * @returns {number}
 */
export function convertToBaseMinor(originalMinor, fromCode, toCode, rate) {
  if (fromCode === toCode) return originalMinor;
  const origFactor = getCurrencyInfo(fromCode).minorFactor;
  const baseFactor = getCurrencyInfo(toCode).minorFactor;
  return Math.round((originalMinor / origFactor) * rate * baseFactor);
}

/**
 * Converts integer minor units to major currency decimal value.
 * @param {number} minor
 * @param {string} [currencyCode='INR']
 * @returns {number}
 */
export function fromMinorUnits(minor, currencyCode = 'INR') {
  const { minorFactor } = getCurrencyInfo(currencyCode);
  return minor / minorFactor;
}

/**
 * Formats an integer minor amount with locale grouping and currency symbol.
 * @param {number} minor
 * @param {string} [currencyCode='INR']
 * @returns {string}
 */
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
  if (arrivalAt && departureAt && isTimestampAfter(arrivalAt, departureAt)) {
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

  const basisPoints = Math.round((taxPercent + tipPercent) * 100);
  const originalAmountMinor = Math.round((baseSubtotalMinor * (10000 + basisPoints)) / 10000);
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

  const rawPayers = Array.isArray(input?.payers) ? input.payers : [];
  let payers = [];
  if (rawPayers.length > 0) {
    const seenPayers = new Set();
    const payerWeights = [];
    let payerSubtotalSum = 0;
    for (const p of rawPayers) {
      const memberId = cleanText(p?.memberId, 64);
      if (!memberId) return { error: 'Each payer entry requires a valid member.' };
      if (seenPayers.has(memberId)) return { error: 'Duplicate member in payers list.' };
      seenPayers.add(memberId);
      const pMinor = Number.isInteger(p?.amountMinor)
        ? p.amountMinor
        : toMinorUnits(p?.amount, originalCurrency);
      if (pMinor === null || pMinor <= 0) {
        return { error: 'Each payer contribution must be greater than zero.' };
      }
      payerSubtotalSum += pMinor;
      payerWeights.push({ memberId, pMinor });
    }
    if (payerSubtotalSum !== baseSubtotalMinor) {
      return { error: 'Sum of payer amounts must equal the expense subtotal.' };
    }
    if (payerWeights.length === 1) {
      payers = [];
    } else {
      const alloc = (total) => {
        const totalSub = payerWeights.reduce((s, x) => s + x.pMinor, 0);
        let rem = total;
        const rows = payerWeights.map((x, idx) => {
          const val = idx === payerWeights.length - 1 ? rem : Math.floor((total * x.pMinor) / totalSub);
          rem -= val;
          return val;
        });
        return rows;
      };
      const baseShares = alloc(amountMinor);
      const origShares = alloc(originalAmountMinor);
      payers = payerWeights.map((x, idx) => ({
        memberId: x.memberId,
        amountMinor: baseShares[idx],
        originalAmountMinor: origShares[idx]
      }));
    }
  }

  const paidBy = payers.length > 0 ? payers[0].memberId : cleanText(input?.paidBy, 64);
  if (!paidBy) return { error: 'Payer is required.' };

  let splitType = SPLIT_TYPES.EQUAL;
  if (input?.splitType === SPLIT_TYPES.EXACT) splitType = SPLIT_TYPES.EXACT;
  else if (input?.splitType === SPLIT_TYPES.SHARES) splitType = SPLIT_TYPES.SHARES;
  else if (input?.splitType === SPLIT_TYPES.SECTIONS) splitType = SPLIT_TYPES.SECTIONS;

  const isFixedCost = Boolean(input?.isFixedCost);
  const adminOverride = Boolean(input?.adminOverride);
  const stopId = cleanText(input?.stopId || '', 64) || null;
  const venueName = cleanText(input?.venueName || '', 100);
  const notes = cleanNotes(input?.notes || '');

  let sections = [];
  if (splitType === SPLIT_TYPES.SECTIONS) {
    const rawSections = Array.isArray(input?.sections) ? input.sections : [];
    if (rawSections.length === 0 || rawSections.length > LIMITS.MAX_SECTIONS) {
      return { error: `Sectioned bills require 1 to ${LIMITS.MAX_SECTIONS} sections.` };
    }
    const allowedModes = new Set(Object.values(SECTION_MODES));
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
    if (sectionSum !== baseSubtotalMinor) {
      return { error: 'Sum of section amounts must match the bill subtotal.' };
    }
  }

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
      payers,
      splitType,
      isFixedCost,
      adminOverride,
      stopId,
      venueName,
      sections,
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

export function validateSettlementPaymentInput(input, baseCurrency = 'INR') {
  const fromMemberId = cleanText(input?.fromMemberId, 64);
  const toMemberId = cleanText(input?.toMemberId, 64);
  if (!fromMemberId || !toMemberId) return { error: 'Both payer and receiver are required.' };
  if (fromMemberId === toMemberId) return { error: 'Payer and receiver cannot be the same member.' };

  const amountMinor = toMinorUnits(input?.amount, baseCurrency);
  if (amountMinor === null || amountMinor <= 0) {
    return { error: 'Settlement amount must be greater than zero.' };
  }

  const allowedMethods = new Set(['upi', 'cash', 'bank', 'card', 'other']);
  const rawMethod = cleanText(input?.method || 'upi', 24).toLowerCase();
  const method = allowedMethods.has(rawMethod) ? rawMethod : 'other';
  const note = cleanText(input?.note || '', 160);
  const paidAt = input?.paidAt ? normalizeDateInput(input.paidAt) : new Date().toISOString();
  if (!paidAt) return { error: 'Invalid payment date/time.' };

  return { value: { fromMemberId, toMemberId, amountMinor, method, note, paidAt } };
}
