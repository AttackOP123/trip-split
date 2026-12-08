/**
 * All Trips Dashboard (Ongoing & Past Settled trips), Create/Edit Trip modals, and Join Trip modal.
 */

import { CURRENCY_LIST, TRAVEL_MODE_LIST, TRIP_STATUS } from '/shared/constants.js';
import { formatJoinCode, fromMinorUnits, normalizeDateInput, validateCreateTrip, validateJoinMember, validateUpdateTrip } from '/shared/validation.js';
import { api } from './api-client.js';
import {
  closeModal,
  el,
  formatMoney,
  getAmountStep,
  guardNumericInput,
  mount,
  openModal,
  showToast,
  toLocalDateInputValue,
  toLocalDateTimeInputValue
} from './dom.js';
import { state } from './store.js';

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
  const modeSel = el('select', { id: 'ct-mode' }, TRAVEL_MODE_LIST.map((m) => el('option', { value: m.id, selected: m.id === 'car' }, m.label)));
  const budgetInput = guardNumericInput(el('input', { id: 'ct-budget', type: 'number', min: '0', step: '0.01', placeholder: 'Optional budget' }));
  const errBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Create Trip' });

  curSel.addEventListener('change', () => {
    budgetInput.step = getAmountStep(curSel.value);
  });

  openModal('Create New Group Trip', el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      const payload = {
        name: nameInput.value,
        adminName: adminInput.value,
        origin: originInput.value,
        destination: destInput.value,
        startDate: startInput.value,
        endDate: endInput.value,
        baseCurrency: curSel.value,
        initialMode: modeSel.value,
        budget: budgetInput.value
      };
      const check = validateCreateTrip(payload);
      if (check.error) {
        errBox.textContent = check.error;
        errBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        const created = await api.createTrip(payload);
        closeModal();
        onTripCreated(created);
        showToast(`Created "${created.trip.name}" (Code: ${formatJoinCode(created.trip.joinCode)}).`);
      } catch (err) {
        errBox.textContent = err.message || 'Could not create trip.';
        errBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('div', { className: 'field' }, el('label', { for: 'ct-name', textContent: 'Trip Name' }), nameInput),
    el('div', { className: 'field' }, el('label', { for: 'ct-admin', textContent: 'Your Name (Admin)' }), adminInput),
    el('div', { className: 'field' }, el('label', { for: 'ct-origin', textContent: 'Origin' }), originInput),
    el('div', { className: 'field' }, el('label', { for: 'ct-dest', textContent: 'Destination' }), destInput),
    el('div', { className: 'field' }, el('label', { for: 'ct-start', textContent: 'Start Date' }), startInput),
    el('div', { className: 'field' }, el('label', { for: 'ct-end', textContent: 'End Date' }), endInput),
    el('div', { className: 'field' }, el('label', { for: 'ct-cur', textContent: 'Base Currency' }), curSel),
    el('div', { className: 'field' }, el('label', { for: 'ct-mode', textContent: 'First Leg Mode' }), modeSel),
    el('div', { className: 'field field-full' }, el('label', { for: 'ct-budget', textContent: 'Optional Trip Budget' }), budgetInput),
    errBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  ));
}

export function openEditTripModal(trip, onSave) {
  const nameInput = el('input', { id: 'et-name', type: 'text', maxlength: 80, value: trip.name, required: true });
  const startInput = el('input', { id: 'et-start', type: 'date', value: trip.startDate, required: true });
  const endInput = el('input', { id: 'et-end', type: 'date', value: trip.endDate, required: true });
  const curBudget = trip.budgetMinor > 0 ? String(fromMinorUnits(trip.budgetMinor, trip.baseCurrency)) : '';
  const budgetInput = guardNumericInput(el('input', {
    id: 'et-budget', type: 'number', min: '0', step: getAmountStep(trip.baseCurrency), value: curBudget, placeholder: '0'
  }));
  const errBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Save Changes' });

  openModal('Edit Trip Settings', el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      const payload = {
        name: nameInput.value,
        startDate: startInput.value,
        endDate: endInput.value,
        budget: budgetInput.value
      };
      const check = validateUpdateTrip(payload, trip.baseCurrency);
      if (check.error) {
        errBox.textContent = check.error;
        errBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        await onSave(payload);
        closeModal();
      } catch (err) {
        errBox.textContent = err.message || 'Could not update trip.';
        errBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('div', { className: 'field field-full' }, el('label', { for: 'et-name', textContent: 'Trip Name' }), nameInput),
    el('div', { className: 'field' }, el('label', { for: 'et-start', textContent: 'Start Date' }), startInput),
    el('div', { className: 'field' }, el('label', { for: 'et-end', textContent: 'End Date' }), endInput),
    el('div', { className: 'field field-full' }, el('label', { for: 'et-budget', textContent: `Trip Budget (${trip.baseCurrency})` }), budgetInput),
    errBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  ));
}

