/**
 * Expense Tracker view: unified Log & Edit Expense form supporting Hotel/Food/Cab/Place names,
 * Equal/Shares/Exact/Multi-Section (Auto + Manual) splitting, and searchable ledger.
 */

import {
  CURRENCY_LIST,
  EXPENSE_CATEGORY_LIST,
  MEMBER_ROLES,
  MEMBER_STATUS,
  SPLIT_TYPES
} from '/shared/constants.js';
import {
  convertToBaseMinor,
  fromMinorUnits,
  getDefaultExchangeRate,
  toMinorUnits,
  validateExpenseInput
} from '/shared/validation.js';
import {
  computeEqualSplits,
  computeWeightedSplits,
  isMemberEligibleForExpense,
  resolveExpenseSplits
} from '/shared/settlement.js';
import {
  closeModal,
  el,
  formatMoney,
  getAmountStep,
  guardNumericInput,
  mount,
  openModal,
  toLocalDateInputValue
} from './dom.js';
import { createSectionsBuilder } from './expense-sections.js';
import { createMultiPayerBuilder } from './expense-payers.js';
import { buildExpenseLedgerCard } from './expense-ledger.js';
import { state } from './store.js';

const VENUE_PLACEHOLDERS = {
  stay: 'e.g. Zostel Jaipur / Taj Lake Palace (Room 204)',
  food: 'e.g. LMB Restaurant / Anjuna Beach Shack',
  transport: 'e.g. Uber Cab / Shatabdi Express / IndiGo 6E',
  activities: 'e.g. Amber Fort / Scuba Dive Center',
  shopping: 'e.g. Johari Bazaar / Local Market',
  other: 'e.g. Store, vendor, or booking reference'
};

function clampTripDate(trip) {
  const today = toLocalDateInputValue(new Date());
  if (today < trip.startDate) return trip.startDate;
  if (today > trip.endDate) return trip.endDate;
  return today;
}

