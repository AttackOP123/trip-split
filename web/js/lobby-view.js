/**
 * All Trips Dashboard (Ongoing & Past Settled trips), Create/Edit Trip modals, and Join Trip modal.
 */

import { CURRENCY_LIST, DEFAULT_TRAVEL_MODE, TRAVEL_MODE_LIST, TRIP_STATUS } from '/shared/constants.js';
import { formatJoinCode, fromMinorUnits, normalizeDateInput, validateCreateTrip, validateJoinMember, validateUpdateTrip } from '/shared/validation.js';
import { api } from './api-client.js';
import {
  el,
  formatMoney,
  getAmountStep,
  guardNumericInput,
  mount,
  openFormModal,
  showToast,
  toLocalDateInputValue,
  toLocalDateTimeInputValue
} from './dom.js';
import { state } from './store.js';

/**
 * Open the Create New Group Trip modal.
 * @param {(created: object) => void} onTripCreated
 */
export function openCreateTripModal(onTripCreated) {
  const today = toLocalDateInputValue(new Date());
  const endDefault = toLocalDateInputValue(new Date(Date.now() + 4 * 86400000));

  const nameInput = el('input', { id: 'ct-name', type: 'text', maxlength: 80, placeholder: 'e.g. Konkan Coast Roadtrip', required: true });
  const adminInput = el('input', { id: 'ct-admin', type: 'text', maxlength: 60, value: state.user?.name || '', placeholder: 'e.g. Aarav', required: true });
  const originInput = el('input', { id: 'ct-origin', type: 'text', maxlength: 80, placeholder: 'e.g. Pune', required: true });
  const destInput = el('input', { id: 'ct-dest', type: 'text', maxlength: 80, placeholder: 'e.g. Goa', required: true });
  const startInput = el('input', { id: 'ct-start', type: 'date', value: today, required: true });
  const endInput = el('input', { id: 'ct-end', type: 'date', value: endDefault, required: true });
  const curSel = el('select', { id: 'ct-cur' }, CURRENCY_LIST.map((c) => el('option', { value: c.code, selected: c.code === 'INR' }, `${c.code} — ${c.name}`)));
  const modeSel = el('select', { id: 'ct-mode' }, TRAVEL_MODE_LIST.map((m) => el('option', { value: m.id, selected: m.id === DEFAULT_TRAVEL_MODE }, m.label)));
  const budgetInput = guardNumericInput(el('input', { id: 'ct-budget', type: 'number', min: '0', step: '0.01', placeholder: 'Optional budget' }));
  curSel.addEventListener('change', () => { budgetInput.step = getAmountStep(curSel.value); });

  openFormModal({
    title: 'Create New Group Trip',
    submitLabel: 'Create Trip',
    fields: [
      el('div', { className: 'field' }, el('label', { for: 'ct-name', textContent: 'Trip Name' }), nameInput),
      el('div', { className: 'field' }, el('label', { for: 'ct-admin', textContent: 'Your Name (Admin)' }), adminInput),
      el('div', { className: 'field' }, el('label', { for: 'ct-origin', textContent: 'Origin' }), originInput),
      el('div', { className: 'field' }, el('label', { for: 'ct-dest', textContent: 'Destination' }), destInput),
      el('div', { className: 'field' }, el('label', { for: 'ct-start', textContent: 'Start Date' }), startInput),
      el('div', { className: 'field' }, el('label', { for: 'ct-end', textContent: 'End Date' }), endInput),
      el('div', { className: 'field' }, el('label', { for: 'ct-cur', textContent: 'Base Currency' }), curSel),
      el('div', { className: 'field' }, el('label', { for: 'ct-mode', textContent: 'First Leg Mode' }), modeSel),
      el('div', { className: 'field field-full' }, el('label', { for: 'ct-budget', textContent: 'Optional Trip Budget' }), budgetInput)
    ],
    onSubmit: async () => {
      const payload = { name: nameInput.value, adminName: adminInput.value, origin: originInput.value, destination: destInput.value, startDate: startInput.value, endDate: endInput.value, baseCurrency: curSel.value, initialMode: modeSel.value, budget: budgetInput.value };
      const check = validateCreateTrip(payload);
      if (check.error) throw new Error(check.error);
      const created = await api.createTrip(payload);
      onTripCreated(created);
      showToast(`Created "${created.trip.name}" (Code: ${formatJoinCode(created.trip.joinCode)}).`);
    }
  });
}

