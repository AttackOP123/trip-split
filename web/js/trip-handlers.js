/**
 * Workspace mutation handlers bridging view events to the TripSplit API client.
 */

import { formatJoinCode } from '/shared/validation.js';
import { api } from './api-client.js';
import { showToast } from './dom.js';
import { state } from './store.js';

function createStopHandlers(applySnapshot, handleMutationError) {
  const ver = () => state.snapshot.trip.version;
  async function runGuarded(action, message) {
    try { const res = await action(); applySnapshot(res); showToast(message); } catch (err) { await handleMutationError(err); }
  }

  return {
    async onAddStop(payload) {
      applySnapshot(await api.addStop(state.activeCode, { ...payload, expectedVersion: ver() }));
      showToast(`Stop "${payload.name}" added.`);
    },
    async onUpdateStop(stopId, payload) {
      applySnapshot(await api.updateStop(state.activeCode, stopId, { ...payload, expectedVersion: ver() }));
      showToast('Stop updated.');
    },
    onChangeLegMode: (stopId, travelModeToNext) => runGuarded(() => api.updateStop(state.activeCode, stopId, { travelModeToNext, expectedVersion: ver() }), 'Travel mode updated.'),
    onDeleteStop: (stopId) => runGuarded(() => api.deleteStop(state.activeCode, stopId, ver()), 'Stop removed.'),
    async onMoveStop(fromIdx, toIdx) {
      const stops = [...state.snapshot.stops];
      if (toIdx < 0 || toIdx >= stops.length) return;
      const [moved] = stops.splice(fromIdx, 1);
      stops.splice(toIdx, 0, moved);
      await runGuarded(() => api.reorderStops(state.activeCode, stops.map((s) => s.id), ver()), 'Route order updated.');
    },
    async onRefreshAiInsights() {
      try {
        const res = await api.getTrip(state.activeCode, { allowAi: true });
        if (res.data) { applySnapshot(res.data, res.etag); showToast('Stop tips refreshed.'); }
      } catch (err) { showToast(err.message, 'error'); }
    }
  };
}

function createExpenseAndPlannerHandlers(applySnapshot, handleMutationError, renderActiveTab) {
  const ver = () => state.snapshot.trip.version;
  async function runGuarded(action, message) {
    try { const res = await action(); applySnapshot(res); showToast(message); } catch (err) { await handleMutationError(err); }
  }

  return {
    async onAddExpense(payload) {
      applySnapshot(await api.addExpense(state.activeCode, { ...payload, expectedVersion: ver() }));
      showToast(`Expense "${payload.title}" saved.`);
    },
    async onEditExpense(expenseId, payload) {
      applySnapshot(await api.updateExpense(state.activeCode, expenseId, { ...payload, expectedVersion: ver() }));
      showToast(`Expense "${payload.title}" updated.`);
    },
    onDeleteExpense: (expenseId) => runGuarded(() => api.deleteExpense(state.activeCode, expenseId, ver()), 'Expense deleted.'),
    async onAddPlannerItem(payload) {
      applySnapshot(await api.addPlannerItem(state.activeCode, { ...payload, expectedVersion: ver() }));
      showToast(`Added "${payload.title}" to plan.`);
    },
    onUpdatePlannerItem: (itemId, patch) => runGuarded(() => api.updatePlannerItem(state.activeCode, itemId, { ...patch, expectedVersion: ver() }), 'Plan item updated.'),
    onDeletePlannerItem: (itemId) => runGuarded(() => api.deletePlannerItem(state.activeCode, itemId, ver()), 'Plan item removed.'),
    onConvertPlannerToExpense(draft) { state.expenseDraft = draft; state.activeTab = 'expenses'; renderActiveTab(); }
  };
}

function createMemberAndSettlementHandlers(applySnapshot, handleMutationError, setUrlTripCode) {
  const ver = () => state.snapshot.trip.version;
  async function runGuarded(action, message) {
    try { const res = await action(); applySnapshot(res); showToast(message); } catch (err) { await handleMutationError(err); }
  }

  return {
    async onUpdateMember(memberId, patch) {
      applySnapshot(await api.updateMember(state.activeCode, memberId, { ...patch, expectedVersion: ver() }));
      showToast('Member updated.');
    },
    onToggleInvite: (inviteEnabled) => runGuarded(() => api.toggleInvite(state.activeCode, inviteEnabled, ver()), inviteEnabled ? 'Invites resumed.' : 'Invites paused.'),
    async onRegenerateCode() {
      try {
        const res = await api.regenerateCode(state.activeCode, ver());
        setUrlTripCode(res.trip.joinCode);
        applySnapshot(res);
        showToast(`New join code: ${formatJoinCode(res.trip.joinCode)}`);
      } catch (err) { await handleMutationError(err); }
    },
    async onRecordSettlement(payload) {
      applySnapshot(await api.recordSettlement(state.activeCode, { ...payload, expectedVersion: ver() }));
      showToast('Settlement payment recorded!');
    },
    onDeleteSettlement: (paymentId) => runGuarded(() => api.deleteSettlement(state.activeCode, paymentId, ver()), 'Settlement payment reverted.')
  };
}

/**
 * Assemble workspace action handlers for all 5 tabs.
 * @param {object} callbacks
 * @returns {object}
 */
export function createWorkspaceHandlers({ applySnapshot, handleMutationError, renderActiveTab, setUrlTripCode }) {
  return {
    ...createStopHandlers(applySnapshot, handleMutationError),
    ...createExpenseAndPlannerHandlers(applySnapshot, handleMutationError, renderActiveTab),
    ...createMemberAndSettlementHandlers(applySnapshot, handleMutationError, setUrlTripCode)
  };
}
