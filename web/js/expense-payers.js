/**
 * Multi-payer contribution selector for fixed/advance costs or shared upfront payments.
 */

import { fromMinorUnits, toMinorUnits } from '/shared/validation.js';
import { computeEqualSplits } from '/shared/settlement.js';
import { el, formatMoney, getAmountStep, guardNumericInput, mount } from './dom.js';

export function createMultiPayerBuilder({ members, viewer, getCurrency, getSubtotalMajor, canEdit, onChange }) {
  const selectedIds = new Set(viewer ? [viewer.id] : members.slice(0, 1).map((m) => m.id));
  const amounts = new Map();
  const container = el('div', { className: 'card-inset', hidden: true });

  function render() {
    const currency = getCurrency();
    const step = getAmountStep(currency);
    const subtotalMinor = toMinorUnits(getSubtotalMajor(), currency) || 0;

    let sumMinor = 0;
    for (const id of selectedIds) {
      sumMinor += toMinorUnits(amounts.get(id) || '0', currency) || 0;
    }
    const diff = subtotalMinor - sumMinor;
    const statusText = subtotalMinor <= 0
      ? 'Enter subtotal amount above, then specify how much each payer paid.'
      : diff === 0
      ? `Payers match subtotal (${formatMoney(sumMinor, currency)}).`
      : `Payers sum: ${formatMoney(sumMinor, currency)} (${diff > 0 ? `${formatMoney(diff, currency)} left` : `${formatMoney(-diff, currency)} over`}).`;

    const splitBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      disabled: !canEdit,
      onClick: () => {
        const total = toMinorUnits(getSubtotalMajor(), getCurrency());
        const ids = [...selectedIds];
        if (!total || total <= 0 || ids.length === 0) return;
        const eq = computeEqualSplits(total, ids);
        for (const sp of eq) amounts.set(sp.memberId, String(fromMinorUnits(sp.shareMinor, getCurrency())));
        render();
        onChange();
      },
      textContent: 'Split Payers Evenly'
    });

    const chips = members.map((m) => {
      const cb = el('input', {
        type: 'checkbox',
        checked: selectedIds.has(m.id),
        disabled: !canEdit,
        'aria-label': `Paid by ${m.displayName || m.name}`,
        onChange: () => {
          if (cb.checked) selectedIds.add(m.id);
          else selectedIds.delete(m.id);
          render();
          onChange();
        }
      });

      const amtInput = guardNumericInput(el('input', {
        type: 'number',
        min: '0',
        step,
        placeholder: '0',
        disabled: !canEdit,
        value: amounts.get(m.id) ?? '',
        'aria-label': `Amount paid by ${m.displayName || m.name}`,
        onInput: () => {
          amounts.set(m.id, amtInput.value);
          if (Number(amtInput.value) > 0) {
            selectedIds.add(m.id);
            cb.checked = true;
          }
          onChange();
        }
      }));

      return el('div', { className: 'participant-chip' },
        el('div', { style: 'display:flex;align-items:center;gap:0.4rem;' },
          cb,
          el('span', { className: 'small strong', textContent: m.displayName || m.name })
        ),
        amtInput
      );
    });

    mount(
      container,
      el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.45rem;' },
        el('span', { className: 'xs strong', textContent: `Payer Contributions (${currency})` }),
        splitBtn
      ),
      el('div', { className: 'participant-grid' }, ...chips),
      el('div', { className: 'xs muted mt-sm', textContent: statusText })
    );
  }

  function serializePayers() {
    return [...selectedIds].map((memberId) => ({
      memberId,
      amount: amounts.get(memberId) || '0'
    }));
  }

  return { container, refresh: render, serializePayers };
}
