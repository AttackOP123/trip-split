/**
 * Collaborative Food, Stay, Activity & Packing Checklist Planner view.
 * Allows planning, editing, status cycling, and 1-click expense conversion.
 */

import { MEMBER_STATUS, PLANNER_KINDS, PLANNER_KIND_LIST, PLANNER_STATUSES, TRIP_STATUS } from '/shared/constants.js';
import { fromMinorUnits, validatePlannerItemInput } from '/shared/validation.js';
import { el, formatMoney, getAmountStep, guardNumericInput, mount, openFormModal, showToast } from './dom.js';
import { icon } from './icons.js';
import { state } from './store.js';

const KIND_ICONS = {
  food: 'utensils',
  stay: 'bed',
  activity: 'compass',
  checklist: 'checkSquare'
};

const NEXT_STATUS = {
  planned: PLANNER_STATUSES.BOOKED,
  booked: PLANNER_STATUSES.DONE,
  done: PLANNER_STATUSES.PLANNED
};

function openEditPlannerModal(item, trip, stops, onSave) {
  const titleInput = el('input', { id: 'ep-title', type: 'text', maxlength: 100, value: item.title, required: true });
  const kindSelect = el('select', { id: 'ep-kind' }, PLANNER_KIND_LIST.map((k) => el('option', { value: k.id, selected: item.kind === k.id }, k.label)));
  const statusSelect = el('select', { id: 'ep-status' }, Object.values(PLANNER_STATUSES).map((st) => el('option', { value: st, selected: item.status === st }, st)));
  const stopSelect = el('select', { id: 'ep-stop' }, el('option', { value: '' }, 'Whole Trip / General'), stops.map((s) => el('option', { value: s.id, selected: item.stopId === s.id }, s.name)));
  const estInput = guardNumericInput(el('input', { id: 'ep-est', type: 'number', min: '0', step: getAmountStep(trip.baseCurrency), value: item.estimatedMinor > 0 ? String(fromMinorUnits(item.estimatedMinor, trip.baseCurrency)) : '' }));
  const notesInput = el('input', { id: 'ep-notes', type: 'text', maxlength: 200, value: item.notes || '' });

  openFormModal({
    title: 'Edit Plan Item',
    submitLabel: 'Save Item',
    fields: [
      el('div', { className: 'field field-full' }, el('label', { for: 'ep-title', textContent: 'Item Title' }), titleInput),
      el('div', { className: 'field' }, el('label', { for: 'ep-kind', textContent: 'Type' }), kindSelect),
      el('div', { className: 'field' }, el('label', { for: 'ep-status', textContent: 'Status' }), statusSelect),
      el('div', { className: 'field' }, el('label', { for: 'ep-stop', textContent: 'Stop' }), stopSelect),
      el('div', { className: 'field' }, el('label', { for: 'ep-est', textContent: `Est. Cost (${trip.baseCurrency})` }), estInput),
      el('div', { className: 'field field-full' }, el('label', { for: 'ep-notes', textContent: 'Notes' }), notesInput)
    ],
    onSubmit: async () => {
      const payload = { title: titleInput.value, kind: kindSelect.value, status: statusSelect.value, stopId: stopSelect.value || null, estimatedAmount: estInput.value, notes: notesInput.value };
      const check = validatePlannerItemInput(payload, trip.baseCurrency);
      if (check.error) throw new Error(check.error);
      await onSave(payload);
    }
  });
}

