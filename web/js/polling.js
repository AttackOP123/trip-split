/**
 * Adaptive ETag polling controller with form-edit deferral and exponential backoff.
 */

import { api, ApiError } from './api-client.js';
import { showToast } from './dom.js';
import { state } from './store.js';

export const POLL_INTERVALS = {
  BASE_MS: 8000,
  MAX_MS: 60000
};

/**
 * Returns true if the user is currently typing inside the workspace or has an open modal dialog.
 * @returns {boolean}
 */
export function isUserActivelyEditingForm() {
  const dialog = document.getElementById('app-dialog');
  if (dialog?.open) return true;
  const active = document.activeElement;
  if (!active) return false;
  const inWorkspace = document.getElementById('trip-view')?.contains(active);
  return Boolean(inWorkspace && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
}

async function runPollTick(pollerState, { onSnapshot, onTripUnavailable, stop, scheduleNext }) {
  if (!state.activeCode) return;
  if (document.hidden) { scheduleNext(); return; }
  try {
    const res = await api.getTrip(state.activeCode, { useEtag: true });
    pollerState.delayMs = POLL_INTERVALS.BASE_MS;
    if (!res.notModified && res.data) onSnapshot(res.data, res.etag, { preserveActiveForm: true });
    scheduleNext();
  } catch (err) {
    if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
      stop();
      if (err.status === 404) await onTripUnavailable();
      return;
    }
    pollerState.delayMs = Math.min(POLL_INTERVALS.MAX_MS, pollerState.delayMs * 2);
    scheduleNext();
  }
}

async function syncTripNow(onSnapshot) {
  if (!state.activeCode) return;
  if (state.pendingRemoteUpdate && state.snapshot) {
    onSnapshot(state.snapshot, state.etag);
    showToast('Applied latest updates.');
    return;
  }
  try {
    const res = await api.getTrip(state.activeCode, { useEtag: true });
    if (res.notModified) showToast('Already up to date.');
    else if (res.data) {
      onSnapshot(res.data, res.etag);
      showToast('Synced latest updates.');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/**
 * Create an ETag-based live poller for the active trip.
 * @param {object} callbacks
 * @returns {{ start: () => void, stop: () => void, syncNow: () => Promise<void> }}
 */
export function createPoller({ onSnapshot, onTripUnavailable }) {
  const pollerState = { timer: null, delayMs: POLL_INTERVALS.BASE_MS };

  function stop() {
    if (pollerState.timer) { clearTimeout(pollerState.timer); pollerState.timer = null; }
  }

  function scheduleNext() {
    stop();
    if (!state.activeCode) return;
    pollerState.timer = setTimeout(() => runPollTick(pollerState, { onSnapshot, onTripUnavailable, stop, scheduleNext }), pollerState.delayMs);
  }

  return {
    start() { pollerState.delayMs = POLL_INTERVALS.BASE_MS; scheduleNext(); },
    stop,
    syncNow: () => syncTripNow(onSnapshot)
  };
}
