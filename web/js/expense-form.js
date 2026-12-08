/**
 * Modular Expense Log & Edit form builder with dynamic participant split controls.
 */

import { CURRENCY_LIST, EXPENSE_CATEGORY_LIST, MEMBER_STATUS, SPLIT_TYPES } from '/shared/constants.js';
import { fromMinorUnits, getDefaultExchangeRate, validateExpenseInput } from '/shared/validation.js';
import { computeEqualSplits, isMemberEligibleForExpense } from '/shared/settlement.js';
import { closeModal, el, getAmountStep, guardNumericInput, mount, toLocalDateInputValue } from './dom.js';
import { createSectionsBuilder } from './expense-sections.js';
import { createMultiPayerBuilder } from './expense-payers.js';
import { buildExpensePreviewText, computeBaseAmountMinor } from './expense-preview.js';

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

function createExpenseControls({ trip, members, stops, viewer, canEdit, isEditing, initial }) {
  const prefix = isEditing ? 'edit-' : '';
  const initCurrency = initial?.originalCurrency || trip.baseCurrency;
  const initAmount = initial?.originalAmountMinor ? String(fromMinorUnits(initial.originalAmountMinor, initCurrency)) : (initial?.amount || '');
  const initCategory = initial?.category || 'food';
  const rateInput = guardNumericInput(el('input', { id: `${prefix}exp-rate`, type: 'number', min: '0.0001', step: 'any', value: String(initial?.exchangeRate ?? 1) }));
  const rateWrap = el('div', { className: 'field', hidden: initCurrency === trip.baseCurrency }, el('label', { for: rateInput.id, textContent: `Rate to ${trip.baseCurrency}` }), rateInput);

  return {
    initCurrency,
    rateWrap,
    rateInput,
    titleInput: el('input', { id: `${prefix}exp-title`, type: 'text', maxlength: 100, value: initial?.title || '', placeholder: 'e.g. Group Dinner, 2-Night Room Booking, Cab Ride', required: true }),
    venueInput: el('input', { id: `${prefix}exp-venue`, type: 'text', maxlength: 100, value: initial?.venueName || '', placeholder: VENUE_PLACEHOLDERS[initCategory] || VENUE_PLACEHOLDERS.other }),
    amountInput: guardNumericInput(el('input', { id: `${prefix}exp-amount`, type: 'number', min: getAmountStep(initCurrency), step: getAmountStep(initCurrency), value: initAmount, placeholder: '2400', required: true })),
    categorySelect: el('select', { id: `${prefix}exp-category` }, EXPENSE_CATEGORY_LIST.map((c) => el('option', { value: c.id, selected: initCategory === c.id }, c.label))),
    dateInput: el('input', { id: `${prefix}exp-date`, type: 'date', value: (initial?.expenseDate || clampTripDate(trip)).slice(0, 10), required: true }),
    paidBySelect: el('select', { id: `${prefix}exp-paidby` }, members.map((m) => el('option', { value: m.id, selected: (initial?.paidBy || viewer?.id) === m.id }, m.displayName || m.name))),
    currencySelect: el('select', { id: `${prefix}exp-currency` }, CURRENCY_LIST.map((c) => el('option', { value: c.code, selected: c.code === initCurrency }, `${c.code} (${c.symbol})`))),
    taxInput: guardNumericInput(el('input', { id: `${prefix}exp-tax`, type: 'number', min: '0', max: '100', step: '0.1', placeholder: '0' })),
    tipInput: guardNumericInput(el('input', { id: `${prefix}exp-tip`, type: 'number', min: '0', max: '100', step: '0.1', placeholder: '0' })),
    stopSelect: el('select', { id: `${prefix}exp-stop` }, el('option', { value: '' }, 'General / Whole Trip'), stops.map((s) => el('option', { value: s.id, selected: (initial?.stopId || '') === s.id }, s.name))),
    notesInput: el('input', { id: `${prefix}exp-notes`, type: 'text', maxlength: 200, value: initial?.notes || '', placeholder: 'Optional receipt note' }),
    fixedCheckbox: el('input', { id: `${prefix}exp-fixed`, type: 'checkbox', checked: Boolean(initial?.isFixedCost) }),
    multiPayerCheckbox: el('input', { id: `${prefix}exp-multi`, type: 'checkbox', disabled: isEditing || !canEdit }),
    overrideCheckbox: el('input', { id: `${prefix}exp-override`, type: 'checkbox', checked: Boolean(initial?.adminOverride) })
  };
}

