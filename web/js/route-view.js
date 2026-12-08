/**
 * Route & Multi-Stop Planner view: interactive SVG route map, clean stop timeline,
 * per-leg travel mode selector, mid-route stop insertion, reordering, and stop insights.
 */

import { DEFAULT_TRAVEL_MODE, MEMBER_STATUS, TRAVEL_MODES, TRAVEL_MODE_LIST, TRIP_STATUS } from '/shared/constants.js';
import { cleanText, validateStopInput } from '/shared/validation.js';
import { el, formatMoney, guardNumericInput, mount, openFormModal, padDateTimeLocal, svgEl } from './dom.js';
import { icon } from './icons.js';
import { state } from './store.js';

const FLOWCHART = {
  NODE_W: 148,
  NODE_H: 74,
  GAP: 86,
  PAD_X: 18,
  PAD_Y: 24,
  MIN_WIDTH: 640
};

function buildFlowchartConnectors(stops, insightsByStopId) {
  const { NODE_W, NODE_H, GAP, PAD_X, PAD_Y } = FLOWCHART;
  const midY = PAD_Y + NODE_H / 2;
  const connectors = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const x1 = PAD_X + i * (NODE_W + GAP) + NODE_W;
    const x2 = x1 + GAP - 6;
    const mx = (x1 + x2) / 2;
    const mode = TRAVEL_MODES[stops[i].travelModeToNext] || TRAVEL_MODES[DEFAULT_TRAVEL_MODE];
    const legInfo = insightsByStopId.get(stops[i].id)?.legToNext;
    connectors.push(
      svgEl('line', { x1, y1: midY, x2: x2 - 4, y2: midY, stroke: 'var(--primary)', 'stroke-width': 2, 'stroke-dasharray': mode.id === 'flight' ? '5 4' : 'none' }),
      svgEl('polygon', { points: `${x2},${midY} ${x2 - 7},${midY - 4} ${x2 - 7},${midY + 4}`, fill: 'var(--primary)' }),
      svgEl('rect', { x: mx - 28, y: midY - 19, width: 56, height: 17, rx: 8, fill: 'var(--surface)', stroke: 'var(--border)' }),
      svgEl('text', { x: mx, y: midY - 8, 'text-anchor': 'middle', fill: 'var(--primary)', 'font-size': 8.5, 'font-weight': 700 }, mode.id.toUpperCase()),
      legInfo?.durationLabel
        ? svgEl('text', { x: mx, y: midY + 15, 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': 8.5 }, legInfo.distanceKm ? `~${legInfo.distanceKm}km · ${legInfo.durationLabel}` : legInfo.durationLabel)
        : null
    );
  }
  return connectors;
}

function buildFlowchartNode({ stop, idx, totalStops, spendByStop, baseCurrency, selectedStopId, onSelectStop }) {
  const { NODE_W, NODE_H, GAP, PAD_X, PAD_Y } = FLOWCHART;
  const x = PAD_X + idx * (NODE_W + GAP);
  const isSelected = stop.id === selectedStopId;
  const tag = idx === 0 ? `${idx + 1} · ORIGIN` : idx === totalStops - 1 ? `${idx + 1} · DEST` : `${idx + 1} · STOP`;
  const stopSpend = spendByStop.get(stop.id) || 0;
  const metaText = [stop.durationHours > 0 ? `${stop.durationHours}h` : null, stopSpend > 0 ? formatMoney(stopSpend, baseCurrency) : null].filter(Boolean).join(' · ') || 'Click for guide';
  const titleTip = `${idx + 1}. ${stop.name}${stop.durationHours > 0 ? ` (${stop.durationHours}h)` : ''}${stopSpend > 0 ? ` · ${formatMoney(stopSpend, baseCurrency)}` : ''}`;

  const g = svgEl('g', { style: 'cursor:pointer;', tabindex: '0', role: 'button', 'aria-label': `Stop ${idx + 1}: ${stop.name}` }, svgEl('title', {}, titleTip));
  g.addEventListener('click', () => onSelectStop(stop.id));
  g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectStop(stop.id); } });
  g.append(
    svgEl('rect', { x, y: PAD_Y, width: NODE_W, height: NODE_H, rx: 8, fill: isSelected ? 'var(--primary-soft)' : 'var(--surface)', stroke: isSelected ? 'var(--primary)' : 'var(--border-strong)', 'stroke-width': isSelected ? 2 : 1.2 }),
    svgEl('text', { x: x + 10, y: PAD_Y + 19, fill: isSelected ? 'var(--primary)' : 'var(--text-muted)', 'font-size': 8.5, 'font-weight': 700 }, tag),
    svgEl('text', { x: x + 10, y: PAD_Y + 39, fill: 'var(--text)', 'font-size': 12, 'font-weight': 700 }, stop.name.slice(0, 17)),
    svgEl('text', { x: x + 10, y: PAD_Y + 58, fill: 'var(--text-muted)', 'font-size': 9.5 }, metaText.slice(0, 22))
  );
  return g;
}

