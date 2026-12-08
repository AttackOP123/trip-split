/**
 * Collaborative planner item input validator.
 */

import { PLANNER_KINDS, PLANNER_STATUSES } from '../constants.js';
import { toMinorUnits } from './money.js';
import { cleanNotes, cleanText, hasReadableChars } from './text.js';

/**
 * Validates planner item creation/update input.
 * @param {Record<string, unknown>} input
 * @param {string} [baseCurrency='INR']
 * @returns {{ value?: object, error?: string }}
 */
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
  return { value: { title, kind, status, estimatedMinor, stopId, notes } };
}
