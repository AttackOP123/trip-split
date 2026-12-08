/**
 * Searchable, filterable Expense Ledger component with Splitwise-style personal impact badges.
 */

import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LIST } from '/shared/constants.js';
import { el, formatMoney, mount } from './dom.js';
import { icon } from './icons.js';
import { state } from './store.js';

function filterExpenses(expenses, category, query) {
  const q = query.trim().toLowerCase();
  return expenses.filter((e) => {
    if (category !== 'all' && e.category !== category) return false;
    if (!q) return true;
    return `${e.title} ${e.venueName || ''} ${e.notes || ''}`.toLowerCase().includes(q);
  });
}

function buildImpactBadge(exp, viewer, baseCurrency) {
  if (!viewer) return null;
  const ownShare = exp.splits.find((s) => s.memberId === viewer.id)?.shareMinor || 0;
  if (exp.paidBy === viewer.id) {
    const lent = exp.amountMinor - ownShare;
    return lent > 0
      ? el('span', { className: 'pill pill-success', textContent: `Lent ${formatMoney(lent, baseCurrency)}` })
      : el('span', { className: 'pill pill-muted', textContent: 'Paid for self' });
  }
  return ownShare > 0
    ? el('span', { className: 'pill pill-danger', textContent: `You owe ${formatMoney(ownShare, baseCurrency)}` })
    : el('span', { className: 'pill pill-muted', textContent: 'Not involved' });
}

function buildExpenseRow({ exp, trip, memberById, stopById, viewer, canEdit, isAdmin, onEditClick, onDeleteClick }) {
  const cat = EXPENSE_CATEGORIES[exp.category] || EXPENSE_CATEGORIES.other;
  const payerObj = memberById.get(exp.paidBy);
  const payer = payerObj?.displayName || payerObj?.name || 'Unknown';
  const stopName = exp.stopId ? stopById.get(exp.stopId)?.name : null;
  const splitNames = exp.splits.map((s) => `${memberById.get(s.memberId)?.displayName || memberById.get(s.memberId)?.name || '?'}: ${formatMoney(s.shareMinor, trip.baseCurrency)}`).join(' · ');
  const canModify = canEdit && (isAdmin || exp.createdBy === viewer?.id || exp.paidBy === viewer?.id);
  const sectionSummary = exp.sections?.length > 0
    ? `${exp.sections.length} sections: ${exp.sections.map((s) => `${s.label} (${s.mode === 'manual_exact' ? 'Manual' : 'Auto'})`).join(' · ')}`
    : null;

  return el('div', { className: 'list-row expense-row', style: `border-left-color:${cat.color};` },
    el('div', {},
      el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.2rem;align-items:center;' },
        el('span', { className: 'meta-chip', textContent: cat.label }),
        el('span', { className: 'xs muted', textContent: exp.expenseDate.slice(0, 10) }),
        exp.venueName ? el('span', { className: 'pill pill-primary', textContent: exp.venueName }) : null,
        exp.isFixedCost ? el('span', { className: 'pill pill-warning', textContent: 'Fixed' }) : null,
        exp.adminOverride ? el('span', { className: 'pill pill-danger', textContent: 'Override' }) : null,
        stopName ? el('span', { className: 'meta-chip', textContent: stopName }) : null
      ),
      el('div', { className: 'strong', textContent: exp.title }),
      el('div', { className: 'xs muted', textContent: `Paid by ${payer} · ${exp.splitType} (${exp.splits.length})` }),
      sectionSummary ? el('div', { className: 'xs muted', textContent: sectionSummary }) : null,
      el('div', { className: 'xs muted', textContent: splitNames }),
      exp.notes ? el('div', { className: 'xs muted', textContent: `Note: ${exp.notes}` }) : null
    ),
    el('div', { style: 'text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:0.32rem;' },
      el('div', { className: 'strong', textContent: formatMoney(exp.amountMinor, trip.baseCurrency) }),
      buildImpactBadge(exp, viewer, trip.baseCurrency),
      exp.originalCurrency !== trip.baseCurrency ? el('div', { className: 'xs muted', textContent: `(${formatMoney(exp.originalAmountMinor, exp.originalCurrency)})` }) : null,
      canModify ? el('div', { className: 'stop-actions' },
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': `Edit ${exp.title}`, onClick: () => onEditClick(exp) }, icon('edit', 13), 'Edit'),
        el('button', { type: 'button', className: 'btn btn-danger btn-sm', 'aria-label': `Delete ${exp.title}`, onClick: () => onDeleteClick(exp.id) }, icon('trash', 13))
      ) : null
    )
  );
}

/**
 * Build the searchable expense ledger card.
 * @param {object} opts
 * @returns {HTMLElement}
 */
export function buildExpenseLedgerCard(opts) {
  const { trip, expenses } = opts;
  const filterCatSelect = el('select', {
    'aria-label': 'Filter by category',
    onChange: () => { state.expenseFilterCategory = filterCatSelect.value; renderLedgerItems(); }
  },
    el('option', { value: 'all', selected: state.expenseFilterCategory === 'all' }, 'All Categories'),
    EXPENSE_CATEGORY_LIST.map((c) => el('option', { value: c.id, selected: state.expenseFilterCategory === c.id }, c.label))
  );
  const searchInput = el('input', {
    type: 'search', placeholder: 'Search expenses or hotels/places...', value: state.expenseFilterQuery, 'aria-label': 'Search expenses',
    onInput: () => { state.expenseFilterQuery = searchInput.value; renderLedgerItems(); }
  });
  const ledgerSummary = el('p', { className: 'xs muted mt-sm' });
  const ledgerList = el('div', { className: 'mt-sm' });

  function renderLedgerItems() {
    const filtered = filterExpenses(expenses, state.expenseFilterCategory, state.expenseFilterQuery);
    const filteredTotal = filtered.reduce((s, e) => s + e.amountMinor, 0);
    ledgerSummary.textContent = `Showing ${filtered.length} of ${expenses.length} expenses · ${formatMoney(filteredTotal, trip.baseCurrency)}`;
    if (filtered.length === 0) {
      mount(ledgerList, el('p', { className: 'muted small', textContent: 'No expenses match your filter.' }));
      return;
    }
    mount(ledgerList, ...filtered.map((exp) => buildExpenseRow({ ...opts, exp })));
  }

  renderLedgerItems();
  return el('div', { className: 'card' },
    el('h2', { textContent: `Expenses (${expenses.length})` }),
    el('div', { className: 'inline-form mt-sm' }, filterCatSelect, searchInput),
    ledgerSummary, ledgerList
  );
}