function createSplitState(members, baseCurrency, initial) {
  const selectedIds = new Set();
  const exactAmounts = new Map();
  const shareWeights = new Map(members.map((m) => [m.id, '1']));
  if (initial?.splits) {
    for (const sp of initial.splits) {
      selectedIds.add(sp.memberId);
      exactAmounts.set(sp.memberId, String(fromMinorUnits(sp.shareMinor, baseCurrency)));
    }
  }
  return { splitType: initial?.splitType || SPLIT_TYPES.EQUAL, adminOverride: Boolean(initial?.adminOverride), selectedIds, exactAmounts, shareWeights };
}

function createExtraSplitInput(member, stateSets, trip, disabled, canEdit, cb, onInputUpdate) {
  const isExact = stateSets.splitType === SPLIT_TYPES.EXACT;
  const isShares = stateSets.splitType === SPLIT_TYPES.SHARES;
  if (!isExact && !isShares) return null;
  const map = isExact ? stateSets.exactAmounts : stateSets.shareWeights;
  const input = guardNumericInput(el('input', {
    type: 'number',
    min: '0',
    max: isShares ? '100' : undefined,
    step: isExact ? getAmountStep(trip.baseCurrency) : '0.5',
    placeholder: isExact ? '0' : '1',
    disabled: disabled || !canEdit,
    value: map.get(member.id) ?? (isExact ? '' : '1'),
    'aria-label': isExact ? `Exact amount for ${member.name}` : `Shares for ${member.name}`,
    onInput: () => {
      map.set(member.id, input.value);
      if (Number(input.value) > 0) { stateSets.selectedIds.add(member.id); cb.checked = true; }
      onInputUpdate();
    }
  }));
  return input;
}

function buildParticipantChip({ member, expDate, stateSets, trip, canEdit, isAdmin, onInputUpdate }) {
  const eligible = isMemberEligibleForExpense(member, expDate);
  const disabled = !eligible && (!isAdmin || !stateSets.adminOverride);
  if (disabled) stateSets.selectedIds.delete(member.id);

  const cb = el('input', {
    type: 'checkbox', checked: stateSets.selectedIds.has(member.id), disabled: disabled || !canEdit, 'aria-label': `Include ${member.name}`,
    onChange: () => {
      if (cb.checked) stateSets.selectedIds.add(member.id);
      else stateSets.selectedIds.delete(member.id);
      onInputUpdate();
    }
  });
  const extraInput = createExtraSplitInput(member, stateSets, trip, disabled, canEdit, cb, onInputUpdate);
  const statusNote = !eligible ? (member.leftAt && member.leftAt.slice(0, 10) < expDate ? `Left ${member.leftAt.slice(0, 10)}` : `Joined ${member.joinedAt.slice(0, 10)}`) : '';

  return el('div', { className: 'participant-chip' },
    el('div', { style: 'display:flex;align-items:center;gap:0.45rem;' }, cb, el('div', {}, el('div', { className: 'small strong', textContent: member.displayName || member.name }), statusNote ? el('div', { className: 'xs text-negative', textContent: statusNote }) : null)),
    extraInput
  );
}

