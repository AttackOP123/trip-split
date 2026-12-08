/**
 * Multi-payer contribution selector for fixed/advance costs or shared upfront payments.
 */

import { fromMinorUnits, toMinorUnits } from '/shared/validation.js';
import { computeEqualSplits } from '/shared/settlement.js';
import { el, formatMoney, getAmountStep, guardNumericInput, mount } from './dom.js';

function getPayersStatusText(selectedIds, amounts, subtotalMinor, currency) {
  let sumMinor = 0;
  for (const id of selectedIds) sumMinor += toMinorUnits(amounts.get(id) || '0', currency) || 0;
  if (subtotalMinor <= 0) return 'Enter subtotal amount above, then specify how much each payer paid.';
  const diff = subtotalMinor - sumMinor;
  if (diff === 0) return `Payers match subtotal (${formatMoney(sumMinor, currency)}).`;
  const delta = diff > 0 ? `${formatMoney(diff, currency)} left` : `${formatMoney(-diff, currency)} over`;
  return `Payers sum: ${formatMoney(sumMinor, currency)} (${delta}).`;
}

function buildPayerChip({ member, selectedIds, amounts, step, canEdit, onToggle, onAmountInput }) {
  const displayName = member.displayName || member.name;
  const cb = el('input', {
    type: 'checkbox', checked: selectedIds.has(member.id), disabled: !canEdit, 'aria-label': `Paid by ${displayName}`,
    onChange: () => onToggle(cb.checked)
  });
  const amtInput = guardNumericInput(el('input', {
    type: 'number', min: '0', step, placeholder: '0', disabled: !canEdit,
    value: amounts.get(member.id) ?? '', 'aria-label': `Amount paid by ${displayName}`,
    onInput: () => onAmountInput(amtInput.value, cb)
  }));
  return el('div', { className: 'participant-chip' },
    el('div', { style: 'display:flex;align-items:center;gap:0.4rem;' }, cb, el('span', { className: 'small strong', textContent: displayName })),
    amtInput
  );
}

/**
 * Create the multi-payer selector component.
 * @param {object} opts
 * @returns {object}
 */
export function createMultiPayerBuilder({ members, viewer, getCurrency, getSubtotalMajor, canEdit, onChange }) {
  const selectedIds = new Set(viewer ? [viewer.id] : members.slice(0, 1).map((m) => m.id));
  const amounts = new Map();
  const container = el('div', { className: 'card-inset', hidden: true });

  function render() {
    const currency = getCurrency();
    const step = getAmountStep(currency);
    const subtotalMinor = toMinorUnits(getSubtotalMajor(), currency) || 0;
    const statusText = getPayersStatusText(selectedIds, amounts, subtotalMinor, currency);

    const splitBtn = el('button', {
      type: 'button', className: 'btn btn-secondary btn-sm', disabled: !canEdit, textContent: 'Split Payers Evenly',
      onClick: () => {
        const total = toMinorUnits(getSubtotalMajor(), getCurrency());
        const ids = [...selectedIds];
        if (!total || total <= 0 || ids.length === 0) return;
        for (const sp of computeEqualSplits(total, ids)) amounts.set(sp.memberId, String(fromMinorUnits(sp.shareMinor, getCurrency())));
        render();
        onChange();
      }
    });

    const chips = members.map((member) => buildPayerChip({
      member, selectedIds, amounts, step, canEdit,
      onToggle: (checked) => { if (checked) selectedIds.add(member.id); else selectedIds.delete(member.id); render(); onChange(); },
      onAmountInput: (val, cb) => { amounts.set(member.id, val); if (Number(val) > 0) { selectedIds.add(member.id); cb.checked = true; } onChange(); }
    }));

    mount(
      container,
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.45rem;' }, el('span', { className: 'xs strong', textContent: `Payer Contributions (${currency})` }), splitBtn),
      el('div', { className: 'participant-grid' }, ...chips),
      el('div', { className: 'xs muted mt-sm', textContent: statusText })
    );
  }

  return {
    container,
    refresh: render,
    serializePayers: () => [...selectedIds].map((memberId) => ({ memberId, amount: amounts.get(memberId) || '0' }))
  };
}
