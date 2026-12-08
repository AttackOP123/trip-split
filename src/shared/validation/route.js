/**
 * Route stop input validator.
 */

import { TRAVEL_MODES } from '../constants.js';
import { cleanNotes, cleanText, hasReadableChars, isTimestampAfter, normalizeDateInput } from './text.js';

const MAX_STAY_HOURS = 720;
const MS_PER_HOUR = 3_600_000;

/**
 * Validates stop name, arrival/departure bounds, stay duration, travel mode, and insertion position.
 * @param {Record<string, unknown>} input
 * @returns {{ value?: object, error?: string }}
 */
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
  if (!Number.isFinite(durationHours) || durationHours < 0 || durationHours > MAX_STAY_HOURS) {
    return { error: `Duration of stay must be between 0 and ${MAX_STAY_HOURS} hours.` };
  }
  if (durationHours === 0 && arrivalAt && departureAt) {
    const ms = new Date(departureAt).getTime() - new Date(arrivalAt).getTime();
    if (ms > 0) durationHours = Math.round((ms / MS_PER_HOUR) * 10) / 10;
  }

  const travelModeToNext = input?.travelModeToNext
    ? (TRAVEL_MODES[input.travelModeToNext] ? input.travelModeToNext : null)
    : '';
  if (travelModeToNext === null) return { error: 'Invalid travel mode.' };

  const notes = cleanNotes(input?.notes || '');
  const insertAt = Number.isInteger(input?.insertAt) ? input.insertAt : null;
  return {
    value: { name, arrivalAt, departureAt, durationHours, notes, travelModeToNext, insertAt }
  };
}
