/**
 * Interactive Multi-Section Bill Splitting Builder (Automatic Equal/Shares + Manual Exact per section).
 */

import { LIMITS, SECTION_MODES } from '/shared/constants.js';
import { fromMinorUnits, toMinorUnits } from '/shared/validation.js';
import { isMemberEligibleForExpense } from '/shared/settlement.js';
import { el, formatMoney, getAmountStep, guardNumericInput, mount } from './dom.js';
import { icon } from './icons.js';

const MODE_LABELS = [
  { id: SECTION_MODES.AUTO_EQUAL, label: 'Auto (Equal)' },
  { id: SECTION_MODES.AUTO_SHARES, label: 'Auto (Shares)' },
  { id: SECTION_MODES.MANUAL_EXACT, label: 'Manual (Exact)' }
];

function createSectionState(members, currency, eligibleIds, seed = null, idx = 0) {
  const defaultIds = Array.isArray(seed?.participantIds) && seed.participantIds.length > 0
    ? seed.participantIds
    : (seed?.mode === SECTION_MODES.MANUAL_EXACT ? (seed.exactSplits || []).map((s) => s.memberId) : seed?.mode === SECTION_MODES.AUTO_SHARES ? (seed.shareSplits || []).map((s) => s.memberId) : eligibleIds);

  const exactAmounts = new Map();
  for (const sp of seed?.exactSplits || []) {
    exactAmounts.set(sp.memberId, Number.isInteger(sp.shareMinor) ? String(fromMinorUnits(sp.shareMinor, currency)) : String(sp.amount ?? ''));
  }
  const shareWeights = new Map(members.map((m) => [m.id, '1']));
  for (const sp of seed?.shareSplits || []) shareWeights.set(sp.memberId, String(sp.shares ?? '1'));

  const amount = Number.isInteger(seed?.amountMinor) ? String(fromMinorUnits(seed.amountMinor, currency)) : (seed?.amount ? String(seed.amount) : '');
  return {
    label: seed?.label || (idx === 0 ? 'Shared Items / Room' : idx === 1 ? 'Personal Add-ons' : `Section ${idx + 1}`),
    mode: seed?.mode || (idx === 1 ? SECTION_MODES.MANUAL_EXACT : SECTION_MODES.AUTO_EQUAL),
    amount,
    participantIds: new Set(defaultIds),
    exactAmounts,
    shareWeights
  };
}

function buildSectionMemberChip({ member, sec, idx, disabled, canEdit, step, onSectionsChanged }) {
  const cb = el('input', {
    type: 'checkbox', checked: sec.participantIds.has(member.id), disabled: disabled || !canEdit,
    'aria-label': `${member.name} in ${sec.label || `Section ${idx + 1}`}`,
    onChange: () => { if (cb.checked) sec.participantIds.add(member.id); else sec.participantIds.delete(member.id); onSectionsChanged(); }
  });
  let extraInput = null;
  if (sec.mode === SECTION_MODES.MANUAL_EXACT) {
    extraInput = guardNumericInput(el('input', {
      type: 'number', min: '0', step, placeholder: '0', disabled: disabled || !canEdit,
      value: sec.exactAmounts.get(member.id) ?? '', 'aria-label': `Manual amount for ${member.name} in ${sec.label || `Section ${idx + 1}`}`,
      onInput: () => { sec.exactAmounts.set(member.id, extraInput.value); if (Number(extraInput.value) > 0) { sec.participantIds.add(member.id); cb.checked = true; } onSectionsChanged(); }
    }));
  } else if (sec.mode === SECTION_MODES.AUTO_SHARES) {
    extraInput = guardNumericInput(el('input', {
      type: 'number', min: '0', max: '100', step: '0.5', placeholder: '1', disabled: disabled || !canEdit,
      value: sec.shareWeights.get(member.id) ?? '1', 'aria-label': `Shares for ${member.name} in ${sec.label || `Section ${idx + 1}`}`,
      onInput: () => { sec.shareWeights.set(member.id, extraInput.value); if (Number(extraInput.value) > 0) { sec.participantIds.add(member.id); cb.checked = true; } onSectionsChanged(); }
    }));
  }
  return el('div', { className: 'participant-chip' }, el('div', { style: 'display:flex;align-items:center;gap:0.4rem;' }, cb, el('span', { className: `small ${disabled ? 'muted' : 'strong'}`, textContent: member.displayName || member.name })), extraInput);
}