export function openJoinModal(trip, onJoined) {
  const nameInput = el('input', { id: 'jm-name', type: 'text', maxlength: 60, value: state.user?.name || '', placeholder: 'Your name', required: true });
  const dateInput = el('input', { id: 'jm-date', type: 'datetime-local', value: toLocalDateTimeInputValue(new Date()), required: true });
  const upiInput = el('input', { id: 'jm-upi', type: 'text', maxlength: 80, value: state.user?.upiId || '', placeholder: 'Optional UPI ID (name@upi)' });
  const errBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Join Trip' });
  const displayCode = formatJoinCode(trip.joinCode);

  openModal(`Join Trip ${displayCode}`, el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      const rawJoinedAt = normalizeDateInput(dateInput.value);
      if (!rawJoinedAt) {
        errBox.textContent = 'Please select a valid join date and time.';
        errBox.hidden = false;
        return;
      }
      const joinedAt = rawJoinedAt.length > 10 ? new Date(rawJoinedAt).toISOString() : rawJoinedAt;
      const payload = { name: nameInput.value, joinedAt, upiId: upiInput.value };
      const check = validateJoinMember(payload);
      if (check.error) {
        errBox.textContent = check.error;
        errBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        const res = await api.joinTrip(trip.joinCode, payload);
        closeModal();
        onJoined(res);
        showToast(`Joined ${res.trip.name} as ${res.viewer.name}!`);
      } catch (err) {
        errBox.textContent = err.message || 'Could not join trip.';
        errBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('p', { className: 'small muted field-full', textContent: 'Expenses dated before your arrival/join time are automatically skipped.' }),
    el('div', { className: 'field field-full' }, el('label', { for: 'jm-name', textContent: 'Your Name' }), nameInput),
    el('div', { className: 'field' },
      el('label', { for: 'jm-date', textContent: 'Arrival / Join Time' }),
      dateInput,
      el('div', { className: 'quick-select-bar mt-sm' },
        trip.startDate ? el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { dateInput.value = `${trip.startDate}T08:00`; }, textContent: 'Trip Start' }) : null,
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => { dateInput.value = toLocalDateTimeInputValue(new Date()); }, textContent: 'Now' })
      )
    ),
    el('div', { className: 'field' }, el('label', { for: 'jm-upi', textContent: 'UPI ID (optional)' }), upiInput),
    errBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  ));
}

function renderTripCard(t, onOpenTrip) {
  const isOngoing = t.status === TRIP_STATUS.ACTIVE;
  const pct = t.budgetMinor > 0 ? Math.min(100, Math.round(((t.totalMinor || 0) / t.budgetMinor) * 100)) : 0;
  const overBudget = t.budgetMinor > 0 && (t.totalMinor || 0) > t.budgetMinor;

  return el('article', { className: 'trip-card' },
    el('div', {},
      el('div', { className: 'trip-card-top' },
        el('div', {},
          el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.25rem;' },
            el('span', { className: `status-tag ${isOngoing ? 'status-active' : 'status-closed'}`, textContent: isOngoing ? 'Ongoing' : 'Settled' })
          ),
          el('h3', { textContent: t.name }),
          el('p', { className: 'xs muted', textContent: `${t.origin} → ${t.destination} · ${t.startDate} to ${t.endDate}` })
        )
      ),
      t.budgetMinor > 0
        ? el('div', { style: 'margin-top:0.35rem;' },
            el('div', { className: 'xs muted', style: 'display:flex;justify-content:space-between;' },
              el('span', { textContent: `Budget ${formatMoney(t.budgetMinor, t.baseCurrency)}` }),
              el('span', { className: overBudget ? 'text-negative' : '', textContent: `${Math.round(((t.totalMinor || 0) / t.budgetMinor) * 100)}% used` })
            ),
            el('div', {
              className: 'progress-track',
              role: 'progressbar',
              'aria-label': `${t.name} budget used percentage`,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': Math.min(100, pct)
            },
              el('div', { className: `progress-fill ${overBudget ? 'is-over' : pct >= 80 ? 'is-warn' : ''}`, style: `width:${pct}%;` })
            )
          )
        : null
    ),
    el('div', { className: 'trip-card-metrics' },
      el('div', {}, el('div', { className: 'xs muted', textContent: 'Total Spend' }), el('div', { className: 'strong', textContent: formatMoney(t.totalMinor || 0, t.baseCurrency) })),
      el('div', {}, el('div', { className: 'xs muted', textContent: 'Stops' }), el('div', { className: 'strong', textContent: String(t.stopCount || 0) })),
      el('div', {}, el('div', { className: 'xs muted', textContent: 'Members' }), el('div', { className: 'strong', textContent: String(t.memberCount || 0) }))
    ),
    el('div', { className: 'trip-card-footer' },
      el('span', { className: 'meta-chip mono', textContent: formatJoinCode(t.joinCode) }),
      el('button', {
        type: 'button',
        className: `btn btn-sm ${isOngoing ? 'btn-primary' : 'btn-secondary'}`,
        onClick: () => onOpenTrip(t.joinCode),
        textContent: isOngoing ? 'Open Trip →' : 'View Settlement →'
      })
    )
  );
}

export function renderTripsDirectory(onOpenTrip) {
  const dir = document.getElementById('trips-directory');
  const filter = state.lobbyFilter || 'all';
  const query = (state.lobbyQuery || '').trim().toLowerCase();
  const trips = (state.allTrips || []).filter((t) => {
    if (filter !== 'all' && t.status !== filter) return false;
    if (query) {
      const hay = `${t.name} ${t.origin} ${t.destination} ${t.joinCode}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (trips.length === 0) {
    mount(dir, el('div', { className: 'surface small muted', textContent: 'No trips match this filter. Create a new trip or clear your search.' }));
    return;
  }

  const ongoing = trips.filter((t) => t.status === TRIP_STATUS.ACTIVE);
  const past = trips.filter((t) => t.status === TRIP_STATUS.CLOSED);
  const blocks = [];

  if (ongoing.length > 0) {
    blocks.push(
      el('h2', { className: 'trips-section-title', textContent: `Ongoing & Active Trips (${ongoing.length})` }),
      el('div', { className: 'trips-grid' }, ongoing.map((t) => renderTripCard(t, onOpenTrip)))
    );
  }
  if (past.length > 0) {
    blocks.push(
      el('h2', { className: 'trips-section-title', textContent: `Past & Settled Trips (${past.length})` }),
      el('div', { className: 'trips-grid' }, past.map((t) => renderTripCard(t, onOpenTrip)))
    );
  }

  mount(dir, ...blocks);
}
