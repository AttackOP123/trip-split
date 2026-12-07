/**
 * Route & Multi-Stop Planner view: interactive SVG route map, clean stop timeline,
 * per-leg travel mode selector, mid-route stop insertion, reordering, and stop insights.
 */

import { TRAVEL_MODES, TRAVEL_MODE_LIST, TRIP_STATUS } from '/shared/constants.js';
import { cleanText, validateStopInput } from '/shared/validation.js';
import { closeModal, el, formatMoney, guardNumericInput, mount, openModal, svgEl } from './dom.js';
import { state } from './store.js';

function renderRouteSvgMap(stops, insightsByStopId, selectedStopId, onSelectStop) {
  if (!stops || stops.length === 0) return null;
  const width = 720;
  const height = 205;
  const padX = 64;
  const padY = 42;

  const points = stops.map((s, idx) => {
    const ins = insightsByStopId.get(s.id);
    return { stop: s, idx, lat: ins?.lat ?? 24 + idx * 0.8, lon: ins?.lon ?? 73 + idx * 1.2 };
  });

  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const spanLat = Math.max(0.25, maxLat - minLat);
  const spanLon = Math.max(0.25, maxLon - minLon);

  const coords = points.map((p, idx) => {
    const nx = points.length === 1 ? 0.5 : (p.lon - minLon) / spanLon;
    const ny = points.length === 1 ? 0.5 : 1 - (p.lat - minLat) / spanLat;
    const flowX = points.length === 1 ? 0.5 : idx / (points.length - 1);
    return {
      ...p,
      x: padX + (0.62 * nx + 0.38 * flowX) * (width - padX * 2),
      y: padY + ny * (height - padY * 2)
    };
  });

  const segments = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const mode = TRAVEL_MODES[a.stop.travelModeToNext] || TRAVEL_MODES.car;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    segments.push(
      svgEl('line', {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        stroke: 'var(--primary)', 'stroke-width': 2.4,
        'stroke-dasharray': mode.id === 'flight' ? '6 5' : 'none', opacity: 0.72
      }),
      svgEl('rect', {
        x: mx - 24, y: my - 9, width: 48, height: 17, rx: 8,
        fill: 'var(--surface)', stroke: 'var(--border)'
      }),
      svgEl('text', {
        x: mx, y: my + 3, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': 9, 'font-weight': 600
      }, mode.id.toUpperCase())
    );
  }

  const nodes = coords.map((pt, idx) => {
    const isSelected = pt.stop.id === selectedStopId;
    const g = svgEl('g', { style: 'cursor:pointer;', tabindex: '0', role: 'button', 'aria-label': `Stop ${idx + 1}: ${pt.stop.name}` });
    g.addEventListener('click', () => onSelectStop(pt.stop.id));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelectStop(pt.stop.id);
      }
    });

    g.appendChild(svgEl('circle', {
      cx: pt.x, cy: pt.y, r: isSelected ? 12 : 9.5,
      fill: isSelected ? 'var(--accent)' : 'var(--primary)',
      stroke: 'var(--surface)', 'stroke-width': 2.4
    }));
    g.appendChild(svgEl('text', {
      x: pt.x, y: pt.y + 3.5, 'text-anchor': 'middle', fill: '#ffffff', 'font-size': 9.5, 'font-weight': 700
    }, String(idx + 1)));
    const labelY = pt.y < 50 ? pt.y + 23 : pt.y - 15;
    g.appendChild(svgEl('text', {
      x: pt.x, y: labelY, 'text-anchor': 'middle', fill: 'var(--text)', 'font-size': 11, 'font-weight': isSelected ? 700 : 600
    }, pt.stop.name.slice(0, 18)));
    return g;
  });

  return el('div', { className: 'route-svg-wrap' },
    svgEl('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', role: 'img', 'aria-label': 'Interactive multi-stop route map' },
      svgEl('title', {}, 'Trip Route Map'),
      ...segments,
      ...nodes
    )
  );
}

