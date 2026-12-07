/**
 * Uncluttered Expense Tracker view: streamlined primary inputs with progressive-disclosure
 * optional drawer (currency, restaurant tax/tip %, fixed cost, admin override), strict inline
 * validation, live exact minor-unit preview, and searchable ledger.
 */

import {
  CURRENCY_LIST,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LIST,
  MEMBER_ROLES,
  SPLIT_TYPES
} from '/shared/constants.js';
import {
  convertToBaseMinor,
  getDefaultExchangeRate,
  toMinorUnits,
  validateExpenseInput
} from '/shared/validation.js';
import {
  computeEqualSplits,
  computeWeightedSplits,
  isMemberEligibleForExpense
} from '/shared/settlement.js';
import { el, formatMoney, guardNumericInput, mount } from './dom.js';
import { state } from './store.js';

export function renderExpenseView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, stops, expenses } = snap;
  const viewer = snap.viewer;
  const canEdit = Boolean(viewer) && trip.status === 'active';
  const isAdmin = viewer?.role === MEMBER_ROLES.ADMIN;
  const memberById = new Map(members.map((m) => [m.id, m]));
  const stopById = new Map(stops.map((s) => [s.id, s]));

  const draft = state.expenseDraft || {};
  state.expenseDraft = null;

  let splitType = SPLIT_TYPES.EQUAL;
  let adminOverride = false;
  const selectedIds = new Set();
  const exactAmounts = new Map();
  const shareWeights = new Map(members.map((m) => [m.id, '1']));

  const titleInput = el('input', {
    id: 'exp-title', type: 'text', maxlength: 100,
    value: draft.title || '', placeholder: 'e.g. Jaipur Thali Dinner, Hotel, Cab', required: true
  });
  const amountInput = guardNumericInput(el('input', {
    id: 'exp-amount', type: 'number', min: '0.01', step: '0.01',
    value: draft.amount || '', placeholder: '2400', required: true
  }));
  const categorySelect = el('select', { id: 'exp-category' },
    EXPENSE_CATEGORY_LIST.map((c) => el('option', { value: c.id, selected: (draft.category || 'food') === c.id }, c.label))
  );
  const defaultDate = trip.endDate >= new Date().toISOString().slice(0, 10) ? new Date().toISOString().slice(0, 10) : trip.startDate;
  const dateInput = el('input', { id: 'exp-date', type: 'date', value: defaultDate, required: true });
  const paidBySelect = el('select', { id: 'exp-paidby' },
    members.map((m) => el('option', { value: m.id, selected: viewer ? m.id === viewer.id : false }, m.name))
  );
  const splitTypeSelect = el('select', { id: 'exp-splittype' },
    el('option', { value: SPLIT_TYPES.EQUAL }, 'Equal Split'),
    el('option', { value: SPLIT_TYPES.SHARES }, 'By Shares (e.g. 2x / 1x)'),
    el('option', { value: SPLIT_TYPES.EXACT }, 'Exact Amounts')
  );

  // Optional controls neatly tucked into progressive-disclosure drawer
  const currencySelect = el('select', { id: 'exp-currency' },
    CURRENCY_LIST.map((c) => el('option', { value: c.code, selected: c.code === trip.baseCurrency }, `${c.code} (${c.symbol})`))
  );
  const rateWrap = el('div', { className: 'field', hidden: true });
  const rateInput = guardNumericInput(el('input', { id: 'exp-rate', type: 'number', min: '0.0001', step: 'any', value: '1' }));
  rateWrap.append(el('label', { for: 'exp-rate', textContent: `Rate to ${trip.baseCurrency}` }), rateInput);

  const taxInput = guardNumericInput(el('input', { id: 'exp-tax', type: 'number', min: '0', max: '100', step: '0.1', placeholder: '0' }));
  const tipInput = guardNumericInput(el('input', { id: 'exp-tip', type: 'number', min: '0', max: '100', step: '0.1', placeholder: '0' }));
  const stopSelect = el('select', { id: 'exp-stop' },
    el('option', { value: '' }, 'General / Whole Trip'),
    stops.map((s) => el('option', { value: s.id, selected: draft.stopId === s.id }, s.name))
  );
  const notesInput = el('input', { id: 'exp-notes', type: 'text', maxlength: 200, placeholder: 'Optional receipt note' });
  const fixedCheckbox = el('input', { id: 'exp-fixed', type: 'checkbox' });
  const overrideCheckbox = el('input', { id: 'exp-override', type: 'checkbox' });

  const participantsContainer = el('div', { className: 'participant-grid' });
  const previewBox = el('div', { className: 'card-inset mt-sm small', 'aria-live': 'polite' });
  const formErrorBox = el('div', { className: 'field-error field-full', hidden: true });
  const submitBtn = el('button', {
    type: 'submit', className: 'btn btn-primary', disabled: !canEdit,
    textContent: canEdit ? 'Save Expense' : 'Join Trip to Log Expenses'
  });

  function syncCurrencyRateVisibility() {
    const chosen = currencySelect.value;
    if (chosen === trip.baseCurrency) {
      rateWrap.hidden = true;
      rateInput.value = '1';
    } else {
      rateWrap.hidden = false;
      rateInput.value = String(getDefaultExchangeRate(chosen, trip.baseCurrency));
    }
  }

  function computeBaseAmountMinor() {
    const subtotalMinor = toMinorUnits(amountInput.value, currencySelect.value);
    if (!subtotalMinor || subtotalMinor <= 0) return null;
    const tax = Number(taxInput.value || 0);
    const tip = Number(tipInput.value || 0);
    if (!Number.isFinite(tax) || tax < 0 || tax > 100 || !Number.isFinite(tip) || tip < 0 || tip > 100) return null;
    const origTotal = Math.round(subtotalMinor * (1 + (tax + tip) / 100));
    if (currencySelect.value === trip.baseCurrency) return origTotal;
    const rate = Number(rateInput.value);
    if (!Number.isFinite(rate) || rate <= 0) return null;
    return convertToBaseMinor(origTotal, currencySelect.value, trip.baseCurrency, rate);
  }

  function refreshParticipants({ resetSelection = false } = {}) {
    const expDate = dateInput.value || trip.startDate;
    if (resetSelection) {
      selectedIds.clear();
      for (const m of members) {
        if (isMemberEligibleForExpense(m, expDate)) selectedIds.add(m.id);
      }
    }

    const chips = members.map((m) => {
      const eligible = isMemberEligibleForExpense(m, expDate);
      const disabled = !eligible && (!isAdmin || !adminOverride);
      if (disabled) selectedIds.delete(m.id);

      const cb = el('input', {
        type: 'checkbox',
        checked: selectedIds.has(m.id),
        disabled: disabled || !canEdit,
        'aria-label': `Include ${m.name}`,
        onChange: () => {
          if (cb.checked) selectedIds.add(m.id);
          else selectedIds.delete(m.id);
          updateSplitPreview();
        }
      });

      let extraInput = null;
      if (splitType === SPLIT_TYPES.EXACT) {
        extraInput = guardNumericInput(el('input', {
          type: 'number', min: '0', step: '0.01', placeholder: '0',
          disabled: disabled || !canEdit,
          value: exactAmounts.get(m.id) ?? '',
          'aria-label': `Exact amount for ${m.name}`,
          onInput: () => {
            exactAmounts.set(m.id, extraInput.value);
            if (Number(extraInput.value) > 0) {
              selectedIds.add(m.id);
              cb.checked = true;
            }
            updateSplitPreview();
          }
        }));
      } else if (splitType === SPLIT_TYPES.SHARES) {
        extraInput = guardNumericInput(el('input', {
          type: 'number', min: '0', max: '100', step: '0.5', placeholder: '1',
          disabled: disabled || !canEdit,
          value: shareWeights.get(m.id) ?? '1',
          'aria-label': `Shares for ${m.name}`,
          onInput: () => {
            shareWeights.set(m.id, extraInput.value);
            updateSplitPreview();
          }
        }));
      }

      let statusNote = '';
      if (!eligible) {
        statusNote = m.leftAt && m.leftAt.slice(0, 10) < expDate
          ? `Left ${m.leftAt.slice(0, 10)}`
          : `Joined ${m.joinedAt.slice(0, 10)}`;
      }

      return el('div', { className: 'participant-chip' },
        el('div', { style: 'display:flex;align-items:center;gap:0.45rem;' },
          cb,
          el('div', {},
            el('div', { className: 'small strong', textContent: m.name }),
            statusNote ? el('div', { className: 'xs text-negative', textContent: statusNote }) : null
          )
        ),
        extraInput
      );
    });

    mount(participantsContainer, ...chips);
    updateSplitPreview();
  }

  function updateSplitPreview() {
    const totalMinor = computeBaseAmountMinor();
    if (!totalMinor) {
      previewBox.textContent = 'Enter a positive amount to preview exact per-person shares.';
      return;
    }
    if (splitType === SPLIT_TYPES.EQUAL) {
      const ids = [...selectedIds];
      if (ids.length === 0) {
        previewBox.textContent = 'Select at least one eligible participant.';
        return;
      }
      const shares = computeEqualSplits(totalMinor, ids);
      previewBox.textContent = `Total ${formatMoney(totalMinor, trip.baseCurrency)} · ${shares
        .map((s) => `${memberById.get(s.memberId)?.name || s.memberId}: ${formatMoney(s.shareMinor, trip.baseCurrency)}`)
        .join(' · ')}`;
    } else if (splitType === SPLIT_TYPES.SHARES) {
      const entries = [...selectedIds]
        .map((id) => ({ memberId: id, shares: Number(shareWeights.get(id) ?? 1) }))
        .filter((e) => Number.isFinite(e.shares) && e.shares > 0);
      if (entries.length === 0) {
        previewBox.textContent = 'Assign positive shares to at least one participant.';
        return;
      }
      const shares = computeWeightedSplits(totalMinor, entries);
      previewBox.textContent = `Total ${formatMoney(totalMinor, trip.baseCurrency)} · ${shares
        .map((s) => `${memberById.get(s.memberId)?.name || s.memberId}: ${formatMoney(s.shareMinor, trip.baseCurrency)}`)
        .join(' · ')}`;
    } else {
      let sumMinor = 0;
      for (const id of selectedIds) {
        sumMinor += toMinorUnits(exactAmounts.get(id) || '0', trip.baseCurrency) || 0;
      }
      const diffMinor = totalMinor - sumMinor;
      previewBox.textContent =
        diffMinor === 0
          ? `Balanced: ${formatMoney(sumMinor, trip.baseCurrency)} matches total.`
          : `Sum: ${formatMoney(sumMinor, trip.baseCurrency)} (${diffMinor > 0 ? `${formatMoney(diffMinor, trip.baseCurrency)} left` : `${formatMoney(-diffMinor, trip.baseCurrency)} over`}).`;
    }
  }

  dateInput.addEventListener('change', () => refreshParticipants({ resetSelection: true }));
  currencySelect.addEventListener('change', () => { syncCurrencyRateVisibility(); updateSplitPreview(); });
  rateInput.addEventListener('input', updateSplitPreview);
  amountInput.addEventListener('input', updateSplitPreview);
  taxInput.addEventListener('input', updateSplitPreview);
  tipInput.addEventListener('input', updateSplitPreview);
  splitTypeSelect.addEventListener('change', () => { splitType = splitTypeSelect.value; refreshParticipants({ resetSelection: false }); });
  overrideCheckbox.addEventListener('change', () => { adminOverride = overrideCheckbox.checked; refreshParticipants({ resetSelection: false }); });

  const optionalDrawer = el('details', { className: 'optional-drawer field-full' },
    el('summary', { textContent: 'Optional: Currency, Tax/Tip %, Stop link, Fixed Cost & Override' }),
    el('div', { className: 'grid-form' },
      el('div', { className: 'field' }, el('label', { for: 'exp-currency', textContent: 'Currency' }), currencySelect),
      rateWrap,
      el('div', { className: 'field' }, el('label', { for: 'exp-tax', textContent: 'Tax % (GST/VAT)' }), taxInput),
      el('div', { className: 'field' }, el('label', { for: 'exp-tip', textContent: 'Tip / Service %' }), tipInput),
      el('div', { className: 'field' }, el('label', { for: 'exp-stop', textContent: 'Linked Stop' }), stopSelect),
      el('div', { className: 'field' }, el('label', { for: 'exp-notes', textContent: 'Note' }), notesInput),
      el('div', { className: 'field field-full', style: 'display:flex;gap:1.1rem;flex-wrap:wrap;align-items:center;' },
        el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, fixedCheckbox, 'Fixed Upfront Cost (Hotel, Tickets)'),
        isAdmin
          ? el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, overrideCheckbox, 'Admin Override (allow out-of-window members)')
          : null
      )
    )
  );

  const formCard = el('div', { className: 'card' },
    el('h2', { textContent: 'Log Expense' }),
    el('p', { className: 'xs muted', textContent: 'Late joiners & early leavers are filtered automatically by expense date.' }),
    el('form', {
      className: 'grid-form mt-sm',
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        if (!canEdit) return;
        formErrorBox.hidden = true;
        const participantIds = [...selectedIds];
        const payload = {
          title: titleInput.value,
          amount: amountInput.value,
          originalCurrency: currencySelect.value,
          exchangeRate: Number(rateInput.value || 1),
          taxPercent: taxInput.value,
          tipPercent: tipInput.value,
          category: categorySelect.value,
          expenseDate: dateInput.value,
          paidBy: paidBySelect.value,
          stopId: stopSelect.value || null,
          notes: notesInput.value,
          splitType,
          isFixedCost: fixedCheckbox.checked,
          adminOverride: isAdmin && adminOverride,
          participantIds,
          exactSplits: participantIds.map((id) => ({ memberId: id, amount: exactAmounts.get(id) || '0' })),
          shareSplits: participantIds.map((id) => ({ memberId: id, shares: shareWeights.get(id) ?? '1' }))
        };

        const check = validateExpenseInput(payload, trip.baseCurrency);
        if (check.error) {
          formErrorBox.textContent = check.error;
          formErrorBox.hidden = false;
          return;
        }

        submitBtn.disabled = true;
        try {
          await handlers.onAddExpense(payload);
        } catch (err) {
          formErrorBox.textContent = err.message || 'Could not save expense.';
          formErrorBox.hidden = false;
        } finally {
          submitBtn.disabled = !canEdit;
        }
      }
    },
      el('div', { className: 'field field-full' }, el('label', { for: 'exp-title', textContent: 'Title' }), titleInput),
      el('div', { className: 'field' }, el('label', { for: 'exp-amount', textContent: 'Amount' }), amountInput),
      el('div', { className: 'field' }, el('label', { for: 'exp-category', textContent: 'Category' }), categorySelect),
      el('div', { className: 'field' }, el('label', { for: 'exp-date', textContent: 'Date' }), dateInput),
      el('div', { className: 'field' }, el('label', { for: 'exp-paidby', textContent: 'Paid By' }), paidBySelect),
      el('div', { className: 'field field-full' }, el('label', { for: 'exp-splittype', textContent: 'Split Method' }), splitTypeSelect),
      optionalDrawer,
      el('div', { className: 'field field-full' },
        el('label', { textContent: 'Split Among' }),
        participantsContainer,
        previewBox
      ),
      formErrorBox,
      el('div', { className: 'field field-full' }, submitBtn)
    )
  );

  const filterCatSelect = el('select', {
    'aria-label': 'Filter by category',
    onChange: () => {
      state.expenseFilterCategory = filterCatSelect.value;
      renderLedgerItems();
    }
  },
    el('option', { value: 'all', selected: state.expenseFilterCategory === 'all' }, 'All Categories'),
    EXPENSE_CATEGORY_LIST.map((c) => el('option', { value: c.id, selected: state.expenseFilterCategory === c.id }, c.label))
  );

  const searchInput = el('input', {
    type: 'search', placeholder: 'Search expenses...', value: state.expenseFilterQuery,
    'aria-label': 'Search expenses',
    onInput: () => { state.expenseFilterQuery = searchInput.value; renderLedgerItems(); }
  });

  const ledgerList = el('div', { className: 'mt-sm' });

  function renderLedgerItems() {
    const q = state.expenseFilterQuery.trim().toLowerCase();
    const filtered = expenses.filter((e) => {
      if (state.expenseFilterCategory !== 'all' && e.category !== state.expenseFilterCategory) return false;
      if (q && !e.title.toLowerCase().includes(q) && !(e.notes || '').toLowerCase().includes(q)) return false;
      return true;
    });

    if (filtered.length === 0) {
      mount(ledgerList, el('p', { className: 'muted small', textContent: 'No expenses match your filter.' }));
      return;
    }

    mount(ledgerList, ...filtered.map((exp) => {
      const cat = EXPENSE_CATEGORIES[exp.category] || EXPENSE_CATEGORIES.other;
      const payer = memberById.get(exp.paidBy)?.name || 'Unknown';
      const stopName = exp.stopId ? stopById.get(exp.stopId)?.name : null;
      const splitNames = exp.splits
        .map((s) => `${memberById.get(s.memberId)?.name || '?'}: ${formatMoney(s.shareMinor, trip.baseCurrency)}`)
        .join(' · ');
      const canDelete = canEdit && (isAdmin || exp.createdBy === viewer?.id || exp.paidBy === viewer?.id);

      return el('div', { className: 'list-row' },
        el('div', {},
          el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.2rem;' },
            el('span', { className: 'meta-chip', textContent: cat.label }),
            el('span', { className: 'xs muted', textContent: exp.expenseDate.slice(0, 10) }),
            exp.isFixedCost ? el('span', { className: 'pill pill-warning', textContent: 'Fixed' }) : null,
            exp.adminOverride ? el('span', { className: 'pill pill-danger', textContent: 'Override' }) : null,
            stopName ? el('span', { className: 'meta-chip', textContent: stopName }) : null
          ),
          el('div', { className: 'strong', textContent: exp.title }),
          el('div', { className: 'xs muted', textContent: `Paid by ${payer} · ${exp.splitType} (${exp.splits.length})` }),
          el('div', { className: 'xs muted', textContent: splitNames })
        ),
        el('div', { style: 'text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:0.3rem;' },
          el('div', { className: 'strong', textContent: formatMoney(exp.amountMinor, trip.baseCurrency) }),
          exp.originalCurrency !== trip.baseCurrency
            ? el('div', { className: 'xs muted', textContent: `(${formatMoney(exp.originalAmountMinor, exp.originalCurrency)})` })
            : null,
          canDelete
            ? el('button', { type: 'button', className: 'btn btn-danger btn-sm', onClick: () => handlers.onDeleteExpense(exp.id), textContent: 'Delete' })
            : null
        )
      );
    }));
  }

  const ledgerCard = el('div', { className: 'card' },
    el('h2', { textContent: `Expenses (${expenses.length})` }),
    el('div', { className: 'inline-form mt-sm' }, filterCatSelect, searchInput),
    ledgerList
  );

  refreshParticipants({ resetSelection: true });
  renderLedgerItems();
  mount(container, el('div', { className: 'split-layout' }, formCard, ledgerCard));
}