function buildExpensePayload(ctx) {
  const { controls, splitState, sectionsBuilder, multiPayerBuilder, isEditing, isAdmin } = ctx;
  const participantIds = [...splitState.selectedIds];
  return {
    title: controls.titleInput.value,
    venueName: controls.venueInput.value,
    amount: splitState.splitType === SPLIT_TYPES.SECTIONS ? sectionsBuilder.getSubtotalMajorString() : controls.amountInput.value,
    originalCurrency: controls.currencySelect.value,
    exchangeRate: Number(controls.rateInput.value || 1),
    taxPercent: controls.taxInput.value,
    tipPercent: controls.tipInput.value,
    category: controls.categorySelect.value,
    expenseDate: controls.dateInput.value,
    paidBy: controls.paidBySelect.value,
    payers: !isEditing && controls.multiPayerCheckbox.checked ? multiPayerBuilder.serializePayers() : [],
    stopId: controls.stopSelect.value || null,
    notes: controls.notesInput.value,
    splitType: splitState.splitType,
    isFixedCost: controls.fixedCheckbox.checked,
    adminOverride: isAdmin && splitState.adminOverride,
    participantIds,
    exactSplits: participantIds.map((id) => ({ memberId: id, amount: splitState.exactAmounts.get(id) || '0' })),
    shareSplits: participantIds.map((id) => ({ memberId: id, shares: splitState.shareWeights.get(id) ?? '1' })),
    sections: splitState.splitType === SPLIT_TYPES.SECTIONS ? sectionsBuilder.serializeSections() : []
  };
}

function buildOptionalDrawer(controls, trip, initial, isEditing) {
  return el('details', { className: 'optional-drawer field-full', open: isEditing && (controls.initCurrency !== trip.baseCurrency || initial?.stopId || initial?.notes) },
    el('summary', { textContent: 'Optional: Currency, Tax/Tip %, Stop link & Notes' }),
    el('div', { className: 'grid-form' },
      el('div', { className: 'field' }, el('label', { for: controls.currencySelect.id, textContent: 'Currency' }), controls.currencySelect),
      controls.rateWrap,
      el('div', { className: 'field' }, el('label', { for: controls.taxInput.id, textContent: 'Tax % (GST/VAT)' }), controls.taxInput),
      el('div', { className: 'field' }, el('label', { for: controls.tipInput.id, textContent: 'Tip / Service %' }), controls.tipInput),
      el('div', { className: 'field' }, el('label', { for: controls.stopSelect.id, textContent: 'Linked Stop' }), controls.stopSelect),
      el('div', { className: 'field' }, el('label', { for: controls.notesInput.id, textContent: 'Note' }), controls.notesInput)
    )
  );
}

function renderQuickBar(ctx) {
  const { quickBar, canEdit, viewer, isAdmin, trip, controls, splitState, computeTotal, refreshParticipants } = ctx;
  const btns = [
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', disabled: !canEdit, onClick: () => refreshParticipants({ selectAllEligible: true }), textContent: 'All Eligible' }),
    viewer ? el('button', {
      type: 'button', className: 'btn btn-ghost btn-sm', disabled: !canEdit, textContent: 'Only Me',
      onClick: () => {
        splitState.selectedIds.clear();
        if (isMemberEligibleForExpense(viewer, controls.dateInput.value || trip.startDate) || (isAdmin && splitState.adminOverride)) splitState.selectedIds.add(viewer.id);
        refreshParticipants({ resetSelection: false });
      }
    }) : null,
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', disabled: !canEdit, onClick: () => { splitState.selectedIds.clear(); refreshParticipants({ resetSelection: false }); }, textContent: 'Clear' })
  ];
  if (splitState.splitType === SPLIT_TYPES.EXACT) {
    btns.push(el('button', {
      type: 'button', className: 'btn btn-secondary btn-sm', disabled: !canEdit, textContent: 'Split Evenly',
      onClick: () => {
        const totalMinor = computeTotal();
        const ids = [...splitState.selectedIds];
        if (!totalMinor || ids.length === 0) return;
        for (const sp of computeEqualSplits(totalMinor, ids)) splitState.exactAmounts.set(sp.memberId, String(fromMinorUnits(sp.shareMinor, trip.baseCurrency)));
        refreshParticipants({ resetSelection: false });
      }
    }));
  }
  mount(quickBar, ...btns);
}