function renderRouteFlowchart(stops, insightsByStopId, spendByStop, baseCurrency, selectedStopId, onSelectStop) {
  if (!stops || stops.length === 0) return null;
  const { NODE_W, NODE_H, GAP, PAD_X, PAD_Y, MIN_WIDTH } = FLOWCHART;
  const width = Math.max(MIN_WIDTH, PAD_X * 2 + stops.length * NODE_W + Math.max(0, stops.length - 1) * GAP);
  const height = NODE_H + PAD_Y * 2;
  const connectors = buildFlowchartConnectors(stops, insightsByStopId);
  const nodes = stops.map((stop, idx) => buildFlowchartNode({ stop, idx, totalStops: stops.length, spendByStop, baseCurrency, selectedStopId, onSelectStop }));
  return el('div', { className: 'route-svg-wrap' },
    svgEl('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', style: `min-width:${Math.min(width, MIN_WIDTH)}px;`, role: 'img', 'aria-label': 'Interactive multi-stop route flowchart' },
      svgEl('title', {}, 'Trip Route Flowchart'), ...connectors, ...nodes
    )
  );
}

function openStopModal({ mode, stop = null, insertAt = null, stopsCount = 0, onSubmit }) {
  const nameInput = el('input', { id: 'modal-stop-name', type: 'text', maxlength: 80, value: stop?.name || '', required: true, placeholder: 'e.g. Ajmer' });
  const arrivalInput = el('input', { id: 'modal-stop-arr', type: 'datetime-local', value: padDateTimeLocal(stop?.arrivalAt) });
  const departureInput = el('input', { id: 'modal-stop-dep', type: 'datetime-local', value: padDateTimeLocal(stop?.departureAt) });
  const durationInput = guardNumericInput(el('input', { id: 'modal-stop-dur', type: 'number', min: 0, max: 720, step: 0.5, value: String(stop?.durationHours ?? 0) }));
  const travelModeSelect = el('select', { id: 'modal-stop-mode' }, el('option', { value: '' }, 'None (last stop)'), TRAVEL_MODE_LIST.map((m) => el('option', { value: m.id, selected: stop?.travelModeToNext === m.id }, m.label)));
  const notesInput = el('textarea', { id: 'modal-stop-notes', maxlength: 600, placeholder: 'Stay check-in, dining spots, meetup notes...' }, stop?.notes || '');
  const positionSelect = mode === 'add'
    ? el('select', { id: 'modal-stop-pos' }, Array.from({ length: stopsCount + 1 }, (_, i) => el('option', { value: String(i), selected: insertAt === i }, i === 0 ? 'At Start (Position 1)' : i === stopsCount ? `At End (Position ${stopsCount + 1})` : `Insert at Position ${i + 1}`)))
    : null;

  openFormModal({
    title: mode === 'add' ? 'Add Route Stop' : `Edit Stop: ${stop.name}`,
    submitLabel: mode === 'add' ? 'Add Stop' : 'Save Stop',
    fields: [
      el('div', { className: 'field field-full' }, el('label', { for: 'modal-stop-name', textContent: 'Stop / City Name' }), nameInput),
      positionSelect ? el('div', { className: 'field field-full' }, el('label', { for: 'modal-stop-pos', textContent: 'Route Position' }), positionSelect) : null,
      el('div', { className: 'field' }, el('label', { for: 'modal-stop-arr', textContent: 'Planned Arrival' }), arrivalInput),
      el('div', { className: 'field' }, el('label', { for: 'modal-stop-dep', textContent: 'Planned Departure' }), departureInput),
      el('div', { className: 'field' }, el('label', { for: 'modal-stop-dur', textContent: 'Stay Duration (hours)' }), durationInput),
      el('div', { className: 'field' }, el('label', { for: 'modal-stop-mode', textContent: 'Travel Mode to Next' }), travelModeSelect),
      el('div', { className: 'field field-full' }, el('label', { for: 'modal-stop-notes', textContent: 'Notes' }), notesInput)
    ],
    onSubmit: async () => {
      const payload = { name: cleanText(nameInput.value, 80), arrivalAt: arrivalInput.value || '', departureAt: departureInput.value || '', durationHours: Number(durationInput.value || 0), travelModeToNext: travelModeSelect.value || '', notes: notesInput.value.trim(), insertAt: positionSelect ? Number(positionSelect.value) : undefined };
      const check = validateStopInput(payload);
      if (check.error) throw new Error(check.error);
      await onSubmit(payload);
    }
  });
}

