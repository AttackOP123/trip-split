/**
 * User account registration, login, and profile update validators.
 */

import { cleanText, hasReadableChars, normalizeEmail, validateUpiId } from './text.js';

/**
 * Validates new user registration input.
 * @param {Record<string, unknown>} input
 * @returns {{ value?: { name: string, email: string, password: string, upiId: string }, error?: string }}
 */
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

/**
 * Validates user login credentials.
 * @param {Record<string, unknown>} input
 * @returns {{ value?: { email: string, password: string }, error?: string }}
 */
export function validateLoginUser(input) {
  const email = normalizeEmail(input?.email);
  if (!email) return { error: 'Enter a valid email address.' };
  const password = typeof input?.password === 'string' ? input.password : '';
  if (!password) return { error: 'Password is required.' };
  return { value: { email, password } };
}

/**
 * Validates profile display name and UPI ID updates.
 * @param {Record<string, unknown>} input
 * @returns {{ value?: { name: string, upiId: string }, error?: string }}
 */
export function validateUpdateProfile(input) {
  const name = cleanText(input?.name, 60);
  if (!name || name.length < 2 || !hasReadableChars(name)) {
    return { error: 'Full name must be at least 2 readable characters.' };
  }
  const upiId = validateUpiId(input?.upiId || '');
  if (upiId === null) return { error: 'Invalid UPI ID format (expected name@bank).' };
  return { value: { name, upiId } };
}
