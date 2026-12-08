/**
 * Expense Tracker view: composes the Log/Edit Expense form with the searchable ledger.
 */

import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '/shared/constants.js';
import { closeModal, el, mount, openModal } from './dom.js';
import { buildExpenseForm } from './expense-form.js';
import { buildExpenseLedgerCard } from './expense-ledger.js';
import { state } from './store.js';

/**
 * Render the Expense Tracker tab view.
 * @param {HTMLElement} container
 * @param {object} handlers
 */
export function renderExpenseView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, stops, expenses } = snap;
  const viewer = snap.viewer;
  const canEdit = Boolean(viewer) && viewer.status === MEMBER_STATUS.ACTIVE && trip.status === TRIP_STATUS.ACTIVE;
  const isAdmin = viewer?.role === MEMBER_ROLES.ADMIN;
  const memberById = new Map(members.map((m) => [m.id, m]));
  const stopById = new Map(stops.map((s) => [s.id, s]));

  const draft = state.expenseDraft || null;
  state.expenseDraft = null;

  const formCard = el('div', { className: 'card' },
    el('h2', { textContent: 'Log Expense' }),
    el('p', { className: 'xs muted', textContent: 'Track hotels, restaurants, cabs, trains & sectioned bills with automatic join/leave fairness.' }),
    buildExpenseForm({
      trip, members, stops, viewer, canEdit, isAdmin,
      initial: draft,
      onSubmitSuccess: (payload) => handlers.onAddExpense(payload)
    })
  );

  const ledgerCard = buildExpenseLedgerCard({
    trip, expenses, memberById, stopById, viewer, canEdit, isAdmin,
    onEditClick: (exp) => {
      openModal(`Edit Expense: ${exp.title}`, buildExpenseForm({
        trip, members, stops, viewer, canEdit, isAdmin, initial: exp,
        onSubmitSuccess: async (payload) => {
          await handlers.onEditExpense(exp.id, payload);
          closeModal();
        }
      }));
    },
    onDeleteClick: (expenseId) => handlers.onDeleteExpense(expenseId)
  });

  mount(container, el('div', { className: 'split-layout' }, formCard, ledgerCard));
}
