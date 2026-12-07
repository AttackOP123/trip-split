/**
 * Workspace mutation handlers bridging view events to the TripSplit API client.
 */

import { formatJoinCode } from '/shared/validation.js';
import { api } from './api-client.js';
import { showToast } from './dom.js';
import { state } from './store.js';

export function createWorkspaceHandlers({ applySnapshot, handleMutationError, renderActiveTab, setUrlTripCode }) {
  return {
    async onAddStop(payload) {
      const res = await api.addStop(state.activeCode, { ...payload, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast(`Stop "${payload.name}" added.`);
    },
    async onUpdateStop(stopId, payload) {
      const res = await api.updateStop(state.activeCode, stopId, { ...payload, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast('Stop updated.');
    },
    async onChangeLegMode(stopId, travelModeToNext) {
      try {
        const res = await api.updateStop(state.activeCode, stopId, { travelModeToNext, expectedVersion: state.snapshot.trip.version });
        applySnapshot(res);
        showToast('Travel mode updated.');
      } catch (err) {
        await handleMutationError(err);
      }
    },
    async onMoveStop(fromIdx, toIdx) {
      const stops = [...state.snapshot.stops];
      if (toIdx < 0 || toIdx >= stops.length) return;
      const [moved] = stops.splice(fromIdx, 1);
      stops.splice(toIdx, 0, moved);
      try {
        const res = await api.reorderStops(state.activeCode, stops.map((s) => s.id), state.snapshot.trip.version);
        applySnapshot(res);
        showToast('Route order updated.');
      } catch (err) {
        await handleMutationError(err);
      }
    },
    async onDeleteStop(stopId) {
      try {
        const res = await api.deleteStop(state.activeCode, stopId, state.snapshot.trip.version);
        applySnapshot(res);
        showToast('Stop removed.');
      } catch (err) {
        await handleMutationError(err);
      }
    },
    async onRefreshAiInsights() {
      try {
        const res = await api.getTrip(state.activeCode, { allowAi: true });
        if (res.data) {
          applySnapshot(res.data, res.etag);
          showToast('Stop tips refreshed.');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
    async onAddExpense(payload) {
      const res = await api.addExpense(state.activeCode, { ...payload, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast(`Expense "${payload.title}" saved.`);
    },
    async onEditExpense(expenseId, payload) {
      const res = await api.updateExpense(state.activeCode, expenseId, { ...payload, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast(`Expense "${payload.title}" updated.`);
    },
    async onDeleteExpense(expenseId) {
      try {
        const res = await api.deleteExpense(state.activeCode, expenseId, state.snapshot.trip.version);
        applySnapshot(res);
        showToast('Expense deleted.');
      } catch (err) {
        await handleMutationError(err);
      }
    },
    async onAddPlannerItem(payload) {
      const res = await api.addPlannerItem(state.activeCode, { ...payload, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast(`Added "${payload.title}" to plan.`);
    },
    async onUpdatePlannerItem(itemId, patch) {
      try {
        const res = await api.updatePlannerItem(state.activeCode, itemId, { ...patch, expectedVersion: state.snapshot.trip.version });
        applySnapshot(res);
        showToast('Plan item updated.');
      } catch (err) {
        await handleMutationError(err);
      }
    },
    async onDeletePlannerItem(itemId) {
      try {
        const res = await api.deletePlannerItem(state.activeCode, itemId, state.snapshot.trip.version);
        applySnapshot(res);
        showToast('Plan item removed.');
      } catch (err) {
        await handleMutationError(err);
      }
    },
    onConvertPlannerToExpense(draft) {
      state.expenseDraft = draft;
      state.activeTab = 'expenses';
      renderActiveTab();
    },
    async onUpdateMember(memberId, patch) {
      const res = await api.updateMember(state.activeCode, memberId, { ...patch, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast('Member updated.');
    },
    async onToggleInvite(inviteEnabled) {
      try {
        const res = await api.toggleInvite(state.activeCode, inviteEnabled, state.snapshot.trip.version);
        applySnapshot(res);
        showToast(inviteEnabled ? 'Invites resumed.' : 'Invites paused.');
      } catch (err) {
        await handleMutationError(err);
      }
    },
    async onRegenerateCode() {
      try {
        const res = await api.regenerateCode(state.activeCode, state.snapshot.trip.version);
        setUrlTripCode(res.trip.joinCode);
        applySnapshot(res);
        showToast(`New join code: ${formatJoinCode(res.trip.joinCode)}`);
      } catch (err) {
        await handleMutationError(err);
      }
    },
    async onRecordSettlement(payload) {
      const res = await api.recordSettlement(state.activeCode, { ...payload, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast('Settlement payment recorded!');
    },
    async onDeleteSettlement(paymentId) {
      try {
        const res = await api.deleteSettlement(state.activeCode, paymentId, state.snapshot.trip.version);
        applySnapshot(res);
        showToast('Settlement payment reverted.');
      } catch (err) {
        await handleMutationError(err);
      }
    }
  };
}