function buildStopTimelineCard({ stop, idx, totalStops, selectedStopId, stopSpend, baseCurrency, canEdit, container, handlers }) {
  const isFirst = idx === 0;
  const isLast = idx === totalStops - 1;
  const roleLabel = isFirst ? 'Origin' : isLast ? 'Destination' : `Stop ${idx + 1}`;
  const scheduleText = [stop.arrivalAt ? `Arr: ${stop.arrivalAt.replace('T', ' ')}` : null, stop.departureAt ? `Dep: ${stop.departureAt.replace('T', ' ')}` : null].filter(Boolean).join(' · ') || 'No arrival/departure set';
  const selectStop = () => { state.selectedStopId = stop.id; renderRouteView(container, handlers); };

  const actions = canEdit ? el('div', { className: 'stop-actions', onClick: (e) => e.stopPropagation() },
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', disabled: isFirst, title: 'Move stop earlier', 'aria-label': `Move ${stop.name} earlier`, onClick: () => handlers.onMoveStop(idx, idx - 1) }, icon('arrowUp', 14)),
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', disabled: isLast, title: 'Move stop later', 'aria-label': `Move ${stop.name} later`, onClick: () => handlers.onMoveStop(idx, idx + 1) }, icon('arrowDown', 14)),
    el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => openStopModal({ mode: 'add', insertAt: idx + 1, stopsCount: totalStops, onSubmit: handlers.onAddStop }) }, icon('plus', 13), 'After'),
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openStopModal({ mode: 'edit', stop, onSubmit: (payload) => handlers.onUpdateStop(stop.id, payload) }) }, icon('edit', 13), 'Edit'),
    totalStops > 2 ? el('button', { type: 'button', className: 'btn btn-danger btn-sm', 'aria-label': `Remove ${stop.name}`, onClick: () => handlers.onDeleteStop(stop.id) }, icon('trash', 13)) : null
  ) : null;

  return el('article', {
    className: `stop-card ${stop.id === selectedStopId ? 'is-selected' : ''}`, tabindex: '0', 'aria-label': `Select stop ${idx + 1}: ${stop.name}`,
    onClick: selectStop, onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectStop(); } }
  },
    el('div', { className: 'stop-head' },
      el('div', {},
        el('div', { style: 'display:flex;gap:0.4rem;align-items:center;flex-wrap:wrap;margin-bottom:0.2rem;' },
          el('span', { className: 'meta-chip strong', textContent: `${idx + 1}. ${roleLabel}` }),
          stop.durationHours > 0 ? el('span', { className: 'xs muted', textContent: `${stop.durationHours}h stay` }) : null,
          stopSpend > 0 ? el('span', { className: 'xs strong', textContent: `· ${formatMoney(stopSpend, baseCurrency)} spent` }) : null
        ),
        el('h3', { textContent: stop.name }),
        el('p', { className: 'xs muted', textContent: scheduleText }),
        stop.notes ? el('p', { className: 'small muted', textContent: stop.notes }) : null
      ),
      actions
    )
  );
}

function buildLegConnector({ stop, nextStop, insight, canEdit, onChangeLegMode }) {
  const activeModeId = stop.travelModeToNext || DEFAULT_TRAVEL_MODE;
  const legInfo = insight?.legToNext;
  const modeSelect = el('select', {
    'aria-label': `Travel mode from ${stop.name} to ${nextStop.name}`, disabled: !canEdit,
    onChange: (e) => onChangeLegMode(stop.id, e.target.value)
  }, TRAVEL_MODE_LIST.map((m) => el('option', { value: m.id, selected: activeModeId === m.id }, m.label)));

  return el('div', { className: 'leg-connector' },
    el('div', { className: 'xs', style: 'display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;' },
      icon(activeModeId, 14),
      el('strong', { textContent: `${stop.name} → ${nextStop.name}` }),
      legInfo?.distanceKm ? el('span', { className: 'muted', textContent: ` · ~${legInfo.distanceKm} km (${legInfo.durationLabel})` }) : null
    ),
    el('div', { style: 'display:flex;align-items:center;gap:0.4rem;' }, el('span', { className: 'xs muted', textContent: 'Via' }), modeSelect)
  );
}