function buildExpenseForm({ trip, members, stops, viewer, canEdit, isAdmin, initial = null, onSubmitSuccess }) {
  const isEditing = Boolean(initial?.id);
  const memberById = new Map(members.map((m) => [m.id, m]));

  let splitType = initial?.splitType || SPLIT_TYPES.EQUAL;
  let adminOverride = Boolean(initial?.adminOverride);
  const selectedIds = new Set();
  const exactAmounts = new Map();
  const shareWeights = new Map(members.map((m) => [m.id, '1']));

  if (initial?.splits) {
    for (const sp of initial.splits) {
      selectedIds.add(sp.memberId);
      exactAmounts.set(sp.memberId, String(fromMinorUnits(sp.shareMinor, trip.baseCurrency)));
    }
  }

  const initCurrency = initial?.originalCurrency || trip.baseCurrency;
  const initAmount = initial?.originalAmountMinor
    ? String(fromMinorUnits(initial.originalAmountMinor, initCurrency))
    : (initial?.amount || '');
  const initCategory = initial?.category || 'food';

  const titleInput = el('input', {
    id: isEditing ? 'edit-exp-title' : 'exp-title', type: 'text', maxlength: 100,
    value: initial?.title || '', placeholder: 'e.g. Group Dinner, 2-Night Room Booking, Cab Ride', required: true
  });
  const venueInput = el('input', {
    id: isEditing ? 'edit-exp-venue' : 'exp-venue', type: 'text', maxlength: 100,
    value: initial?.venueName || '', placeholder: VENUE_PLACEHOLDERS[initCategory] || VENUE_PLACEHOLDERS.other
  });
  const amountInput = guardNumericInput(el('input', {
    id: isEditing ? 'edit-exp-amount' : 'exp-amount', type: 'number',
    min: getAmountStep(initCurrency), step: getAmountStep(initCurrency),
    value: initAmount, placeholder: '2400', required: true
  }));
  const categorySelect = el('select', { id: isEditing ? 'edit-exp-category' : 'exp-category' },
    EXPENSE_CATEGORY_LIST.map((c) => el('option', { value: c.id, selected: initCategory === c.id }, c.label))
  );
  const dateInput = el('input', {
    id: isEditing ? 'edit-exp-date' : 'exp-date', type: 'date',
    value: (initial?.expenseDate || clampTripDate(trip)).slice(0, 10), required: true
  });
  const paidBySelect = el('select', { id: isEditing ? 'edit-exp-paidby' : 'exp-paidby' },
    members.map((m) => el('option', { value: m.id, selected: (initial?.paidBy || viewer?.id) === m.id }, m.displayName || m.name))
  );

  const splitOptions = [
    { id: SPLIT_TYPES.EQUAL, label: 'Equal (Auto)' },
    { id: SPLIT_TYPES.SHARES, label: 'Shares (Auto)' },
    { id: SPLIT_TYPES.EXACT, label: `Exact (${trip.baseCurrency})` },
    { id: SPLIT_TYPES.SECTIONS, label: 'By Sections' }
  ];
  const splitMethodBar = el('div', { className: 'segmented', role: 'group', 'aria-label': 'Split method' });

  const currencySelect = el('select', { id: isEditing ? 'edit-exp-currency' : 'exp-currency' },
    CURRENCY_LIST.map((c) => el('option', { value: c.code, selected: c.code === initCurrency }, `${c.code} (${c.symbol})`))
  );
  const rateWrap = el('div', { className: 'field', hidden: initCurrency === trip.baseCurrency });
  const rateInput = guardNumericInput(el('input', {
    id: isEditing ? 'edit-exp-rate' : 'exp-rate', type: 'number', min: '0.0001', step: 'any',
    value: String(initial?.exchangeRate ?? 1)
  }));
  rateWrap.append(el('label', { for: rateInput.id, textContent: `Rate to ${trip.baseCurrency}` }), rateInput);

  const taxInput = guardNumericInput(el('input', { id: isEditing ? 'edit-exp-tax' : 'exp-tax', type: 'number', min: '0', max: '100', step: '0.1', placeholder: '0' }));
  const tipInput = guardNumericInput(el('input', { id: isEditing ? 'edit-exp-tip' : 'exp-tip', type: 'number', min: '0', max: '100', step: '0.1', placeholder: '0' }));
  const stopSelect = el('select', { id: isEditing ? 'edit-exp-stop' : 'exp-stop' },
    el('option', { value: '' }, 'General / Whole Trip'),
    stops.map((s) => el('option', { value: s.id, selected: (initial?.stopId || '') === s.id }, s.name))
  );
  const notesInput = el('input', { id: isEditing ? 'edit-exp-notes' : 'exp-notes', type: 'text', maxlength: 200, value: initial?.notes || '', placeholder: 'Optional receipt note' });
  const fixedCheckbox = el('input', { id: isEditing ? 'edit-exp-fixed' : 'exp-fixed', type: 'checkbox', checked: Boolean(initial?.isFixedCost) });
  const multiPayerCheckbox = el('input', { id: isEditing ? 'edit-exp-multi' : 'exp-multi', type: 'checkbox', disabled: isEditing || !canEdit });
  const overrideCheckbox = el('input', { id: isEditing ? 'edit-exp-override' : 'exp-override', type: 'checkbox', checked: adminOverride });

  const multiPayerBuilder = createMultiPayerBuilder({
    members,
    viewer,
    getCurrency: () => currencySelect.value,
    getSubtotalMajor: () => (splitType === SPLIT_TYPES.SECTIONS ? sectionsBuilder.getSubtotalMajorString() : amountInput.value),
    canEdit,
    onChange: () => {}
  });

  const quickBar = el('div', { className: 'quick-select-bar' });
  const participantsContainer = el('div', { className: 'participant-grid' });
  const previewBox = el('div', { className: 'card-inset mt-sm small', 'aria-live': 'polite' });
  const formErrorBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', {
    type: 'submit', className: 'btn btn-primary', disabled: !canEdit,
    textContent: isEditing ? 'Save Changes' : (canEdit ? 'Save Expense' : (viewer?.status === MEMBER_STATUS.LEFT ? 'Read-Only (You Left Trip)' : 'Join Trip to Log Expenses'))
  });

  const sectionsBuilder = createSectionsBuilder({
    members,
    getExpenseDate: () => dateInput.value || trip.startDate,
    getAdminOverride: () => adminOverride,
    isAdmin,
    canEdit,
    getCurrency: () => currencySelect.value,
    initialSections: initial?.sections || [],
    onSectionsChanged: () => {
      if (splitType === SPLIT_TYPES.SECTIONS) {
        amountInput.value = sectionsBuilder.getSubtotalMajorString();
      }
      updateSplitPreview();
    }
  });

  function renderSplitMethodBar() {
    mount(
      splitMethodBar,
      splitOptions.map((opt) =>
        el('button', {
          type: 'button',
          className: `seg-btn ${splitType === opt.id ? 'is-active' : ''}`,
          disabled: !canEdit,
          onClick: () => {
            splitType = opt.id;
            renderSplitMethodBar();
            refreshParticipants({ resetSelection: false });
          },
          textContent: opt.label
        })
      )
    );
  }

  function syncCurrencyRateVisibility() {
    const chosen = currencySelect.value;
    amountInput.step = getAmountStep(chosen);
    amountInput.min = getAmountStep(chosen);
    if (chosen === trip.baseCurrency) {
      rateWrap.hidden = true;
      rateInput.value = '1';
    } else {
      rateWrap.hidden = false;
      rateInput.value = String(getDefaultExchangeRate(chosen, trip.baseCurrency));
    }
    if (splitType === SPLIT_TYPES.SECTIONS) {
      sectionsBuilder.refresh();
      amountInput.value = sectionsBuilder.getSubtotalMajorString();
    }
  }

  function computeBaseAmountMinor() {
    const subtotalMinor = toMinorUnits(amountInput.value, currencySelect.value);
    if (!subtotalMinor || subtotalMinor <= 0) return null;
    const tax = Number(taxInput.value || 0);
    const tip = Number(tipInput.value || 0);
    if (!Number.isFinite(tax) || tax < 0 || tax > 100 || !Number.isFinite(tip) || tip < 0 || tip > 100) return null;
    const basisPoints = Math.round((tax + tip) * 100);
    const origTotal = Math.round((subtotalMinor * (10000 + basisPoints)) / 10000);
    if (currencySelect.value === trip.baseCurrency) return origTotal;
    const rate = Number(rateInput.value);
    if (!Number.isFinite(rate) || rate <= 0) return null;
    return convertToBaseMinor(origTotal, currencySelect.value, trip.baseCurrency, rate);
  }

  function renderQuickBar() {
    const btns = [
      el('button', {
        type: 'button', className: 'btn btn-ghost btn-sm', disabled: !canEdit,
        onClick: () => refreshParticipants({ selectAllEligible: true }),
        textContent: 'All Eligible'
      }),
      viewer
        ? el('button', {
            type: 'button', className: 'btn btn-ghost btn-sm', disabled: !canEdit,
            onClick: () => {
              selectedIds.clear();
              if (isMemberEligibleForExpense(viewer, dateInput.value || trip.startDate) || (isAdmin && adminOverride)) {
                selectedIds.add(viewer.id);
              }
              refreshParticipants({ resetSelection: false });
            },
            textContent: 'Only Me'
          })
        : null,
      el('button', {
        type: 'button', className: 'btn btn-ghost btn-sm', disabled: !canEdit,
        onClick: () => { selectedIds.clear(); refreshParticipants({ resetSelection: false }); },
        textContent: 'Clear'
      })
    ];

    if (splitType === SPLIT_TYPES.EXACT) {
      btns.push(
        el('button', {
          type: 'button', className: 'btn btn-secondary btn-sm', disabled: !canEdit,
          onClick: () => {
            const totalMinor = computeBaseAmountMinor();
            const ids = [...selectedIds];
            if (!totalMinor || ids.length === 0) return;
            const eq = computeEqualSplits(totalMinor, ids);
            for (const sp of eq) exactAmounts.set(sp.memberId, String(fromMinorUnits(sp.shareMinor, trip.baseCurrency)));
            refreshParticipants({ resetSelection: false });
          },
          textContent: 'Split Evenly'
        })
      );
    }
    mount(quickBar, ...btns);
  }

  function refreshParticipants({ resetSelection = false, selectAllEligible = false } = {}) {
    const isSectionMode = splitType === SPLIT_TYPES.SECTIONS;
    quickBar.hidden = isSectionMode;
    participantsContainer.hidden = isSectionMode;
    sectionsBuilder.container.hidden = !isSectionMode;
    amountInput.readOnly = isSectionMode;

    if (isSectionMode) {
      sectionsBuilder.refresh();
      amountInput.value = sectionsBuilder.getSubtotalMajorString();
      updateSplitPreview();
      return;
    }

    const expDate = dateInput.value || trip.startDate;
    if (resetSelection || selectAllEligible) {
      selectedIds.clear();
      for (const m of members) {
        if (isMemberEligibleForExpense(m, expDate) || (selectAllEligible && isAdmin && adminOverride)) {
          selectedIds.add(m.id);
        }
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
          type: 'number', min: '0', step: getAmountStep(trip.baseCurrency), placeholder: '0',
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
            if (Number(extraInput.value) > 0) {
              selectedIds.add(m.id);
              cb.checked = true;
            }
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
            el('div', { className: 'small strong', textContent: m.displayName || m.name }),
            statusNote ? el('div', { className: 'xs text-negative', textContent: statusNote }) : null
          )
        ),
        extraInput
      );
    });

    renderQuickBar();
    mount(participantsContainer, ...chips);
    updateSplitPreview();
  }

  function updateSplitPreview() {
    const totalMinor = computeBaseAmountMinor();
    if (!totalMinor) {
      previewBox.textContent = splitType === SPLIT_TYPES.SECTIONS
        ? 'Enter positive amounts in your bill sections to preview per-person totals.'
        : 'Enter a positive amount to preview exact per-person shares.';
      return;
    }

    if (splitType === SPLIT_TYPES.SECTIONS) {
      const check = validateExpenseInput({
        title: 'Preview',
        category: categorySelect.value,
        expenseDate: dateInput.value || trip.startDate,
        amount: amountInput.value,
        originalCurrency: currencySelect.value,
        exchangeRate: Number(rateInput.value || 1),
        taxPercent: taxInput.value,
        tipPercent: tipInput.value,
        paidBy: paidBySelect.value,
        splitType,
        adminOverride: isAdmin && adminOverride,
        sections: sectionsBuilder.serializeSections()
      }, trip.baseCurrency);
      if (check.error) {
        previewBox.textContent = check.error;
        return;
      }
      const res = resolveExpenseSplits({
        amountMinor: check.value.amountMinor,
        splitType,
        expenseDate: check.value.expenseDate,
        adminOverride: check.value.adminOverride,
        callerIsAdmin: isAdmin,
        sections: check.value.sections,
        members,
        baseCurrency: trip.baseCurrency,
        originalCurrency: check.value.originalCurrency
      });
      if (res.error) {
        previewBox.textContent = res.error;
        return;
      }
      previewBox.textContent = `Combined Total ${formatMoney(totalMinor, trip.baseCurrency)} · ${res.splits
        .map((s) => `${memberById.get(s.memberId)?.displayName || memberById.get(s.memberId)?.name || s.memberId}: ${formatMoney(s.shareMinor, trip.baseCurrency)}`)
        .join(' · ')}`;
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
        .map((s) => `${memberById.get(s.memberId)?.displayName || memberById.get(s.memberId)?.name || s.memberId}: ${formatMoney(s.shareMinor, trip.baseCurrency)}`)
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
        .map((s) => `${memberById.get(s.memberId)?.displayName || memberById.get(s.memberId)?.name || s.memberId}: ${formatMoney(s.shareMinor, trip.baseCurrency)}`)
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

  categorySelect.addEventListener('change', () => {
    venueInput.placeholder = VENUE_PLACEHOLDERS[categorySelect.value] || VENUE_PLACEHOLDERS.other;
  });
  dateInput.addEventListener('change', () => refreshParticipants({ resetSelection: false }));
  currencySelect.addEventListener('change', () => {
    syncCurrencyRateVisibility();
    if (multiPayerCheckbox.checked) multiPayerBuilder.refresh();
    updateSplitPreview();
  });
  rateInput.addEventListener('input', updateSplitPreview);
  amountInput.addEventListener('input', () => {
    if (multiPayerCheckbox.checked) multiPayerBuilder.refresh();
    updateSplitPreview();
  });
  taxInput.addEventListener('input', updateSplitPreview);
  tipInput.addEventListener('input', updateSplitPreview);
  multiPayerCheckbox.addEventListener('change', () => {
    const multi = multiPayerCheckbox.checked;
    paidBySelect.disabled = multi;
    multiPayerBuilder.container.hidden = !multi;
    if (multi) multiPayerBuilder.refresh();
  });
  overrideCheckbox.addEventListener('change', () => { adminOverride = overrideCheckbox.checked; refreshParticipants({ resetSelection: false }); });

  const optionalDrawer = el('details', { className: 'optional-drawer field-full', open: isEditing && (initCurrency !== trip.baseCurrency || initial?.stopId || initial?.notes) },
    el('summary', { textContent: 'Optional: Currency, Tax/Tip %, Stop link & Notes' }),
    el('div', { className: 'grid-form' },
      el('div', { className: 'field' }, el('label', { for: currencySelect.id, textContent: 'Currency' }), currencySelect),
      rateWrap,
      el('div', { className: 'field' }, el('label', { for: taxInput.id, textContent: 'Tax % (GST/VAT)' }), taxInput),
      el('div', { className: 'field' }, el('label', { for: tipInput.id, textContent: 'Tip / Service %' }), tipInput),
      el('div', { className: 'field' }, el('label', { for: stopSelect.id, textContent: 'Linked Stop' }), stopSelect),
      el('div', { className: 'field' }, el('label', { for: notesInput.id, textContent: 'Note' }), notesInput)
    )
  );

  const form = el('form', {
    className: 'grid-form mt-sm',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      if (!canEdit) return;
      formErrorBox.hidden = true;
      const participantIds = [...selectedIds];
      const payload = {
        title: titleInput.value,
        venueName: venueInput.value,
        amount: splitType === SPLIT_TYPES.SECTIONS ? sectionsBuilder.getSubtotalMajorString() : amountInput.value,
        originalCurrency: currencySelect.value,
        exchangeRate: Number(rateInput.value || 1),
        taxPercent: taxInput.value,
        tipPercent: tipInput.value,
        category: categorySelect.value,
        expenseDate: dateInput.value,
        paidBy: paidBySelect.value,
        payers: !isEditing && multiPayerCheckbox.checked ? multiPayerBuilder.serializePayers() : [],
        stopId: stopSelect.value || null,
        notes: notesInput.value,
        splitType,
        isFixedCost: fixedCheckbox.checked,
        adminOverride: isAdmin && adminOverride,
        participantIds,
        exactSplits: participantIds.map((id) => ({ memberId: id, amount: exactAmounts.get(id) || '0' })),
        shareSplits: participantIds.map((id) => ({ memberId: id, shares: shareWeights.get(id) ?? '1' })),
        sections: splitType === SPLIT_TYPES.SECTIONS ? sectionsBuilder.serializeSections() : []
      };

      const check = validateExpenseInput(payload, trip.baseCurrency);
      if (check.error) {
        formErrorBox.textContent = check.error;
        formErrorBox.hidden = false;
        return;
      }

      submitBtn.disabled = true;
      try {
        await onSubmitSuccess(payload);
      } catch (err) {
        formErrorBox.textContent = err.message || 'Could not save expense.';
        formErrorBox.hidden = false;
      } finally {
        submitBtn.disabled = !canEdit;
      }
    }
  },
    el('div', { className: 'field field-full' }, el('label', { for: titleInput.id, textContent: 'Expense Title' }), titleInput),
    el('div', { className: 'field field-full' }, el('label', { for: venueInput.id, textContent: 'Hotel / Restaurant / Cab / Place Name (optional)' }), venueInput),
    el('div', { className: 'field' }, el('label', { for: categorySelect.id, textContent: 'Category' }), categorySelect),
    el('div', { className: 'field' }, el('label', { for: amountInput.id, textContent: 'Subtotal Amount' }), amountInput),
    el('div', { className: 'field' }, el('label', { for: dateInput.id, textContent: 'Date' }), dateInput),
    el('div', { className: 'field' }, el('label', { for: paidBySelect.id, textContent: 'Paid By' }), paidBySelect),
    el('div', { className: 'field field-full', style: 'display:flex;gap:1.1rem;flex-wrap:wrap;align-items:center;' },
      el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, fixedCheckbox, 'Fixed Upfront Cost (Hotel, Tickets)'),
      !isEditing
        ? el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, multiPayerCheckbox, 'Multiple Payers')
        : null,
      isAdmin
        ? el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, overrideCheckbox, 'Admin Override')
        : null
    ),
    el('div', { className: 'field field-full' }, multiPayerBuilder.container),
    el('div', { className: 'field field-full' }, el('label', { textContent: 'Split Method' }), splitMethodBar),
    optionalDrawer,
    el('div', { className: 'field field-full' },
      el('label', { textContent: 'Split Breakdown' }),
      quickBar,
      participantsContainer,
      sectionsBuilder.container,
      previewBox
    ),
    formErrorBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      isEditing ? el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }) : null,
      submitBtn
    )
  );

  renderSplitMethodBar();
  refreshParticipants({ resetSelection: !isEditing });
  return form;
}

export function renderExpenseView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, stops, expenses } = snap;
  const viewer = snap.viewer;
  const canEdit = Boolean(viewer) && viewer.status === MEMBER_STATUS.ACTIVE && trip.status === 'active';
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
    trip,
    expenses,
    memberById,
    stopById,
    viewer,
    canEdit,
    isAdmin,
    onEditClick: (exp) => {
      openModal(`Edit Expense: ${exp.title}`, buildExpenseForm({
        trip, members, stops, viewer, canEdit, isAdmin,
        initial: exp,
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