function buildSectionCard({ sec, idx, totalSections, members, currency, step, expDate, allowOverride, canEdit, onRender, onRemove, onSectionsChanged }) {
  const labelInput = el('input', { type: 'text', maxlength: 60, value: sec.label, placeholder: 'Section name (e.g. Room, Starters, Cab)', disabled: !canEdit, 'aria-label': `Section ${idx + 1} name`, onInput: () => { sec.label = labelInput.value; onSectionsChanged(); } });
  const amtInput = guardNumericInput(el('input', { type: 'number', min: step, step, value: sec.amount, placeholder: '0', disabled: !canEdit, 'aria-label': `Section ${idx + 1} amount (${currency})`, onInput: () => { sec.amount = amtInput.value; onSectionsChanged(); } }));
  const modeBar = el('div', { className: 'segmented', role: 'group', 'aria-label': `Split mode for section ${idx + 1}` }, MODE_LABELS.map((m) => el('button', { type: 'button', className: `seg-btn ${sec.mode === m.id ? 'is-active' : ''}`, disabled: !canEdit, onClick: () => { sec.mode = m.id; onRender(); onSectionsChanged(); }, textContent: m.label })));
  const fillBtn = sec.mode === SECTION_MODES.MANUAL_EXACT && canEdit ? el('button', {
    type: 'button', className: 'btn btn-ghost btn-sm', textContent: 'Fill Evenly',
    onClick: () => {
      const secMinor = toMinorUnits(sec.amount, currency);
      const ids = [...sec.participantIds];
      if (!secMinor || secMinor <= 0 || ids.length === 0) return;
      const base = Math.floor(secMinor / ids.length);
      const rem = secMinor % ids.length;
      ids.forEach((id, i) => sec.exactAmounts.set(id, String(fromMinorUnits(base + (i < rem ? 1 : 0), currency))));
      onRender();
      onSectionsChanged();
    }
  }) : null;

  const chips = members.map((member) => {
    const disabled = !isMemberEligibleForExpense(member, expDate) && !allowOverride;
    if (disabled) sec.participantIds.delete(member.id);
    return buildSectionMemberChip({ member, sec, idx, disabled, canEdit, step, onSectionsChanged });
  });

  return el('div', { className: 'section-card' },
    el('div', { className: 'section-card-head' }, el('div', { style: 'flex:1;min-width:150px;' }, labelInput), el('div', { style: 'width:120px;' }, amtInput), totalSections > 1 && canEdit ? el('button', { type: 'button', className: 'btn btn-danger btn-sm', 'aria-label': `Remove section ${idx + 1}`, onClick: () => onRemove(idx) }, icon('trash', 13)) : null),
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin:0.45rem 0;' }, modeBar, fillBtn),
    el('div', { className: 'participant-grid' }, ...chips)
  );
}

/**
 * Create the interactive multi-section bill builder.
 * @param {object} opts
 * @returns {object}
 */
export function createSectionsBuilder({ members, getExpenseDate, getAdminOverride, isAdmin, canEdit, getCurrency, initialSections = [], onSectionsChanged }) {
  const container = el('div', { className: 'sections-stack' });
  const getEligible = () => members.filter((m) => isMemberEligibleForExpense(m, getExpenseDate()) || (isAdmin && getAdminOverride())).map((m) => m.id);
  const sections = initialSections.length > 0
    ? initialSections.map((s, idx) => createSectionState(members, getCurrency(), getEligible(), s, idx))
    : [createSectionState(members, getCurrency(), getEligible(), null, 0), createSectionState(members, getCurrency(), getEligible(), null, 1)];

  function computeSubtotalMinor() {
    const currency = getCurrency();
    return sections.reduce((sum, sec) => { const m = toMinorUnits(sec.amount, currency); return m && m > 0 ? sum + m : sum; }, 0);
  }

  function render() {
    const currency = getCurrency();
    const step = getAmountStep(currency);
    const expDate = getExpenseDate();
    const allowOverride = isAdmin && getAdminOverride();
    const cards = sections.map((sec, idx) => buildSectionCard({
      sec, idx, totalSections: sections.length, members, currency, step, expDate, allowOverride, canEdit,
      onRender: render, onRemove: (i) => { sections.splice(i, 1); render(); onSectionsChanged(); }, onSectionsChanged
    }));
    const addBtn = canEdit && sections.length < LIMITS.MAX_SECTIONS ? el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => { sections.push(createSectionState(members, currency, getEligible(), null, sections.length)); render(); onSectionsChanged(); } }, icon('plus', 13), 'Add Bill Section') : null;
    mount(container, ...cards, el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;' }, addBtn, el('span', { className: 'xs strong muted', textContent: `Sections Subtotal: ${formatMoney(computeSubtotalMinor(), currency)}` })));
  }

  render();
  return {
    container,
    refresh: render,
    computeSubtotalMinor,
    getSubtotalMajorString: () => { const minor = computeSubtotalMinor(); return minor > 0 ? String(fromMinorUnits(minor, getCurrency())) : ''; },
    serializeSections: () => sections.map((sec) => {
      const ids = [...sec.participantIds];
      return { label: sec.label, mode: sec.mode, amount: sec.amount, participantIds: ids, exactSplits: ids.map((id) => ({ memberId: id, amount: sec.exactAmounts.get(id) || '0' })), shareSplits: ids.map((id) => ({ memberId: id, shares: sec.shareWeights.get(id) ?? '1' })) };
    })
  };
}