function computeFormTotalMinor(controls, baseCurrency) {
  return computeBaseAmountMinor({
    amountValue: controls.amountInput.value, currency: controls.currencySelect.value, baseCurrency,
    exchangeRate: controls.rateInput.value, taxValue: controls.taxInput.value, tipValue: controls.tipInput.value
  });
}

function createExpenseActions(ctx) {
  const { trip, members, memberById, viewer, canEdit, isAdmin, controls, splitState, sectionsBuilder, quickBar, participantsContainer, splitMethodBar, previewBox } = ctx;
  const computeTotal = () => computeFormTotalMinor(controls, trip.baseCurrency);
  const updateSplitPreview = () => {
    previewBox.textContent = buildExpensePreviewText({
      totalMinor: computeTotal(), splitType: splitState.splitType, trip, members, memberById,
      isAdmin, adminOverride: splitState.adminOverride, selectedIds: splitState.selectedIds,
      exactAmounts: splitState.exactAmounts, shareWeights: splitState.shareWeights,
      values: {
        category: controls.categorySelect.value, expenseDate: controls.dateInput.value || trip.startDate,
        amount: controls.amountInput.value, currency: controls.currencySelect.value, exchangeRate: controls.rateInput.value,
        tax: controls.taxInput.value, tip: controls.tipInput.value, paidBy: controls.paidBySelect.value
      },
      sections: sectionsBuilder.serializeSections()
    });
  };

  function refreshParticipants({ resetSelection = false, selectAllEligible = false } = {}) {
    const isSectionMode = splitState.splitType === SPLIT_TYPES.SECTIONS;
    quickBar.hidden = isSectionMode;
    participantsContainer.hidden = isSectionMode;
    sectionsBuilder.container.hidden = !isSectionMode;
    controls.amountInput.readOnly = isSectionMode;
    if (isSectionMode) { sectionsBuilder.refresh(); controls.amountInput.value = sectionsBuilder.getSubtotalMajorString(); updateSplitPreview(); return; }
    const expDate = controls.dateInput.value || trip.startDate;
    if (resetSelection || selectAllEligible) {
      splitState.selectedIds.clear();
      for (const m of members) if (isMemberEligibleForExpense(m, expDate) || (selectAllEligible && isAdmin && splitState.adminOverride)) splitState.selectedIds.add(m.id);
    }
    renderQuickBar({ quickBar, canEdit, viewer, isAdmin, trip, controls, splitState, computeTotal, refreshParticipants });
    mount(participantsContainer, ...members.map((member) => buildParticipantChip({ member, expDate, stateSets: splitState, trip, canEdit, isAdmin, onInputUpdate: updateSplitPreview })));
    updateSplitPreview();
  }

  function renderSplitMethodBar() {
    const splitOptions = [
      { id: SPLIT_TYPES.EQUAL, label: 'Equal (Auto)' }, { id: SPLIT_TYPES.SHARES, label: 'Shares (Auto)' },
      { id: SPLIT_TYPES.EXACT, label: `Exact (${trip.baseCurrency})` }, { id: SPLIT_TYPES.SECTIONS, label: 'By Sections' }
    ];
    mount(splitMethodBar, splitOptions.map((opt) => el('button', {
      type: 'button', className: `seg-btn ${splitState.splitType === opt.id ? 'is-active' : ''}`, disabled: !canEdit,
      onClick: () => { splitState.splitType = opt.id; renderSplitMethodBar(); refreshParticipants({ resetSelection: false }); }, textContent: opt.label
    })));
  }

  return { updateSplitPreview, refreshParticipants, renderSplitMethodBar };
}