function buildStopInsightPanel({ selectedStop, selectedInsight, stopSpent, stopPlansCount, baseCurrency, canEdit, handlers }) {
  return el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
      el('h2', { textContent: selectedStop ? `${selectedStop.name} Guide` : 'Stop Guide' }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => handlers.onRefreshAiInsights(), textContent: 'Refresh Tips' })
    ),
    selectedInsight
      ? el('div', { className: 'mt-sm' },
          el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.45rem;' },
            el('span', { className: 'pill pill-primary', textContent: selectedInsight.source === 'gemini+curated' ? 'AI + Curated' : 'Curated Guide' }),
            stopSpent > 0 ? el('span', { className: 'meta-chip', textContent: `Spent: ${formatMoney(stopSpent, baseCurrency)}` }) : null,
            stopPlansCount > 0 ? el('span', { className: 'meta-chip', textContent: `${stopPlansCount} planned` }) : null
          ),
          el('h3', { className: 'mt-sm', textContent: 'Places to Visit' }),
          el('ul', { className: 'small' }, selectedInsight.places.map((p) => el('li', { textContent: p }))),
          el('h3', { className: 'mt-sm', textContent: 'Local Food & Dining' }),
          el('ul', { className: 'small' }, selectedInsight.foods.map((f) => el('li', { textContent: f }))),
          el('div', { className: 'card-inset mt-sm' }, el('p', { className: 'xs strong', textContent: 'Travel Tip' }), el('p', { className: 'small muted', style: 'margin:0;', textContent: selectedInsight.tip })),
          canEdit ? el('div', { className: 'mt-sm', style: 'display:flex;gap:0.5rem;flex-wrap:wrap;' },
            el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onConvertPlannerToExpense({ stopId: selectedStop.id, title: `${selectedStop.name} ` }), textContent: `+ Log Expense at ${selectedStop.name}` })
          ) : null
        )
      : el('p', { className: 'muted small', textContent: 'Select any stop to view food & sightseeing tips.' })
  );
}

/**
 * Render the Route & Multi-Stop Planner tab view.
 * @param {HTMLElement} container
 * @param {object} handlers
 */
export function renderRouteView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, stops, routeInsights = [], analytics, plannerItems = [] } = snap;
  const canEdit = Boolean(snap.viewer) && snap.viewer.status === MEMBER_STATUS.ACTIVE && trip.status === TRIP_STATUS.ACTIVE;
  const insightsByStop = new Map(routeInsights.map((r) => [r.stopId, r]));
  const spendByStop = new Map((analytics?.stopBreakdown || []).map((s) => [s.stopId, s.totalMinor]));
  if (!state.selectedStopId || !stops.some((s) => s.id === state.selectedStopId)) state.selectedStopId = stops[0]?.id || null;

  const timelineItems = [];
  stops.forEach((stop, idx) => {
    timelineItems.push(buildStopTimelineCard({ stop, idx, totalStops: stops.length, selectedStopId: state.selectedStopId, stopSpend: spendByStop.get(stop.id) || 0, baseCurrency: trip.baseCurrency, canEdit, container, handlers }));
    if (idx < stops.length - 1) {
      timelineItems.push(buildLegConnector({ stop, nextStop: stops[idx + 1], insight: insightsByStop.get(stop.id), canEdit, onChangeLegMode: handlers.onChangeLegMode }));
    }
  });

  const totalKm = routeInsights.reduce((sum, ins) => sum + (ins.legToNext?.distanceKm || 0), 0);
  const totalStayHours = Math.round(stops.reduce((sum, s) => sum + Number(s.durationHours || 0), 0) * 10) / 10;
  const routeMeta = [`${stops.length} stops`, totalKm > 0 ? `~${totalKm} km est.` : null, totalStayHours > 0 ? `${totalStayHours}h stay` : null].filter(Boolean).join(' · ');

  const routeCard = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.6rem;flex-wrap:wrap;margin-bottom:0.8rem;' },
      el('div', {}, el('h2', { textContent: `Multi-Stop Itinerary (${routeMeta})` }), el('p', { className: 'xs muted', textContent: 'Click any stop for local food & sightseeing tips, or adjust travel modes between legs.' })),
      canEdit ? el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => openStopModal({ mode: 'add', insertAt: Math.max(1, stops.length - 1), stopsCount: stops.length, onSubmit: handlers.onAddStop }), textContent: '+ Add Stop' }) : null
    ),
    renderRouteFlowchart(stops, insightsByStop, spendByStop, trip.baseCurrency, state.selectedStopId, (stopId) => { state.selectedStopId = stopId; renderRouteView(container, handlers); }),
    el('div', {}, ...timelineItems)
  );

  const selectedStop = stops.find((s) => s.id === state.selectedStopId);
  const insightPanel = buildStopInsightPanel({
    selectedStop, selectedInsight: selectedStop ? insightsByStop.get(selectedStop.id) : null,
    stopSpent: selectedStop ? (spendByStop.get(selectedStop.id) || 0) : 0,
    stopPlansCount: selectedStop ? plannerItems.filter((p) => p.stopId === selectedStop.id).length : 0,
    baseCurrency: trip.baseCurrency, canEdit, handlers
  });
  mount(container, el('div', { className: 'split-layout' }, routeCard, insightPanel));
}
