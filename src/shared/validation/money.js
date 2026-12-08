/**
 * Deterministic currency lookup, minor-unit conversion, exchange conversion, and formatting.
 */

import { CURRENCIES, LIMITS } from '../constants.js';

/**
 * Returns currency metadata for a code, defaulting to `INR`.
 * @param {string} [code='INR']
 * @returns {object}
 */
export function getCurrencyInfo(code = 'INR') {
  const upper = typeof code === 'string' ? code.toUpperCase() : 'INR';
  return CURRENCIES[upper] || CURRENCIES.INR;
}

/**
 * Converts a major currency input into exact integer minor units without IEEE-754 float drift.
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
 * Converts an integer minor amount from one currency to another across minor factors.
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

/**
 * Returns default approximate conversion rate between two supported currencies.
 * @param {string} fromCode
 * @param {string} toCode
 * @returns {number}
 */
export function getDefaultExchangeRate(fromCode, toCode) {
  const from = getCurrencyInfo(fromCode);
  const to = getCurrencyInfo(toCode);
  if (from.code === to.code) return 1;
  return Number((from.rateToInr / to.rateToInr).toFixed(4));
}