function bindExpenseFormListeners({ controls, splitState, trip, sectionsBuilder, multiPayerBuilder, refreshParticipants, updateSplitPreview }) {
  controls.categorySelect.addEventListener('change', () => { controls.venueInput.placeholder = VENUE_PLACEHOLDERS[controls.categorySelect.value] || VENUE_PLACEHOLDERS.other; });
  controls.dateInput.addEventListener('change', () => refreshParticipants({ resetSelection: false }));
  controls.currencySelect.addEventListener('change', () => {
    const chosen = controls.currencySelect.value;
    controls.amountInput.step = getAmountStep(chosen);
    controls.amountInput.min = getAmountStep(chosen);
    controls.rateWrap.hidden = chosen === trip.baseCurrency;
    controls.rateInput.value = chosen === trip.baseCurrency ? '1' : String(getDefaultExchangeRate(chosen, trip.baseCurrency));
    if (splitState.splitType === SPLIT_TYPES.SECTIONS) { sectionsBuilder.refresh(); controls.amountInput.value = sectionsBuilder.getSubtotalMajorString(); }
    if (controls.multiPayerCheckbox.checked) multiPayerBuilder.refresh();
    updateSplitPreview();
  });
  controls.rateInput.addEventListener('input', updateSplitPreview);
  controls.amountInput.addEventListener('input', () => { if (controls.multiPayerCheckbox.checked) multiPayerBuilder.refresh(); updateSplitPreview(); });
  controls.taxInput.addEventListener('input', updateSplitPreview);
  controls.tipInput.addEventListener('input', updateSplitPreview);
  controls.multiPayerCheckbox.addEventListener('change', () => {
    const multi = controls.multiPayerCheckbox.checked;
    controls.paidBySelect.disabled = multi;
    multiPayerBuilder.container.hidden = !multi;
    if (multi) multiPayerBuilder.refresh();
  });
  controls.overrideCheckbox.addEventListener('change', () => { splitState.adminOverride = controls.overrideCheckbox.checked; refreshParticipants({ resetSelection: false }); });
}

function assembleFormElement(ctx) {
  const { controls, trip, initial, isEditing, isAdmin, formErrorBox, submitBtn, splitMethodBar, quickBar, participantsContainer, sectionsBuilder, multiPayerBuilder, previewBox, onSubmit } = ctx;
  return el('form', { className: 'grid-form mt-sm', novalidate: true, onSubmit },
    el('div', { className: 'field field-full' }, el('label', { for: controls.titleInput.id, textContent: 'Expense Title' }), controls.titleInput),
    el('div', { className: 'field field-full' }, el('label', { for: controls.venueInput.id, textContent: 'Hotel / Restaurant / Cab / Place Name (optional)' }), controls.venueInput),
    el('div', { className: 'field' }, el('label', { for: controls.categorySelect.id, textContent: 'Category' }), controls.categorySelect),
    el('div', { className: 'field' }, el('label', { for: controls.amountInput.id, textContent: 'Subtotal Amount' }), controls.amountInput),
    el('div', { className: 'field' }, el('label', { for: controls.dateInput.id, textContent: 'Date' }), controls.dateInput),
    el('div', { className: 'field' }, el('label', { for: controls.paidBySelect.id, textContent: 'Paid By' }), controls.paidBySelect),
    el('div', { className: 'field field-full', style: 'display:flex;gap:1.1rem;flex-wrap:wrap;align-items:center;' },
      el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, controls.fixedCheckbox, 'Fixed Upfront Cost (Hotel, Tickets)'),
      !isEditing ? el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, controls.multiPayerCheckbox, 'Multiple Payers') : null,
      isAdmin ? el('label', { style: 'display:inline-flex;align-items:center;gap:0.4rem;margin:0;' }, controls.overrideCheckbox, 'Admin Override') : null
    ),
    el('div', { className: 'field field-full' }, multiPayerBuilder.container),
    el('div', { className: 'field field-full' }, el('label', { textContent: 'Split Method' }), splitMethodBar),
    buildOptionalDrawer(controls, trip, initial, isEditing),
    el('div', { className: 'field field-full' }, el('label', { textContent: 'Split Breakdown' }), quickBar, participantsContainer, sectionsBuilder.container, previewBox),
    formErrorBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      isEditing ? el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }) : null,
      submitBtn
    )
  );
}

