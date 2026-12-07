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

export function createSectionsBuilder({
  members,
  getExpenseDate,
  getAdminOverride,
  isAdmin,
  canEdit,
  getCurrency,
  initialSections = [],
  onSectionsChanged
}) {
  const container = el('div', { className: 'sections-stack' });

  function eligibleIdsForCurrentDate() {
    const expDate = getExpenseDate();
    const allowOverride = isAdmin && getAdminOverride();
    return members
      .filter((m) => isMemberEligibleForExpense(m, expDate) || allowOverride)
      .map((m) => m.id);
  }

  function makeSectionState(seed = null, idx = 0) {
    const currency = getCurrency();
    const elig = new Set(eligibleIdsForCurrentDate());
    const participantIds = new Set(
      Array.isArray(seed?.participantIds) && seed.participantIds.length > 0
        ? seed.participantIds
        : (seed?.mode === SECTION_MODES.MANUAL_EXACT
            ? (seed.exactSplits || []).map((s) => s.memberId)
            : seed?.mode === SECTION_MODES.AUTO_SHARES
            ? (seed.shareSplits || []).map((s) => s.memberId)
            : [...elig])
    );

    const exactAmounts = new Map();
    for (const sp of seed?.exactSplits || []) {
      const val = Number.isInteger(sp.shareMinor)
        ? String(fromMinorUnits(sp.shareMinor, currency))
        : String(sp.amount ?? '');
      exactAmounts.set(sp.memberId, val);
    }

    const shareWeights = new Map(members.map((m) => [m.id, '1']));
    for (const sp of seed?.shareSplits || []) {
      shareWeights.set(sp.memberId, String(sp.shares ?? '1'));
    }

    const amountStr = Number.isInteger(seed?.amountMinor)
      ? String(fromMinorUnits(seed.amountMinor, currency))
      : (seed?.amount ? String(seed.amount) : '');

    return {
      label: seed?.label || (idx === 0 ? 'Shared Items / Room' : idx === 1 ? 'Personal Add-ons' : `Section ${idx + 1}`),
      mode: seed?.mode || (idx === 1 ? SECTION_MODES.MANUAL_EXACT : SECTION_MODES.AUTO_EQUAL),
      amount: amountStr,
      participantIds,
      exactAmounts,
      shareWeights
    };
  }

  const sections = initialSections.length > 0
    ? initialSections.map((s, idx) => makeSectionState(s, idx))
    : [makeSectionState(null, 0), makeSectionState(null, 1)];

  function render() {
    const currency = getCurrency();
    const step = getAmountStep(currency);
    const expDate = getExpenseDate();
    const allowOverride = isAdmin && getAdminOverride();

    const cards = sections.map((sec, idx) => {
      const labelInput = el('input', {
        type: 'text', maxlength: 60, value: sec.label,
        placeholder: 'Section name (e.g. Room, Starters, Cab)',
        disabled: !canEdit,
        'aria-label': `Section ${idx + 1} name`,
        onInput: () => { sec.label = labelInput.value; onSectionsChanged(); }
      });

      const amtInput = guardNumericInput(el('input', {
        type: 'number', min: step, step, value: sec.amount, placeholder: '0',
        disabled: !canEdit,
        'aria-label': `Section ${idx + 1} amount (${currency})`,
        onInput: () => { sec.amount = amtInput.value; onSectionsChanged(); }
      }));

      const modeBar = el('div', { className: 'segmented', role: 'group', 'aria-label': `Split mode for section ${idx + 1}` },
        MODE_LABELS.map((m) =>
          el('button', {
            type: 'button',
            className: `seg-btn ${sec.mode === m.id ? 'is-active' : ''}`,
            disabled: !canEdit,
            onClick: () => {
              sec.mode = m.id;
              render();
              onSectionsChanged();
            },
            textContent: m.label
          })
        )
      );

      const chips = members.map((m) => {
        const eligible = isMemberEligibleForExpense(m, expDate);
        const disabled = !eligible && !allowOverride;
        if (disabled) sec.participantIds.delete(m.id);

        const cb = el('input', {
          type: 'checkbox',
          checked: sec.participantIds.has(m.id),
          disabled: disabled || !canEdit,
          'aria-label': `${m.name} in ${sec.label || `Section ${idx + 1}`}`,
          onChange: () => {
            if (cb.checked) sec.participantIds.add(m.id);
            else sec.participantIds.delete(m.id);
            onSectionsChanged();
          }
        });

        let extraInput = null;
        if (sec.mode === SECTION_MODES.MANUAL_EXACT) {
          extraInput = guardNumericInput(el('input', {
            type: 'number', min: '0', step, placeholder: '0',
            disabled: disabled || !canEdit,
            value: sec.exactAmounts.get(m.id) ?? '',
            'aria-label': `Manual amount for ${m.name} in ${sec.label || `Section ${idx + 1}`}`,
            onInput: () => {
              sec.exactAmounts.set(m.id, extraInput.value);
              if (Number(extraInput.value) > 0) {
                sec.participantIds.add(m.id);
                cb.checked = true;
              }
              onSectionsChanged();
            }
          }));
        } else if (sec.mode === SECTION_MODES.AUTO_SHARES) {
          extraInput = guardNumericInput(el('input', {
            type: 'number', min: '0', max: '100', step: '0.5', placeholder: '1',
            disabled: disabled || !canEdit,
            value: sec.shareWeights.get(m.id) ?? '1',
            'aria-label': `Shares for ${m.name} in ${sec.label || `Section ${idx + 1}`}`,
            onInput: () => {
              sec.shareWeights.set(m.id, extraInput.value);
              if (Number(extraInput.value) > 0) {
                sec.participantIds.add(m.id);
                cb.checked = true;
              }
              onSectionsChanged();
            }
          }));
        }

        return el('div', { className: 'participant-chip' },
          el('div', { style: 'display:flex;align-items:center;gap:0.4rem;' },
            cb,
            el('span', { className: `small ${disabled ? 'muted' : 'strong'}`, textContent: m.displayName || m.name })
          ),
          extraInput
        );
      });

      const secHeader = el('div', { className: 'section-card-head' },
        el('div', { style: 'flex:1;min-width:150px;' }, labelInput),
        el('div', { style: 'width:120px;' }, amtInput),
        sections.length > 1 && canEdit
          ? el('button', {
              type: 'button', className: 'btn btn-danger btn-sm',
              'aria-label': `Remove section ${idx + 1}`,
              onClick: () => { sections.splice(idx, 1); render(); onSectionsChanged(); }
            }, icon('trash', 13))
          : null
      );

      const secTools = el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin:0.45rem 0;' },
        modeBar,
        sec.mode === SECTION_MODES.MANUAL_EXACT && canEdit
          ? el('button', {
              type: 'button', className: 'btn btn-ghost btn-sm',
              onClick: () => {
                const secMinor = toMinorUnits(sec.amount, currency);
                const ids = [...sec.participantIds];
                if (!secMinor || secMinor <= 0 || ids.length === 0) return;
                const base = Math.floor(secMinor / ids.length);
                const rem = secMinor % ids.length;
                ids.forEach((id, i) => {
                  sec.exactAmounts.set(id, String(fromMinorUnits(base + (i < rem ? 1 : 0), currency)));
                });
                render();
                onSectionsChanged();
              },
              textContent: 'Fill Evenly'
            })
          : null
      );

      return el('div', { className: 'section-card' },
        secHeader,
        secTools,
        el('div', { className: 'participant-grid' }, ...chips)
      );
    });

    const addBtn = canEdit && sections.length < LIMITS.MAX_SECTIONS
      ? el('button', {
          type: 'button', className: 'btn btn-secondary btn-sm',
          onClick: () => {
            sections.push(makeSectionState(null, sections.length));
            render();
            onSectionsChanged();
          }
        }, icon('plus', 13), 'Add Bill Section')
      : null;

    const totalMinor = computeSubtotalMinor();
    const footerRow = el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
      addBtn,
      el('span', { className: 'xs strong muted', textContent: `Sections Subtotal: ${formatMoney(totalMinor, currency)}` })
    );

    mount(container, ...cards, footerRow);
  }

  function computeSubtotalMinor() {
    const currency = getCurrency();
    let total = 0;
    for (const sec of sections) {
      const m = toMinorUnits(sec.amount, currency);
      if (m && m > 0) total += m;
    }
    return total;
  }

  function getSubtotalMajorString() {
    const minor = computeSubtotalMinor();
    return minor > 0 ? String(fromMinorUnits(minor, getCurrency())) : '';
  }

  function serializeSections() {
    return sections.map((sec) => {
      const ids = [...sec.participantIds];
      return {
        label: sec.label,
        mode: sec.mode,
        amount: sec.amount,
        participantIds: ids,
        exactSplits: ids.map((id) => ({ memberId: id, amount: sec.exactAmounts.get(id) || '0' })),
        shareSplits: ids.map((id) => ({ memberId: id, shares: sec.shareWeights.get(id) ?? '1' }))
      };
    });
  }

  render();

  return {
    container,
    refresh: render,
    computeSubtotalMinor,
    getSubtotalMajorString,
    serializeSections
  };
}