function openStopModal({ mode, stop = null, insertAt = null, stopsCount = 0, onSubmit }) {
  const nameInput = el('input', { id: 'modal-stop-name', type: 'text', maxlength: 80, value: stop?.name || '', required: true, placeholder: 'e.g. Ajmer' });
  const arrivalInput = el('input', { id: 'modal-stop-arr', type: 'datetime-local', value: (stop?.arrivalAt || '').slice(0, 16) });
  const departureInput = el('input', { id: 'modal-stop-dep', type: 'datetime-local', value: (stop?.departureAt || '').slice(0, 16) });
  const durationInput = guardNumericInput(el('input', { id: 'modal-stop-dur', type: 'number', min: 0, max: 720, step: 0.5, value: String(stop?.durationHours ?? 0) }));
  const travelModeSelect = el('select', { id: 'modal-stop-mode' },
    el('option', { value: '' }, 'None (last stop)'),
    TRAVEL_MODE_LIST.map((m) => el('option', { value: m.id, selected: stop?.travelModeToNext === m.id }, m.label))
  );
  const notesInput = el('textarea', { id: 'modal-stop-notes', maxlength: 600, placeholder: 'Stay check-in, dining spots, meetup notes...' }, stop?.notes || '');
  const errorBox = el('div', { className: 'field-error field-full', hidden: true });

  let positionSelect = null;
  if (mode === 'add') {
    const options = [];
    for (let i = 0; i <= stopsCount; i++) {
      const label = i === 0 ? 'At Start (Position 1)' : i === stopsCount ? `At End (Position ${stopsCount + 1})` : `Insert at Position ${i + 1}`;
      options.push(el('option', { value: String(i), selected: insertAt === i }, label));
    }
    positionSelect = el('select', { id: 'modal-stop-pos' }, options);
  }

  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: mode === 'add' ? 'Add Stop' : 'Save Stop' });

  const form = el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      const payload = {
        name: cleanText(nameInput.value, 80),
        arrivalAt: arrivalInput.value || '',
        departureAt: departureInput.value || '',
        durationHours: Number(durationInput.value || 0),
        travelModeToNext: travelModeSelect.value || '',
        notes: notesInput.value.trim(),
        insertAt: positionSelect ? Number(positionSelect.value) : undefined
      };
      const check = validateStopInput(payload);
      if (check.error) {
        errorBox.textContent = check.error;
        errorBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        await onSubmit(payload);
        closeModal();
      } catch (err) {
        errorBox.textContent = err.message || 'Could not save stop.';
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('div', { className: 'field field-full' }, el('label', { for: 'modal-stop-name', textContent: 'Stop / City Name' }), nameInput),
    positionSelect ? el('div', { className: 'field field-full' }, el('label', { for: 'modal-stop-pos', textContent: 'Route Position' }), positionSelect) : null,
    el('div', { className: 'field' }, el('label', { for: 'modal-stop-arr', textContent: 'Planned Arrival' }), arrivalInput),
    el('div', { className: 'field' }, el('label', { for: 'modal-stop-dep', textContent: 'Planned Departure' }), departureInput),
    el('div', { className: 'field' }, el('label', { for: 'modal-stop-dur', textContent: 'Stay Duration (hours)' }), durationInput),
    el('div', { className: 'field' }, el('label', { for: 'modal-stop-mode', textContent: 'Travel Mode to Next' }), travelModeSelect),
    el('div', { className: 'field field-full' }, el('label', { for: 'modal-stop-notes', textContent: 'Notes' }), notesInput),
    errorBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  );

  openModal(mode === 'add' ? 'Add Route Stop' : `Edit Stop: ${stop.name}`, form);
}