function buildExpenseUiShell(isEditing, canEdit, viewer) {
  return {
    splitMethodBar: el('div', { className: 'segmented', role: 'group', 'aria-label': 'Split method' }),
    quickBar: el('div', { className: 'quick-select-bar' }),
    participantsContainer: el('div', { className: 'participant-grid' }),
    previewBox: el('div', { className: 'card-inset mt-sm small', 'aria-live': 'polite' }),
    formErrorBox: el('div', { className: 'field-error field-full', role: 'alert', hidden: true }),
    submitBtn: el('button', {
      type: 'submit', className: 'btn btn-primary', disabled: !canEdit,
      textContent: isEditing ? 'Save Changes' : (canEdit ? 'Save Expense' : (viewer?.status === MEMBER_STATUS.LEFT ? 'Read-Only (You Left Trip)' : 'Join Trip to Log Expenses'))
    })
  };
}

function createExpenseSubmitHandler({ canEdit, formErrorBox, submitBtn, trip, onSubmitSuccess, getPayload }) {
  return async (e) => {
    e.preventDefault();
    if (!canEdit) return;
    formErrorBox.hidden = true;
    const payload = getPayload();
    const check = validateExpenseInput(payload, trip.baseCurrency);
    if (check.error) { formErrorBox.textContent = check.error; formErrorBox.hidden = false; return; }
    submitBtn.disabled = true;
    try { await onSubmitSuccess(payload); } catch (err) {
      formErrorBox.textContent = err.message || 'Could not save expense.';
      formErrorBox.hidden = false;
    } finally { submitBtn.disabled = !canEdit; }
  };
}

/**
 * Build the Log / Edit Expense form element.
 * @param {object} opts
 * @returns {HTMLFormElement}
 */
export function buildExpenseForm({ trip, members, stops, viewer, canEdit, isAdmin, initial = null, onSubmitSuccess }) {
  const isEditing = Boolean(initial?.id);
  const memberById = new Map(members.map((m) => [m.id, m]));
  const splitState = createSplitState(members, trip.baseCurrency, initial);
  const controls = createExpenseControls({ trip, members, stops, viewer, canEdit, isEditing, initial });
  const shell = buildExpenseUiShell(isEditing, canEdit, viewer);

  let actions = null;
  const multiPayerBuilder = createMultiPayerBuilder({
    members, viewer, getCurrency: () => controls.currencySelect.value,
    getSubtotalMajor: () => (splitState.splitType === SPLIT_TYPES.SECTIONS ? sectionsBuilder.getSubtotalMajorString() : controls.amountInput.value),
    canEdit, onChange: () => {}
  });
  const sectionsBuilder = createSectionsBuilder({
    members, getExpenseDate: () => controls.dateInput.value || trip.startDate,
    getAdminOverride: () => splitState.adminOverride, isAdmin, canEdit,
    getCurrency: () => controls.currencySelect.value, initialSections: initial?.sections || [],
    onSectionsChanged: () => { if (splitState.splitType === SPLIT_TYPES.SECTIONS) controls.amountInput.value = sectionsBuilder.getSubtotalMajorString(); actions?.updateSplitPreview(); }
  });

  actions = createExpenseActions({ trip, members, memberById, viewer, canEdit, isAdmin, controls, splitState, sectionsBuilder, ...shell });
  bindExpenseFormListeners({ controls, splitState, trip, sectionsBuilder, multiPayerBuilder, ...actions });

  const form = assembleFormElement({
    controls, trip, initial, isEditing, isAdmin, ...shell, sectionsBuilder, multiPayerBuilder,
    onSubmit: createExpenseSubmitHandler({
      canEdit, formErrorBox: shell.formErrorBox, submitBtn: shell.submitBtn, trip, onSubmitSuccess,
      getPayload: () => buildExpensePayload({ controls, splitState, sectionsBuilder, multiPayerBuilder, isEditing, isAdmin })
    })
  });
  actions.renderSplitMethodBar();
  actions.refreshParticipants({ resetSelection: !isEditing });
  return form;
}
