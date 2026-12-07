/**
 * TripSplit frontend entry point: All Trips Dashboard (Ongoing & Past), Create Trip modal,
 * Join Flow, ETag live polling, and 5-tab Trip Workspace coordination.
 */

import { MEMBER_ROLES, TRIP_STATUS } from '/shared/constants.js';
import { normalizeJoinCode } from '/shared/validation.js';
import { api, ApiError } from './api-client.js';
import { closeModal, copyToClipboard, el, formatMoney, mount, showToast } from './dom.js';
import { applyTheme, getPreferredTheme, saveSession, state } from './store.js';
import { openCreateTripModal, openJoinModal, renderTripsDirectory } from './lobby-view.js';
import { renderRouteView } from './route-view.js';
import { renderPlannerView } from './planner-view.js';
import { renderExpenseView } from './expense-view.js';
import { renderMembersView } from './members-view.js';
import { renderSettlementView } from './settlement-view.js';

let pollTimer = null;

function getTripCodeFromUrl() {
  const url = new URL(window.location.href);
  const queryCode = url.searchParams.get('trip');
  if (queryCode) return queryCode.trim().toUpperCase();
  const pathMatch = url.pathname.match(/^\/trip\/([A-Za-z0-9_-]+)$/);
  return pathMatch ? pathMatch[1].toUpperCase() : null;
}

function setUrlTripCode(code) {
  const url = new URL(window.location.href);
  url.pathname = '/';
  if (code) url.searchParams.set('trip', code);
  else url.searchParams.delete('trip');
  window.history.pushState({}, '', url);
}

function renderKpis(snap) {
  const kpiStrip = document.getElementById('kpi-strip');
  const { trip, analytics, stops } = snap;
  const viewerStat = snap.viewer ? analytics.memberBalances.find((m) => m.memberId === snap.viewer.id) : null;

  const cards = [
    el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: 'Total Spend' }), el('div', { className: 'kpi-value', textContent: formatMoney(analytics.totalMinor, trip.baseCurrency) })),
    el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: 'Avg / Person' }), el('div', { className: 'kpi-value', textContent: formatMoney(analytics.perPersonAverageMinor, trip.baseCurrency) })),
    el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: 'Stops & Items' }), el('div', { className: 'kpi-value', textContent: `${stops.length} stops · ${analytics.expenseCount} bills` }))
  ];

  if (viewerStat) {
    cards.push(
      el('div', { className: 'kpi-box' },
        el('div', { className: 'xs muted', textContent: `Your Net (${viewerStat.name})` }),
        el('div', {
          className: `kpi-value ${viewerStat.netMinor > 0 ? 'text-positive' : viewerStat.netMinor < 0 ? 'text-negative' : ''}`,
          textContent: viewerStat.netMinor > 0 ? `+${formatMoney(viewerStat.netMinor, trip.baseCurrency)}` : formatMoney(viewerStat.netMinor, trip.baseCurrency)
        })
      )
    );
  } else if (trip.budgetMinor > 0) {
    cards.push(
      el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: 'Budget Used' }), el('div', { className: 'kpi-value', textContent: `${analytics.budgetUsedPercent}%` }))
    );
  }
  mount(kpiStrip, ...cards);
}

function renderSessionAndDemoBars(snap) {
  const demoBar = document.getElementById('demo-switcher-bar');
  const demoSelect = document.getElementById('demo-member-select');
  const sessionBanner = document.getElementById('session-banner');

  if (snap.trip.isDemo) {
    demoBar.hidden = false;
    mount(
      demoSelect,
      snap.members.map((m) =>
        el('option', { value: m.id, selected: snap.viewer?.id === m.id }, `${m.name} (${m.role === 'admin' ? 'Admin' : m.status === 'left' ? 'Left Early' : 'Member'})`)
      )
    );
  } else {
    demoBar.hidden = true;
  }

  if (snap.viewer) {
    mount(
      sessionBanner,
      el('span', { className: 'small' },
        el('span', { className: 'muted', textContent: 'Signed in as ' }),
        el('strong', { textContent: snap.viewer.name }),
        el('span', { className: 'pill pill-primary', style: 'margin-left:0.4rem;', textContent: snap.viewer.role === 'admin' ? 'Admin' : 'Member' })
      )
    );
  } else {
    mount(
      sessionBanner,
      el('span', { className: 'small muted', textContent: 'Guest view (read-only).' }),
      snap.trip.status === TRIP_STATUS.ACTIVE
        ? el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => openJoinModal(snap.trip, applySnapshot), textContent: 'Join Trip' })
        : null
    );
  }
}

