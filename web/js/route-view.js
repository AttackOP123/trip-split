/**
 * Route & Multi-Stop Planner view: interactive SVG route map, clean stop timeline,
 * per-leg travel mode selector, mid-route stop insertion, reordering, and stop insights.
 */

import { MEMBER_STATUS, TRAVEL_MODES, TRAVEL_MODE_LIST, TRIP_STATUS } from '/shared/constants.js';
import { cleanText, validateStopInput } from '/shared/validation.js';
import { closeModal, el, formatMoney, guardNumericInput, mount, openModal, padDateTimeLocal, svgEl } from './dom.js';
import { icon } from './icons.js';
import { state } from './store.js';

function renderRouteFlowchart(stops, insightsByStopId, spendByStop, baseCurrency, selectedStopId, onSelectStop) {
  if (!stops || stops.length === 0) return null;
  const nodeW = 148;
  const nodeH = 74;
  const gap = 86;
  const padX = 18;
  const padY = 24;
  const width = Math.max(640, padX * 2 + stops.length * nodeW + Math.max(0, stops.length - 1) * gap);
  const height = nodeH + padY * 2;
  const midY = padY + nodeH / 2;

  const connectors = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const x1 = padX + i * (nodeW + gap) + nodeW;
    const x2 = x1 + gap - 6;
    const mx = (x1 + x2) / 2;
    const mode = TRAVEL_MODES[stops[i].travelModeToNext] || TRAVEL_MODES.car;
    const legInfo = insightsByStopId.get(stops[i].id)?.legToNext;

    connectors.push(
      svgEl('line', {
        x1, y1: midY, x2: x2 - 4, y2: midY,
        stroke: 'var(--primary)', 'stroke-width': 2,
        'stroke-dasharray': mode.id === 'flight' ? '5 4' : 'none'
      }),
      svgEl('polygon', {
        points: `${x2},${midY} ${x2 - 7},${midY - 4} ${x2 - 7},${midY + 4}`,
        fill: 'var(--primary)'
      }),
      svgEl('rect', {
        x: mx - 28, y: midY - 19, width: 56, height: 17, rx: 8,
        fill: 'var(--surface)', stroke: 'var(--border)'
      }),
      svgEl('text', {
        x: mx, y: midY - 8, 'text-anchor': 'middle', fill: 'var(--primary)', 'font-size': 8.5, 'font-weight': 700
      }, mode.id.toUpperCase()),
      legInfo?.durationLabel
        ? svgEl('text', {
            x: mx, y: midY + 15, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': 8.5
          }, legInfo.distanceKm ? `~${legInfo.distanceKm}km · ${legInfo.durationLabel}` : legInfo.durationLabel)
        : null
    );
  }

  const nodes = stops.map((stop, idx) => {
    const x = padX + idx * (nodeW + gap);
    const isSelected = stop.id === selectedStopId;
    const isFirst = idx === 0;
    const isLast = idx === stops.length - 1;
    const tag = isFirst ? `${idx + 1} · ORIGIN` : isLast ? `${idx + 1} · DEST` : `${idx + 1} · STOP`;
    const stopSpend = spendByStop.get(stop.id) || 0;
    const metaText = [
      stop.durationHours > 0 ? `${stop.durationHours}h` : null,
      stopSpend > 0 ? formatMoney(stopSpend, baseCurrency) : null
    ].filter(Boolean).join(' · ') || 'Click for guide';

    const g = svgEl('g', { style: 'cursor:pointer;', tabindex: '0', role: 'button', 'aria-label': `Stop ${idx + 1}: ${stop.name}` },
      svgEl('title', {}, `${idx + 1}. ${stop.name}${stop.durationHours > 0 ? ` (${stop.durationHours}h)` : ''}${stopSpend > 0 ? ` · ${formatMoney(stopSpend, baseCurrency)}` : ''}`)
    );
    g.addEventListener('click', () => onSelectStop(stop.id));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelectStop(stop.id);
      }
    });

    g.appendChild(svgEl('rect', {
      x, y: padY, width: nodeW, height: nodeH, rx: 8,
      fill: isSelected ? 'var(--primary-soft)' : 'var(--surface)',
      stroke: isSelected ? 'var(--primary)' : 'var(--border-strong)',
      'stroke-width': isSelected ? 2 : 1.2
    }));
    g.appendChild(svgEl('text', {
      x: x + 10, y: padY + 19, fill: isSelected ? 'var(--primary)' : 'var(--text-muted)',
      'font-size': 8.5, 'font-weight': 700
    }, tag));
    g.appendChild(svgEl('text', {
      x: x + 10, y: padY + 39, fill: 'var(--text)',
      'font-size': 12, 'font-weight': 700
    }, stop.name.slice(0, 17)));
    g.appendChild(svgEl('text', {
      x: x + 10, y: padY + 58, fill: 'var(--text-muted)',
      'font-size': 9.5
    }, metaText.slice(0, 22)));
    return g;
  });

  return el('div', { className: 'route-svg-wrap' },
    svgEl('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', style: `min-width:${Math.min(width, 640)}px;`, role: 'img', 'aria-label': 'Interactive multi-stop route flowchart' },
      svgEl('title', {}, 'Trip Route Flowchart'),
      ...connectors,
      ...nodes
    )
  );
}