function buildAddPlannerCard({ trip, stops, viewer, canEdit, handlers }) {
  const titleInput = el('input', { id: 'plan-title', type: 'text', maxlength: 100, placeholder: 'e.g. Dal Baati dinner at LMB / Amber Fort tickets', required: true });
  const kindSelect = el('select', { id: 'plan-kind' }, PLANNER_KIND_LIST.map((k) => el('option', { value: k.id }, k.label)));
  const stopSelect = el('select', { id: 'plan-stop' }, el('option', { value: '' }, 'Whole Trip / General'), stops.map((s) => el('option', { value: s.id }, s.name)));
  const estInput = guardNumericInput(el('input', { id: 'plan-est', type: 'number', min: '0', step: getAmountStep(trip.baseCurrency), placeholder: 'Optional est. cost' }));
  const notesInput = el('input', { id: 'plan-notes', type: 'text', maxlength: 200, placeholder: 'Reservation time, dietary notes, or assignee' });
  const errorBox = el('div', { className: 'field-error', role: 'alert', hidden: true });
  const btnText = canEdit ? 'Add to Trip Plan' : (viewer?.status === MEMBER_STATUS.LEFT ? 'Read-Only (You Left Trip)' : 'Join Trip to Add Plans');

  return el('div', { className: 'card' },
    el('h2', { textContent: 'Add Food, Stay, Activity, or Checklist Item' }),
    el('p', { className: 'small muted', textContent: 'Coordinate restaurants, hotels, sightseeing, and shared packing tasks before logging bills.' }),
    el('form', {
      className: 'grid-form mt-sm', novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        errorBox.hidden = true;
        const payload = { title: titleInput.value, kind: kindSelect.value, stopId: stopSelect.value || null, estimatedAmount: estInput.value, notes: notesInput.value };
        const check = validatePlannerItemInput(payload, trip.baseCurrency);
        if (check.error) { errorBox.textContent = check.error; errorBox.hidden = false; return; }
        try { await handlers.onAddPlannerItem(payload); titleInput.value = ''; estInput.value = ''; notesInput.value = ''; } catch (err) { errorBox.textContent = err.message; errorBox.hidden = false; }
      }
    },
      el('div', { className: 'field field-full' }, el('label', { for: 'plan-title', textContent: 'Item / Place / Meal Name' }), titleInput),
      el('div', { className: 'field' }, el('label', { for: 'plan-kind', textContent: 'Type' }), kindSelect),
      el('div', { className: 'field' }, el('label', { for: 'plan-stop', textContent: 'Stop' }), stopSelect),
      el('div', { className: 'field' }, el('label', { for: 'plan-est', textContent: `Est. Cost (${trip.baseCurrency})` }), estInput),
      el('div', { className: 'field' }, el('label', { for: 'plan-notes', textContent: 'Notes' }), notesInput),
      el('div', { className: 'field field-full' }, errorBox),
      el('div', { className: 'field field-full' }, el('button', { type: 'submit', className: 'btn btn-primary', disabled: !canEdit, textContent: btnText }))
    )
  );
}

function buildCuratedFoodCard({ routeInsights, stopById, canEdit, onAddPlannerItem }) {
  return el('div', { className: 'card' },
    el('h2', { textContent: 'Local Food & Highlights Along Your Route' }),
    el('p', { className: 'small muted', textContent: 'One-click add local dishes or spots straight into your shared group plan.' }),
    el('div', { className: 'mt-sm' }, routeInsights.map((ins) => {
      const stop = stopById.get(ins.stopId);
      if (!stop) return null;
      return el('div', { className: 'list-row' },
        el('div', {}, el('div', { className: 'strong small', textContent: stop.name }), el('div', { className: 'xs muted', textContent: `Try: ${ins.foods.join(' · ')}` }), el('div', { className: 'xs muted', textContent: `Visit: ${ins.places.join(' · ')}` })),
        canEdit ? el('button', {
          type: 'button', className: 'btn btn-secondary btn-sm', textContent: '+ Plan Meal',
          onClick: async () => {
            try { await onAddPlannerItem({ title: `${ins.foods[0]} (${stop.name})`, kind: 'food', stopId: stop.id, notes: `Recommended dish in ${stop.name}` }); } catch (err) { showToast(err.message, 'error'); }
          }
        }) : null
      );
    }))
  );
}