/**
 * Open the Edit Trip Settings modal.
 * @param {object} trip
 * @param {(patch: object) => Promise<void>} onSave
 */
export function openEditTripModal(trip, onSave) {
  const nameInput = el('input', { id: 'et-name', type: 'text', maxlength: 80, value: trip.name, required: true });
  const startInput = el('input', { id: 'et-start', type: 'date', value: trip.startDate, required: true });
  const endInput = el('input', { id: 'et-end', type: 'date', value: trip.endDate, required: true });
  const curBudget = trip.budgetMinor > 0 ? String(fromMinorUnits(trip.budgetMinor, trip.baseCurrency)) : '';
  const budgetInput = guardNumericInput(el('input', { id: 'et-budget', type: 'number', min: '0', step: getAmountStep(trip.baseCurrency), value: curBudget, placeholder: '0' }));

  openFormModal({
    title: 'Edit Trip Settings',
    submitLabel: 'Save Changes',
    fields: [
      el('div', { className: 'field field-full' }, el('label', { for: 'et-name', textContent: 'Trip Name' }), nameInput),
      el('div', { className: 'field' }, el('label', { for: 'et-start', textContent: 'Start Date' }), startInput),
      el('div', { className: 'field' }, el('label', { for: 'et-end', textContent: 'End Date' }), endInput),
      el('div', { className: 'field field-full' }, el('label', { for: 'et-budget', textContent: `Trip Budget (${trip.baseCurrency})` }), budgetInput)
    ],
    onSubmit: async () => {
      const payload = { name: nameInput.value, startDate: startInput.value, endDate: endInput.value, budget: budgetInput.value };
      const check = validateUpdateTrip(payload, trip.baseCurrency);
      if (check.error) throw new Error(check.error);
      await onSave(payload);
    }
  });
}

/**
 * Open the Join Trip modal with arrival/join timestamp and optional UPI ID.
 * @param {object} trip
 * @param {(res: object) => void} onJoined
 */
export function openJoinModal(trip, onJoined) {
  const nameInput = el('input', { id: 'jm-name', type: 'text', maxlength: 60, value: state.user?.name || '', placeholder: 'Your name', required: true });
  const dateInput = el('input', { id: 'jm-date', type: 'datetime-local', value: toLocalDateTimeInputValue(new Date()), required: true });
  const upiInput = el('input', { id: 'jm-upi', type: 'text', maxlength: 80, value: state.user?.upiId || '', placeholder: 'Optional UPI ID (name@upi)' });

  openFormModal({
    title: `Join Trip ${formatJoinCode(trip.joinCode)}`,
    introNode: el('p', { className: 'small muted field-full', textContent: 'Expenses dated before your arrival/join time are automatically skipped.' }),
    submitLabel: 'Join Trip',
    fields: [
      el('div', { className: 'field field-full' }, el('label', { for: 'jm-name', textContent: 'Your Name' }), nameInput),
      el('div', { className: 'field' },
        el('label', { for: 'jm-date', textContent: 'Arrival / Join Time' }), dateInput,
        el('div', { className: 'quick-select-bar mt-sm' },
          trip.startDate ? el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { dateInput.value = `${trip.startDate}T08:00`; }, textContent: 'Trip Start' }) : null,
          el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { dateInput.value = toLocalDateTimeInputValue(new Date()); }, textContent: 'Now' })
        )
      ),
      el('div', { className: 'field' }, el('label', { for: 'jm-upi', textContent: 'UPI ID (optional)' }), upiInput)
    ],
    onSubmit: async () => {
      const rawJoinedAt = normalizeDateInput(dateInput.value);
      if (!rawJoinedAt) throw new Error('Please select a valid join date and time.');
      const joinedAt = rawJoinedAt.length > 10 ? new Date(rawJoinedAt).toISOString() : rawJoinedAt;
      const payload = { name: nameInput.value, joinedAt, upiId: upiInput.value };
      const check = validateJoinMember(payload);
      if (check.error) throw new Error(check.error);
      const res = await api.joinTrip(trip.joinCode, payload);
      onJoined(res);
      showToast(`Joined ${res.trip.name} as ${res.viewer.name}!`);
    }
  });
}