function openStopModal({ mode, stop = null, insertAt = null, stopsCount = 0, onSubmit }) {
  const nameInput = el('input', { id: 'modal-stop-name', type: 'text', maxlength: 80, value: stop?.name || '', required: true, placeholder: 'e.g. Ajmer' });
  const arrivalInput = el('input', { id: 'modal-stop-arr', type: 'datetime-local', value: padDateTimeLocal(stop?.arrivalAt) });
  const departureInput = el('input', { id: 'modal-stop-dep', type: 'datetime-local', value: padDateTimeLocal(stop?.departureAt) });
  const durationInput = guardNumericInput(el('input', { id: 'modal-stop-dur', type: 'number', min: 0, max: 720, step: 0.5, value: String(stop?.durationHours ?? 0) }));
  const travelModeSelect = el('select', { id: 'modal-stop-mode' },
    el('option', { value: '' }, 'None (last stop)'),
    TRAVEL_MODE_LIST.map((m) => el('option', { value: m.id, selected: stop?.travelModeToNext === m.id }, m.label))
  );
  const notesInput = el('textarea', { id: 'modal-stop-notes', maxlength: 600, placeholder: 'Stay check-in, dining spots, meetup notes...' }, stop?.notes || '');
  const errorBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });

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

  const { trip, stops, routeInsights = [], analytics, plannerItems = [] } = snap;
  const canEdit = Boolean(snap.viewer) && snap.viewer.status === MEMBER_STATUS.ACTIVE && trip.status === TRIP_STATUS.ACTIVE;
  const insightsByStop = new Map(routeInsights.map((r) => [r.stopId, r]));
  const spendByStop = new Map((analytics?.stopBreakdown || []).map((s) => [s.stopId, s.totalMinor]));

  const totalKm = routeInsights.reduce((sum, ins) => sum + (ins.legToNext?.distanceKm || 0), 0);
  const totalStayHours = Math.round(stops.reduce((sum, s) => sum + Number(s.durationHours || 0), 0) * 10) / 10;

  if (!state.selectedStopId || !stops.some((s) => s.id === state.selectedStopId)) {
    state.selectedStopId = stops[0]?.id || null;
  }

  const mapNode = renderRouteFlowchart(stops, insightsByStop, spendByStop, trip.baseCurrency, state.selectedStopId, (stopId) => {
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
        tabindex: '0',
        'aria-label': `Select stop ${idx + 1}: ${stop.name}`,
        onClick: () => {
          state.selectedStopId = stop.id;
          renderRouteView(container, handlers);
        },
        onKeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            state.selectedStopId = stop.id;
            renderRouteView(container, handlers);
          }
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
                  title: 'Move stop earlier', 'aria-label': `Move ${stop.name} earlier`,
                  onClick: () => handlers.onMoveStop(idx, idx - 1)
                }, icon('arrowUp', 14)),
                el('button', {
                  type: 'button', className: 'btn btn-ghost btn-sm', disabled: isLast,
                  title: 'Move stop later', 'aria-label': `Move ${stop.name} later`,
                  onClick: () => handlers.onMoveStop(idx, idx + 1)
                }, icon('arrowDown', 14)),
                el('button', {
                  type: 'button', className: 'btn btn-secondary btn-sm',
                  onClick: () => openStopModal({ mode: 'add', insertAt: idx + 1, stopsCount: stops.length, onSubmit: handlers.onAddStop })
                }, icon('plus', 13), 'After'),
                el('button', {
                  type: 'button', className: 'btn btn-ghost btn-sm',
                  onClick: () => openStopModal({ mode: 'edit', stop, onSubmit: (payload) => handlers.onUpdateStop(stop.id, payload) })
                }, icon('edit', 13), 'Edit'),
                stops.length > 2
                  ? el('button', {
                      type: 'button', className: 'btn btn-danger btn-sm',
                      'aria-label': `Remove ${stop.name}`,
                      onClick: () => handlers.onDeleteStop(stop.id)
                    }, icon('trash', 13))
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

      const activeModeId = stop.travelModeToNext || 'car';
      timelineItems.push(
        el('div', { className: 'leg-connector' },
          el('div', { className: 'xs', style: 'display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;' },
            icon(activeModeId, 14),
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
  const stopPlansCount = selectedStop ? plannerItems.filter((p) => p.stopId === selectedStop.id).length : 0;
  const stopSpent = selectedStop ? (spendByStop.get(selectedStop.id) || 0) : 0;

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
          el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.45rem;' },
            el('span', { className: 'pill pill-primary', textContent: selectedInsight.source === 'gemini+curated' ? 'AI + Curated' : 'Curated Guide' }),
            stopSpent > 0 ? el('span', { className: 'meta-chip', textContent: `Spent: ${formatMoney(stopSpent, trip.baseCurrency)}` }) : null,
            stopPlansCount > 0 ? el('span', { className: 'meta-chip', textContent: `${stopPlansCount} planned` }) : null
          ),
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

  const routeMetaSummary = [
    `${stops.length} stops`,
    totalKm > 0 ? `~${totalKm} km est.` : null,
    totalStayHours > 0 ? `${totalStayHours}h stay` : null
  ].filter(Boolean).join(' · ');

  const routeCard = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.8rem;' },
      el('div', {},
        el('h2', { textContent: `Multi-Stop Itinerary (${routeMetaSummary})` }),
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