function buildPlannerItemRow({ item, trip, stops, stopById, canEdit, handlers }) {
  const kindMeta = PLANNER_KINDS[item.kind] || PLANNER_KINDS.food;
  const stopName = item.stopId ? stopById.get(item.stopId)?.name : null;
  const statusPill = `pill ${item.status === PLANNER_STATUSES.DONE ? 'pill-success' : item.status === PLANNER_STATUSES.BOOKED ? 'pill-warning' : 'pill-muted'}`;
  const nextStatus = NEXT_STATUS[item.status] || PLANNER_STATUSES.PLANNED;

  return el('div', { className: 'list-row' },
    el('div', {},
      el('div', { style: 'display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem;align-items:center;' },
        el('span', { className: 'pill pill-primary' }, icon(KIND_ICONS[item.kind] || 'utensils', 12), kindMeta.label),
        el('span', { className: statusPill, textContent: item.status }),
        stopName ? el('span', { className: 'meta-chip', textContent: stopName }) : null
      ),
      el('div', { className: 'strong', textContent: item.title }),
      item.notes ? el('div', { className: 'xs muted', textContent: item.notes }) : null
    ),
    el('div', { className: 'stop-actions', style: 'align-items:center;' },
      item.estimatedMinor > 0 ? el('span', { className: 'small strong', textContent: formatMoney(item.estimatedMinor, trip.baseCurrency) }) : null,
      canEdit ? el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => handlers.onUpdatePlannerItem(item.id, { status: nextStatus }), textContent: `Mark ${nextStatus}` }) : null,
      canEdit ? el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': `Edit ${item.title}`, onClick: () => openEditPlannerModal(item, trip, stops, (patch) => handlers.onUpdatePlannerItem(item.id, patch)) }, icon('edit', 13), 'Edit') : null,
      canEdit ? el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onConvertPlannerToExpense({ title: item.title, category: kindMeta.expenseCategory, amount: item.estimatedMinor > 0 ? String(fromMinorUnits(item.estimatedMinor, trip.baseCurrency)) : '', stopId: item.stopId || '' }), textContent: 'Log Expense →' }) : null,
      canEdit ? el('button', { type: 'button', className: 'btn btn-danger btn-sm', 'aria-label': `Remove ${item.title}`, onClick: () => handlers.onDeletePlannerItem(item.id) }, icon('trash', 13)) : null
    )
  );
}

/**
 * Render the Food, Stay, Activity & Checklist Planner tab view.
 * @param {HTMLElement} container
 * @param {object} handlers
 */
export function renderPlannerView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, stops, plannerItems = [], routeInsights = [] } = snap;
  const canEdit = Boolean(snap.viewer) && snap.viewer.status === MEMBER_STATUS.ACTIVE && trip.status === TRIP_STATUS.ACTIVE;
  const stopById = new Map(stops.map((s) => [s.id, s]));
  const doneCount = plannerItems.filter((p) => p.status === PLANNER_STATUSES.DONE || p.status === PLANNER_STATUSES.BOOKED).length;
  const estTotalMinor = plannerItems.reduce((s, p) => s + Number(p.estimatedMinor || 0), 0);
  const progressPct = plannerItems.length > 0 ? Math.round((doneCount / plannerItems.length) * 100) : 0;

  const filterBtns = [{ id: 'all', label: 'All' }, ...PLANNER_KIND_LIST.map((k) => ({ id: k.id, label: k.label }))];
  const filterBar = el('div', { className: 'segmented' });
  const listMount = el('div', { className: 'mt-sm' });

  function renderBoardItems() {
    const activeFilter = state.plannerFilter || 'all';
    mount(filterBar, filterBtns.map((f) => el('button', { type: 'button', className: `seg-btn ${activeFilter === f.id ? 'is-active' : ''}`, onClick: () => { state.plannerFilter = f.id; renderBoardItems(); }, textContent: f.label })));
    const items = plannerItems.filter((p) => activeFilter === 'all' || p.kind === activeFilter);
    mount(listMount, items.length === 0 ? el('p', { className: 'muted small', textContent: 'No items in this category yet.' }) : items.map((item) => buildPlannerItemRow({ item, trip, stops, stopById, canEdit, handlers })));
  }

  const boardCard = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;' },
      el('div', {}, el('h2', { textContent: `Shared Food, Stay & Activity Board (${plannerItems.length})` }), plannerItems.length > 0 ? el('p', { className: 'xs muted', textContent: `${doneCount}/${plannerItems.length} booked or done${estTotalMinor > 0 ? ` · Est. Planned ${formatMoney(estTotalMinor, trip.baseCurrency)}` : ''}` }) : null),
      filterBar
    ),
    plannerItems.length > 0 ? el('div', { className: 'progress-track', style: 'margin-bottom:0.5rem;', role: 'progressbar', 'aria-label': 'Planner completion percentage', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': progressPct }, el('div', { className: 'progress-fill', style: `width:${progressPct}%;` })) : null,
    listMount
  );

  renderBoardItems();
  mount(container, boardCard, el('div', { className: 'split-layout-even' }, buildAddPlannerCard({ trip, stops, viewer: snap.viewer, canEdit, handlers }), buildCuratedFoodCard({ routeInsights, stopById, canEdit, onAddPlannerItem: handlers.onAddPlannerItem })));
}