export function renderRouteView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, stops, routeInsights = [], analytics } = snap;
  const canEdit = Boolean(snap.viewer) && trip.status === TRIP_STATUS.ACTIVE;
  const insightsByStop = new Map(routeInsights.map((r) => [r.stopId, r]));
  const spendByStop = new Map((analytics?.stopBreakdown || []).map((s) => [s.stopId, s.totalMinor]));

  if (!state.selectedStopId || !stops.some((s) => s.id === state.selectedStopId)) {
    state.selectedStopId = stops[0]?.id || null;
  }

  const mapNode = renderRouteSvgMap(stops, insightsByStop, state.selectedStopId, (stopId) => {
    state.selectedStopId = stopId;
    renderRouteView(container, handlers);
  });

  const timelineItems = [];
  stops.forEach((stop, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === stops.length - 1;
    const roleLabel = isFirst ? 'Origin' : isLast ? 'Destination' : `Stop ${idx + 1}`;
    const insight = insightsByStop.get(stop.id);
    const stopSpend = spendByStop.get(stop.id) || 0;

    timelineItems.push(
      el('article', {
        className: `stop-card ${stop.id === state.selectedStopId ? 'is-selected' : ''}`,
        onClick: () => {
          state.selectedStopId = stop.id;
          renderRouteView(container, handlers);
        }
      },
        el('div', { className: 'stop-head' },
          el('div', {},
            el('div', { style: 'display:flex;gap:0.4rem;align-items:center;flex-wrap:wrap;margin-bottom:0.2rem;' },
              el('span', { className: 'meta-chip strong', textContent: `${idx + 1}. ${roleLabel}` }),
              stop.durationHours > 0 ? el('span', { className: 'xs muted', textContent: `${stop.durationHours}h stay` }) : null,
              stopSpend > 0 ? el('span', { className: 'xs strong', textContent: `· ${formatMoney(stopSpend, trip.baseCurrency)} spent` }) : null
            ),
            el('h3', { textContent: stop.name }),
            el('p', {
              className: 'xs muted',
              textContent: [
                stop.arrivalAt ? `Arr: ${stop.arrivalAt.replace('T', ' ')}` : null,
                stop.departureAt ? `Dep: ${stop.departureAt.replace('T', ' ')}` : null
              ].filter(Boolean).join(' · ') || 'No arrival/departure set'
            }),
            stop.notes ? el('p', { className: 'small muted', textContent: stop.notes }) : null
          ),
          canEdit
            ? el('div', { className: 'stop-actions', onClick: (e) => e.stopPropagation() },
                el('button', {
                  type: 'button', className: 'btn btn-ghost btn-sm', disabled: isFirst,
                  title: 'Move stop earlier', onClick: () => handlers.onMoveStop(idx, idx - 1), textContent: '↑'
                }),
                el('button', {
                  type: 'button', className: 'btn btn-ghost btn-sm', disabled: isLast,
                  title: 'Move stop later', onClick: () => handlers.onMoveStop(idx, idx + 1), textContent: '↓'
                }),
                el('button', {
                  type: 'button', className: 'btn btn-secondary btn-sm',
                  onClick: () => openStopModal({ mode: 'add', insertAt: idx + 1, stopsCount: stops.length, onSubmit: handlers.onAddStop }),
                  textContent: '+ After'
                }),
                el('button', {
                  type: 'button', className: 'btn btn-ghost btn-sm',
                  onClick: () => openStopModal({ mode: 'edit', stop, onSubmit: (payload) => handlers.onUpdateStop(stop.id, payload) }),
                  textContent: 'Edit'
                }),
                stops.length > 2
                  ? el('button', {
                      type: 'button', className: 'btn btn-danger btn-sm',
                      onClick: () => handlers.onDeleteStop(stop.id), textContent: 'Remove'
                    })
                  : null
              )
            : null
        )
      )
    );

    if (!isLast) {
      const nextStop = stops[idx + 1];
      const legInfo = insight?.legToNext;
      const modeSelect = el('select', {
        'aria-label': `Travel mode from ${stop.name} to ${nextStop.name}`,
        disabled: !canEdit,
        onChange: (e) => handlers.onChangeLegMode(stop.id, e.target.value)
      },
        TRAVEL_MODE_LIST.map((m) =>
          el('option', { value: m.id, selected: (stop.travelModeToNext || 'car') === m.id }, m.label)
        )
      );

      timelineItems.push(
        el('div', { className: 'leg-connector' },
          el('div', { className: 'xs' },
            el('strong', { textContent: `${stop.name} → ${nextStop.name}` }),
            legInfo?.distanceKm ? el('span', { className: 'muted', textContent: ` · ~${legInfo.distanceKm} km (${legInfo.durationLabel})` }) : null
          ),
          el('div', { style: 'display:flex;align-items:center;gap:0.4rem;' },
            el('span', { className: 'xs muted', textContent: 'Via' }),
            modeSelect
          )
        )
      );
    }
  });

  const selectedStop = stops.find((s) => s.id === state.selectedStopId);
  const selectedInsight = selectedStop ? insightsByStop.get(selectedStop.id) : null;

  const insightPanel = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
      el('h2', { textContent: selectedStop ? `${selectedStop.name} Guide` : 'Stop Guide' }),
      el('button', {
        type: 'button', className: 'btn btn-ghost btn-sm',
        onClick: () => handlers.onRefreshAiInsights(),
        textContent: 'Refresh Tips'
      })
    ),
    selectedInsight
      ? el('div', { className: 'mt-sm' },
          el('p', { className: 'xs muted', textContent: selectedInsight.source === 'gemini+curated' ? 'AI + Curated Stop Intelligence' : 'Built-in Curated Stop Intelligence' }),
          el('h3', { className: 'mt-sm', textContent: 'Places to Visit' }),
          el('ul', { className: 'small' }, selectedInsight.places.map((p) => el('li', { textContent: p }))),
          el('h3', { className: 'mt-sm', textContent: 'Local Food & Dining' }),
          el('ul', { className: 'small' }, selectedInsight.foods.map((f) => el('li', { textContent: f }))),
          el('div', { className: 'card-inset mt-sm' },
            el('p', { className: 'xs strong', textContent: 'Travel Tip' }),
            el('p', { className: 'small muted', style: 'margin:0;', textContent: selectedInsight.tip })
          ),
          canEdit
            ? el('div', { className: 'mt-sm', style: 'display:flex;gap:0.5rem;flex-wrap:wrap;' },
                el('button', {
                  type: 'button', className: 'btn btn-secondary btn-sm',
                  onClick: () => handlers.onConvertPlannerToExpense({ stopId: selectedStop.id, title: `${selectedStop.name} ` }),
                  textContent: `+ Log Expense at ${selectedStop.name}`
                })
              )
            : null
        )
      : el('p', { className: 'muted small', textContent: 'Select any stop to view food & sightseeing tips.' })
  );

  const routeCard = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.8rem;' },
      el('div', {},
        el('h2', { textContent: `Multi-Stop Itinerary (${stops.length} stops)` }),
        el('p', { className: 'xs muted', textContent: 'Click any stop for local food & sightseeing tips, or adjust travel modes between legs.' })
      ),
      canEdit
        ? el('button', {
            type: 'button', className: 'btn btn-primary btn-sm',
            onClick: () => openStopModal({ mode: 'add', insertAt: Math.max(1, stops.length - 1), stopsCount: stops.length, onSubmit: handlers.onAddStop }),
            textContent: '+ Add Stop'
          })
        : null
    ),
    mapNode,
    el('div', {}, ...timelineItems)
  );

  mount(container, el('div', { className: 'split-layout' }, routeCard, insightPanel));
}