function renderTripCard(t, onOpenTrip) {
  const isOngoing = t.status === TRIP_STATUS.ACTIVE;
  const pct = t.budgetMinor > 0 ? Math.min(100, Math.round(((t.totalMinor || 0) / t.budgetMinor) * 100)) : 0;
  const overBudget = t.budgetMinor > 0 && (t.totalMinor || 0) > t.budgetMinor;

  const budgetBlock = t.budgetMinor > 0
    ? el('div', { style: 'margin-top:0.35rem;' },
        el('div', { className: 'xs muted', style: 'display:flex;justify-content:space-between;' },
          el('span', { textContent: `Budget ${formatMoney(t.budgetMinor, t.baseCurrency)}` }),
          el('span', { className: overBudget ? 'text-negative' : '', textContent: `${Math.round(((t.totalMinor || 0) / t.budgetMinor) * 100)}% used` })
        ),
        el('div', { className: 'progress-track', role: 'progressbar', 'aria-label': `${t.name} budget used percentage`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.min(100, pct) },
          el('div', { className: `progress-fill ${overBudget ? 'is-over' : pct >= 80 ? 'is-warn' : ''}`, style: `width:${pct}%;` })
        )
      )
    : null;

  return el('article', { className: 'trip-card' },
    el('div', {},
      el('div', { className: 'trip-card-top' },
        el('div', {},
          el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.25rem;' }, el('span', { className: `status-tag ${isOngoing ? 'status-active' : 'status-closed'}`, textContent: isOngoing ? 'Ongoing' : 'Settled' })),
          el('h3', { textContent: t.name }),
          el('p', { className: 'xs muted', textContent: `${t.origin} → ${t.destination} · ${t.startDate} to ${t.endDate}` })
        )
      ),
      budgetBlock
    ),
    el('div', { className: 'trip-card-metrics' },
      el('div', {}, el('div', { className: 'xs muted', textContent: 'Total Spend' }), el('div', { className: 'strong', textContent: formatMoney(t.totalMinor || 0, t.baseCurrency) })),
      el('div', {}, el('div', { className: 'xs muted', textContent: 'Stops' }), el('div', { className: 'strong', textContent: String(t.stopCount || 0) })),
      el('div', {}, el('div', { className: 'xs muted', textContent: 'Members' }), el('div', { className: 'strong', textContent: String(t.memberCount || 0) }))
    ),
    el('div', { className: 'trip-card-footer' },
      el('span', { className: 'meta-chip mono', textContent: formatJoinCode(t.joinCode) }),
      el('button', { type: 'button', className: `btn btn-sm ${isOngoing ? 'btn-primary' : 'btn-secondary'}`, onClick: () => onOpenTrip(t.joinCode), textContent: isOngoing ? 'Open Trip →' : 'View Settlement →' })
    )
  );
}

/**
 * Render the filterable All Trips directory in the lobby.
 * @param {(joinCode: string) => void} onOpenTrip
 */
export function renderTripsDirectory(onOpenTrip) {
  const dir = document.getElementById('trips-directory');
  const filter = state.lobbyFilter || 'all';
  const query = (state.lobbyQuery || '').trim().toLowerCase();
  const trips = (state.allTrips || []).filter((t) => {
    if (filter !== 'all' && t.status !== filter) return false;
    return !query || `${t.name} ${t.origin} ${t.destination} ${t.joinCode}`.toLowerCase().includes(query);
  });

  if (trips.length === 0) {
    mount(dir, el('div', { className: 'surface small muted', textContent: 'No trips match this filter. Create a new trip or clear your search.' }));
    return;
  }

  const ongoing = trips.filter((t) => t.status === TRIP_STATUS.ACTIVE);
  const past = trips.filter((t) => t.status === TRIP_STATUS.CLOSED);
  const blocks = [];
  if (ongoing.length > 0) blocks.push(el('h2', { className: 'trips-section-title', textContent: `Ongoing & Active Trips (${ongoing.length})` }), el('div', { className: 'trips-grid' }, ongoing.map((t) => renderTripCard(t, onOpenTrip))));
  if (past.length > 0) blocks.push(el('h2', { className: 'trips-section-title', textContent: `Past & Settled Trips (${past.length})` }), el('div', { className: 'trips-grid' }, past.map((t) => renderTripCard(t, onOpenTrip))));
  mount(dir, ...blocks);
}