const handlers = {
  async onAddStop(payload) {
    const res = await api.addStop(state.activeCode, { ...payload, expectedVersion: state.snapshot.trip.version });
    applySnapshot(res);
    showToast(`Stop "${payload.name}" added.`);
  },
  async onUpdateStop(stopId, payload) {
    const res = await api.updateStop(state.activeCode, stopId, { ...payload, expectedVersion: state.snapshot.trip.version });
    applySnapshot(res);
    showToast('Stop updated.');
  },
  async onChangeLegMode(stopId, travelModeToNext) {
    try {
      const res = await api.updateStop(state.activeCode, stopId, { travelModeToNext, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast('Travel mode updated.');
    } catch (err) {
      await handleMutationError(err);
    }
  },
  async onMoveStop(fromIdx, toIdx) {
    const stops = [...state.snapshot.stops];
    if (toIdx < 0 || toIdx >= stops.length) return;
    const [moved] = stops.splice(fromIdx, 1);
    stops.splice(toIdx, 0, moved);
    try {
      const res = await api.reorderStops(state.activeCode, stops.map((s) => s.id), state.snapshot.trip.version);
      applySnapshot(res);
      showToast('Route order updated.');
    } catch (err) {
      await handleMutationError(err);
    }
  },
  async onDeleteStop(stopId) {
    try {
      const res = await api.deleteStop(state.activeCode, stopId, state.snapshot.trip.version);
      applySnapshot(res);
      showToast('Stop removed.');
    } catch (err) {
      await handleMutationError(err);
    }
  },
  async onRefreshAiInsights() {
    try {
      const res = await api.getTrip(state.activeCode, { allowAi: true });
      if (res.data) {
        applySnapshot(res.data, res.etag);
        showToast('Stop tips refreshed.');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  },
  async onAddExpense(payload) {
    const res = await api.addExpense(state.activeCode, { ...payload, expectedVersion: state.snapshot.trip.version });
    applySnapshot(res);
    showToast(`Expense "${payload.title}" saved.`);
  },
  async onDeleteExpense(expenseId) {
    try {
      const res = await api.deleteExpense(state.activeCode, expenseId, state.snapshot.trip.version);
      applySnapshot(res);
      showToast('Expense deleted.');
    } catch (err) {
      await handleMutationError(err);
    }
  },
  async onAddPlannerItem(payload) {
    const res = await api.addPlannerItem(state.activeCode, { ...payload, expectedVersion: state.snapshot.trip.version });
    applySnapshot(res);
    showToast(`Added "${payload.title}" to plan.`);
  },
  async onUpdatePlannerItem(itemId, patch) {
    try {
      const res = await api.updatePlannerItem(state.activeCode, itemId, { ...patch, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast('Plan item updated.');
    } catch (err) {
      await handleMutationError(err);
    }
  },
  async onDeletePlannerItem(itemId) {
    try {
      const res = await api.deletePlannerItem(state.activeCode, itemId, state.snapshot.trip.version);
      applySnapshot(res);
      showToast('Plan item removed.');
    } catch (err) {
      await handleMutationError(err);
    }
  },
  onConvertPlannerToExpense(draft) {
    state.expenseDraft = draft;
    state.activeTab = 'expenses';
    renderActiveTab();
  },
  async onUpdateMember(memberId, patch) {
    const res = await api.updateMember(state.activeCode, memberId, { ...patch, expectedVersion: state.snapshot.trip.version });
    applySnapshot(res);
    showToast('Member updated.');
  }
};

async function handleMutationError(err) {
  if (err instanceof ApiError && err.status === 409 && err.payload?.snapshot) {
    applySnapshot(err.payload.snapshot);
    showToast('Updated by another member. Refreshed to latest version—please retry.', 'error');
    return;
  }
  showToast(err.message || 'Action failed.', 'error');
}

function renderActiveTab() {
  const panels = {
    route: document.getElementById('panel-route'),
    planner: document.getElementById('panel-planner'),
    expenses: document.getElementById('panel-expenses'),
    members: document.getElementById('panel-members'),
    settlement: document.getElementById('panel-settlement')
  };

  for (const [key, panel] of Object.entries(panels)) {
    panel.hidden = key !== state.activeTab;
  }
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.setAttribute('aria-selected', btn.dataset.tab === state.activeTab ? 'true' : 'false');
  });

  if (state.activeTab === 'route') renderRouteView(panels.route, handlers);
  else if (state.activeTab === 'planner') renderPlannerView(panels.planner, handlers);
  else if (state.activeTab === 'expenses') renderExpenseView(panels.expenses, handlers);
  else if (state.activeTab === 'members') renderMembersView(panels.members, handlers);
  else if (state.activeTab === 'settlement') renderSettlementView(panels.settlement);
}

function applySnapshot(snap, etag = null) {
  state.snapshot = snap;
  state.activeCode = snap.trip.joinCode;
  if (etag) state.etag = etag;
  state.lastSyncedAt = new Date();

  document.getElementById('lobby-view').hidden = true;
  document.getElementById('trip-view').hidden = false;
  document.getElementById('sync-indicator').hidden = false;
  document.getElementById('header-breadcrumb').hidden = false;
  const headerName = document.getElementById('header-trip-name');
  headerName.hidden = false;
  headerName.textContent = snap.trip.name;

  document.getElementById('sync-label').textContent = `Synced ${state.lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  document.getElementById('active-trip-title').textContent = snap.trip.name;
  document.getElementById('active-trip-meta').textContent =
    `${snap.trip.origin} → ${snap.trip.destination} · ${snap.trip.startDate} to ${snap.trip.endDate} · Base ${snap.trip.baseCurrency}`;

  const statusBadge = document.getElementById('trip-status-badge');
  statusBadge.textContent = snap.trip.status === TRIP_STATUS.CLOSED ? 'Settled' : 'Ongoing';
  statusBadge.className = `status-tag ${snap.trip.status === TRIP_STATUS.CLOSED ? 'status-closed' : 'status-active'}`;

  document.getElementById('trip-code-badge').textContent = snap.trip.joinCode;
  document.getElementById('trip-version-badge').textContent = `v${snap.trip.version}`;

  const closeBtn = document.getElementById('toggle-close-trip-btn');
  const isAdmin = snap.viewer?.role === MEMBER_ROLES.ADMIN;
  closeBtn.hidden = !isAdmin;
  closeBtn.textContent = snap.trip.status === TRIP_STATUS.CLOSED ? 'Reopen Trip' : 'Close & Settle';

  renderSessionAndDemoBars(snap);
  renderKpis(snap);
  renderActiveTab();
}

async function loadTrip(code, { updateHistory = true } = {}) {
  try {
    let res = await api.getTrip(code);
    if (res.data?.trip?.isDemo && !res.data.viewer) {
      const admin = res.data.members.find((m) => m.role === MEMBER_ROLES.ADMIN);
      if (admin) {
        const sessionRes = await api.demoSession(res.data.trip.joinCode, admin.id);
        saveSession(res.data.trip.joinCode, { memberId: sessionRes.memberId, token: sessionRes.token });
        res = { data: sessionRes, etag: null };
      }
    }
    if (updateHistory) setUrlTripCode(res.data.trip.joinCode);
    state.etag = res.etag;
    if (res.data.trip.status === TRIP_STATUS.CLOSED) {
      state.activeTab = 'settlement';
    } else {
      state.activeTab = 'route';
    }
    applySnapshot(res.data, res.etag);
    startLivePolling();
  } catch (err) {
    showToast(err.message, 'error');
    showLobby();
  }
}

function startLivePolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!state.activeCode || document.hidden) return;
    try {
      const res = await api.getTrip(state.activeCode, { useEtag: true });
      if (!res.notModified && res.data) applySnapshot(res.data, res.etag);
    } catch {
      // Quiet on transient polling drops.
    }
  }, 8000);
}

async function showLobby() {
  if (pollTimer) clearInterval(pollTimer);
  state.activeCode = null;
  state.snapshot = null;
  state.etag = null;
  setUrlTripCode(null);
  document.getElementById('lobby-view').hidden = false;
  document.getElementById('trip-view').hidden = true;
  document.getElementById('sync-indicator').hidden = true;
  document.getElementById('header-breadcrumb').hidden = true;
  document.getElementById('header-trip-name').hidden = true;

  try {
    const { trips } = await api.listTrips();
    state.allTrips = trips || [];
    renderTripsDirectory(loadTrip);
  } catch {
    showToast('Could not load trips list.', 'error');
  }
}

function wireEvents() {
  document.getElementById('nav-home-btn').addEventListener('click', showLobby);
  document.getElementById('back-to-trips-btn').addEventListener('click', showLobby);
  document.getElementById('open-create-trip-btn').addEventListener('click', () => {
    openCreateTripModal((created) => {
      setUrlTripCode(created.trip.joinCode);
      applySnapshot(created);
      startLivePolling();
    });
  });

  document.getElementById('theme-toggle-btn').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  document.getElementById('dialog-close-btn').addEventListener('click', closeModal);

  document.querySelectorAll('[data-trip-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lobbyFilter = btn.dataset.tripFilter;
      document.querySelectorAll('[data-trip-filter]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderTripsDirectory(loadTrip);
    });
  });

  document.getElementById('trips-search-input').addEventListener('input', (e) => {
    state.lobbyQuery = e.target.value;
    renderTripsDirectory(loadTrip);
  });

  document.getElementById('join-code-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = document.getElementById('join-code-input').value;
    const code = normalizeJoinCode(raw);
    if (!code) {
      showToast('Enter a valid 3–16 character join code (letters/numbers).', 'error');
      return;
    }
    await loadTrip(code);
  });

  document.getElementById('demo-member-select').addEventListener('change', async (e) => {
    if (!state.activeCode) return;
    try {
      const res = await api.demoSession(state.activeCode, e.target.value);
      saveSession(state.activeCode, { memberId: res.memberId, token: res.token });
      applySnapshot(res);
      showToast(`Acting as ${res.viewer.name}.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('reset-demo-btn').addEventListener('click', async () => {
    if (!state.activeCode) return;
    try {
      const res = await api.resetDemo(state.activeCode);
      saveSession(state.activeCode, { memberId: res.memberId, token: res.token });
      applySnapshot(res);
      showToast('Demo trip reset to original scenario.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('copy-invite-btn').addEventListener('click', () => {
    if (!state.snapshot) return;
    const link = `${window.location.origin}/?trip=${encodeURIComponent(state.snapshot.trip.joinCode)}`;
    copyToClipboard(link, 'Shareable invite link copied!');
  });

  document.getElementById('toggle-close-trip-btn').addEventListener('click', async () => {
    if (!state.snapshot) return;
    try {
      const isClosed = state.snapshot.trip.status === TRIP_STATUS.CLOSED;
      const res = isClosed
        ? await api.reopenTrip(state.activeCode, state.snapshot.trip.version)
        : await api.closeTrip(state.activeCode, state.snapshot.trip.version);
      applySnapshot(res);
      if (!isClosed) {
        state.activeTab = 'settlement';
        renderActiveTab();
      }
      showToast(isClosed ? 'Trip reopened.' : 'Trip closed & final settlement generated!');
    } catch (err) {
      await handleMutationError(err);
    }
  });

  document.getElementById('manual-sync-btn').addEventListener('click', async () => {
    if (!state.activeCode) return;
    try {
      const res = await api.getTrip(state.activeCode, { useEtag: true });
      if (res.notModified) showToast('Already up to date.');
      else if (res.data) {
        applySnapshot(res.data, res.etag);
        showToast('Synced latest updates.');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const tabBtns = [...document.querySelectorAll('.tab-btn')];
  tabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderActiveTab();
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        tabBtns[(idx + 1) % tabBtns.length].click();
        tabBtns[(idx + 1) % tabBtns.length].focus();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        tabBtns[(idx - 1 + tabBtns.length) % tabBtns.length].click();
        tabBtns[(idx - 1 + tabBtns.length) % tabBtns.length].focus();
      }
    });
  });

  window.addEventListener('popstate', () => {
    const code = getTripCodeFromUrl();
    if (code) loadTrip(code, { updateHistory: false });
    else showLobby();
  });
}

async function init() {
  applyTheme(getPreferredTheme());
  wireEvents();

  try {
    const health = await api.health();
    const pill = document.getElementById('db-status-pill');
    pill.hidden = false;
    pill.textContent = health.db === 'postgres' ? 'PostgreSQL' : 'SQLite';
  } catch (err) {
    showToast(err.message || 'Database connection unavailable.', 'error');
  }

  const code = getTripCodeFromUrl();
  if (code) await loadTrip(code, { updateHistory: false });
  else await showLobby();
}

init();
