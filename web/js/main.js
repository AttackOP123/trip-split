/**
 * TripSplit frontend entry point: User Accounts, My Trips Dashboard, Create/Edit Trip modals,
 * Join Flow, non-destructive ETag live polling, and 5-tab Trip Workspace coordination.
 */

import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '/shared/constants.js';
import { formatJoinCode, normalizeJoinCode } from '/shared/validation.js';
import { api, ApiError } from './api-client.js';
import { avatarBadge, closeModal, copyToClipboard, el, formatMoney, mount, showToast } from './dom.js';
import { applyTheme, clearAuthToken, getAuthToken, getPreferredTheme, saveAuthToken, state } from './store.js';
import { openAuthModal, openProfileModal, renderAuthLandingCard } from './auth-view.js';
import { openCreateTripModal, openEditTripModal, openJoinModal, renderTripsDirectory } from './lobby-view.js';
import { renderRouteView } from './route-view.js';
import { renderPlannerView } from './planner-view.js';
import { renderExpenseView } from './expense-view.js';
import { renderMembersView } from './members-view.js';
import { renderSettlementView } from './settlement-view.js';
import { createWorkspaceHandlers } from './trip-handlers.js';

let pollTimer = null;
let pollDelayMs = 8000;
const BASE_POLL_MS = 8000;
const MAX_POLL_MS = 60000;

function getTripCodeFromUrl() {
  const url = new URL(window.location.href);
  const queryCode = url.searchParams.get('trip');
  if (queryCode) return normalizeJoinCode(queryCode) || queryCode.trim().toUpperCase();
  const pathMatch = url.pathname.match(/^\/trip\/([A-Za-z0-9_-]+)$/);
  return pathMatch ? (normalizeJoinCode(pathMatch[1]) || pathMatch[1].toUpperCase()) : null;
}

function setUrlTripCode(code) {
  const url = new URL(window.location.href);
  url.pathname = '/';
  if (code) url.searchParams.set('trip', code);
  else url.searchParams.delete('trip');
  window.history.pushState({}, '', url);
}

function isUserActivelyEditingForm() {
  const dialog = document.getElementById('app-dialog');
  if (dialog?.open) return true;
  const active = document.activeElement;
  if (!active) return false;
  const inWorkspace = document.getElementById('trip-view')?.contains(active);
  return Boolean(inWorkspace && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
}

function renderAuthHeader() {
  const slot = document.getElementById('auth-header-slot');
  if (!slot) return;
  if (state.user) {
    mount(
      slot,
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        onClick: () => openProfileModal(state.user, () => {
          renderAuthHeader();
          if (state.activeCode) loadTrip(state.activeCode, { updateHistory: false });
        })
      }, avatarBadge(state.user.name, 0), el('span', { textContent: state.user.name })),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        onClick: async () => {
          try { await api.auth.logout(); } catch { /* ignore */ }
          clearAuthToken();
          state.user = null;
          state.pendingJoinCode = null;
          state.allTrips = [];
          renderAuthHeader();
          showToast('Signed out.');
          await showLobby();
        },
        textContent: 'Sign Out'
      })
    );
  } else {
    mount(
      slot,
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        onClick: () => openAuthModal('login', onAuthSuccess),
        textContent: 'Sign In'
      }),
      el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: () => openAuthModal('register', onAuthSuccess),
        textContent: 'Register'
      })
    );
  }
}

async function onAuthSuccess() {
  renderAuthHeader();
  const targetCode = state.pendingJoinCode || state.activeCode;
  state.pendingJoinCode = null;
  if (targetCode) {
    await loadTrip(targetCode, { updateHistory: true });
  } else {
    await showLobby();
  }
}

function renderKpis(snap) {
  const kpiStrip = document.getElementById('kpi-strip');
  const { trip, analytics, stops } = snap;
  const viewerStat = snap.viewer ? analytics.memberBalances.find((m) => m.memberId === snap.viewer.id) : null;

  const cards = [
    el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: 'Total Spend' }), el('div', { className: 'kpi-value', textContent: formatMoney(analytics.totalMinor, trip.baseCurrency) })),
    el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: 'Avg / Person' }), el('div', { className: 'kpi-value', textContent: formatMoney(analytics.perPersonAverageMinor, trip.baseCurrency) })),
    el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: 'Stops & Bills' }), el('div', { className: 'kpi-value', textContent: `${stops.length} stops · ${analytics.expenseCount} bills` }))
  ];

  if (viewerStat) {
    cards.push(
      el('div', { className: 'kpi-box' },
        el('div', { className: 'xs muted', textContent: `Your Net (${viewerStat.displayName || viewerStat.name})` }),
        el('div', {
          className: `kpi-value ${viewerStat.netMinor > 0 ? 'text-positive' : viewerStat.netMinor < 0 ? 'text-negative' : ''}`,
          textContent: viewerStat.netMinor > 0 ? `+${formatMoney(viewerStat.netMinor, trip.baseCurrency)}` : formatMoney(viewerStat.netMinor, trip.baseCurrency)
        })
      )
    );
  }

  if (trip.budgetMinor > 0) {
    const pct = analytics.budgetUsedPercent;
    const fillWidth = Math.min(100, pct);
    const over = pct > 100;
    cards.push(
      el('div', { className: 'kpi-box' },
        el('div', { className: 'xs muted', textContent: `Budget (${formatMoney(trip.budgetMinor, trip.baseCurrency)})` }),
        el('div', { className: `kpi-value ${over ? 'text-negative' : ''}`, textContent: `${pct}% used` }),
        el('div', {
          className: 'progress-track',
          role: 'progressbar',
          'aria-label': 'Trip budget used percentage',
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': fillWidth
        },
          el('div', { className: `progress-fill ${over ? 'is-over' : pct >= 80 ? 'is-warn' : ''}`, style: `width:${fillWidth}%;` })
        )
      )
    );
  }

  mount(kpiStrip, ...cards);
}

function renderSessionBar(snap) {
  const sessionBanner = document.getElementById('session-banner');
  mount(
    sessionBanner,
    el('span', { className: 'small' },
      el('span', { className: 'muted', textContent: 'Signed in as ' }),
      el('strong', { textContent: snap.viewer.displayName || snap.viewer.name }),
      el('span', { className: 'pill pill-primary', style: 'margin-left:0.4rem;', textContent: snap.viewer.role === 'admin' ? 'Admin' : 'Member' }),
      snap.viewer.status === MEMBER_STATUS.LEFT ? el('span', { className: 'pill pill-warning', style: 'margin-left:0.35rem;', textContent: 'Left (Read-only)' }) : null
    )
  );
}

function updateTabBadges(snap) {
  const counts = {
    route: snap.stops?.length || 0,
    planner: snap.plannerItems?.length || 0,
    expenses: snap.expenses?.length || 0,
    members: snap.members?.length || 0,
    settlement: snap.analytics?.transfers?.length || 0
  };
  const labels = {
    route: 'Route',
    planner: 'Food & Plans',
    expenses: 'Expenses',
    members: 'Group',
    settlement: 'Settlement'
  };
  for (const [key, label] of Object.entries(labels)) {
    const btn = document.getElementById(`tab-${key}`);
    if (!btn) continue;
    mount(btn, label, el('span', { className: 'tab-count', textContent: String(counts[key]) }));
  }
}

const handlers = createWorkspaceHandlers({
  applySnapshot,
  handleMutationError,
  renderActiveTab,
  setUrlTripCode
});

async function handleMutationError(err) {
  if (err instanceof ApiError && err.status === 401) {
    clearAuthToken();
    state.user = null;
    renderAuthHeader();
    showToast('Session expired. Please sign in again.', 'error');
    await showLobby();
    return;
  }
  if (err instanceof ApiError && err.status === 409 && err.payload?.snapshot) {
    applySnapshot(err.payload.snapshot);
    showToast('Updated by another member. Refreshed to latest version—please retry.', 'error');
    return;
  }
  showToast(err.message || 'Action failed.', 'error');
}

function renderActiveTab() {
  state.pendingRemoteUpdate = false;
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
  else if (state.activeTab === 'settlement') renderSettlementView(panels.settlement, handlers);
}

function applySnapshot(snap, etag = null, { preserveActiveForm = false } = {}) {
  state.snapshot = snap;
  state.activeCode = snap.trip.joinCode;
  state.etag = etag || null;
  state.lastSyncedAt = new Date();

  document.getElementById('lobby-view').hidden = true;
  document.getElementById('trip-view').hidden = false;
  document.getElementById('sync-indicator').hidden = false;
  document.getElementById('header-breadcrumb').hidden = false;
  const headerName = document.getElementById('header-trip-name');
  headerName.hidden = false;
  headerName.textContent = snap.trip.name;

  document.getElementById('active-trip-title').textContent = snap.trip.name;
  document.getElementById('active-trip-meta').textContent =
    `${snap.trip.origin} → ${snap.trip.destination} · ${snap.trip.startDate} to ${snap.trip.endDate} · Base ${snap.trip.baseCurrency}`;

  const statusBadge = document.getElementById('trip-status-badge');
  statusBadge.textContent = snap.trip.status === TRIP_STATUS.CLOSED ? 'Settled' : 'Ongoing';
  statusBadge.className = `status-tag ${snap.trip.status === TRIP_STATUS.CLOSED ? 'status-closed' : 'status-active'}`;

  document.getElementById('trip-code-badge').textContent = formatJoinCode(snap.trip.joinCode);
  document.getElementById('trip-version-badge').textContent = `v${snap.trip.version}`;

  const isAdmin = snap.viewer?.role === MEMBER_ROLES.ADMIN;
  const editTripBtn = document.getElementById('edit-trip-btn');
  editTripBtn.hidden = !(isAdmin && snap.trip.status === TRIP_STATUS.ACTIVE);

  const closeBtn = document.getElementById('toggle-close-trip-btn');
  closeBtn.hidden = !isAdmin;
  closeBtn.textContent = snap.trip.status === TRIP_STATUS.CLOSED ? 'Reopen Trip' : 'Close & Settle';

  renderSessionBar(snap);
  renderKpis(snap);
  updateTabBadges(snap);

  const dot = document.querySelector('#sync-indicator .sync-dot');
  const syncLabel = document.getElementById('sync-label');
  if (preserveActiveForm && isUserActivelyEditingForm()) {
    state.pendingRemoteUpdate = true;
    if (dot) dot.classList.add('is-pending');
    syncLabel.textContent = 'Updates ready';
    return;
  }

  if (dot) dot.classList.remove('is-pending');
  syncLabel.textContent = `Synced ${state.lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  renderActiveTab();
}

async function loadTrip(code, { updateHistory = true } = {}) {
  if (!state.user) {
    state.pendingJoinCode = code;
    showToast(`Sign in or register to open or join trip ${formatJoinCode(code)}.`);
    if (document.getElementById('lobby-view').hidden || document.getElementById('auth-landing').hidden) {
      await showLobby();
    } else {
      document.querySelector('#auth-card-mount input')?.focus();
    }
    return;
  }
  try {
    const res = await api.getTrip(code);
    if (updateHistory) setUrlTripCode(res.data.trip.joinCode);
    state.selectedStopId = null;
    state.plannerFilter = 'all';
    state.activeTab = res.data.trip.status === TRIP_STATUS.CLOSED ? 'settlement' : 'route';
    applySnapshot(res.data, res.etag);
    startLivePolling();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      clearAuthToken();
      state.user = null;
      state.pendingJoinCode = code;
      renderAuthHeader();
      showToast('Session expired. Please sign in again.', 'error');
      await showLobby();
      return;
    }
    if (err instanceof ApiError && err.status === 403 && err.payload?.requiresJoin) {
      openJoinModal({ joinCode: code }, (joinedSnap) => {
        setUrlTripCode(joinedSnap.trip.joinCode);
        state.selectedStopId = null;
        state.plannerFilter = 'all';
        state.activeTab = joinedSnap.trip.status === TRIP_STATUS.CLOSED ? 'settlement' : 'route';
        applySnapshot(joinedSnap);
        startLivePolling();
      });
      return;
    }
    showToast(err.message, 'error');
    await showLobby();
  }
}

function stopLivePolling() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function scheduleNextPoll() {
  stopLivePolling();
  if (!state.activeCode) return;
  pollTimer = setTimeout(async () => {
    if (!state.activeCode) return;
    if (document.hidden) {
      scheduleNextPoll();
      return;
    }
    try {
      const res = await api.getTrip(state.activeCode, { useEtag: true });
      pollDelayMs = BASE_POLL_MS;
      if (!res.notModified && res.data) {
        applySnapshot(res.data, res.etag, { preserveActiveForm: true });
      }
      scheduleNextPoll();
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        stopLivePolling();
        if (err.status === 404) {
          showToast('Trip invite code changed or trip is unavailable. Returning to My Trips.', 'error');
          await showLobby();
        }
        return;
      }
      pollDelayMs = Math.min(MAX_POLL_MS, pollDelayMs * 2);
      scheduleNextPoll();
    }
  }, pollDelayMs);
}

function startLivePolling() {
  pollDelayMs = BASE_POLL_MS;
  scheduleNextPoll();
}

async function enterDemoTrip(btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await api.enterDemo();
    if (res.data.authToken) {
      saveAuthToken(res.data.authToken);
      state.user = res.data.user;
      renderAuthHeader();
    }
    const snap = res.data.snapshot;
    state.selectedStopId = null;
    state.plannerFilter = 'all';
    state.activeTab = 'route';
    setUrlTripCode(snap.trip.joinCode);
    applySnapshot(snap, res.etag);
    startLivePolling();
    showToast('Loaded pre-filled Rajasthan Roadtrip demo!');
  } catch (err) {
    showToast(err.message || 'Could not launch demo trip.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function showLobby() {
  stopLivePolling();
  state.activeCode = null;
  state.snapshot = null;
  state.etag = null;
  setUrlTripCode(null);

  document.getElementById('lobby-view').hidden = false;
  document.getElementById('trip-view').hidden = true;
  document.getElementById('sync-indicator').hidden = true;
  document.getElementById('header-breadcrumb').hidden = true;
  document.getElementById('header-trip-name').hidden = true;

  const authLanding = document.getElementById('auth-landing');
  const dashShell = document.getElementById('dashboard-shell');

  if (!state.user) {
    authLanding.hidden = false;
    dashShell.hidden = true;
    renderAuthLandingCard(document.getElementById('auth-card-mount'), onAuthSuccess);
    return;
  }

  authLanding.hidden = true;
  dashShell.hidden = false;
  try {
    const { trips } = await api.listTrips();
    state.allTrips = trips || [];
    renderTripsDirectory(loadTrip);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      clearAuthToken();
      state.user = null;
      renderAuthHeader();
      await showLobby();
      return;
    }
    showToast('Could not load trips list.', 'error');
  }
}

async function handleJoinCodeSubmit(inputEl) {
  const code = normalizeJoinCode(inputEl.value);
  if (!code) {
    showToast('Enter a valid 4–16 character join code (e.g. K9P4-M2X8).', 'error');
    return;
  }
  await loadTrip(code);
}

function wireEvents() {
  document.getElementById('nav-home-btn').addEventListener('click', showLobby);
  document.getElementById('back-to-trips-btn').addEventListener('click', showLobby);

  document.getElementById('open-create-trip-btn').addEventListener('click', () => {
    openCreateTripModal((created) => {
      state.activeTab = 'route';
      state.selectedStopId = null;
      state.plannerFilter = 'all';
      setUrlTripCode(created.trip.joinCode);
      applySnapshot(created);
      startLivePolling();
    });
  });

  document.getElementById('edit-trip-btn').addEventListener('click', () => {
    if (!state.snapshot) return;
    openEditTripModal(state.snapshot.trip, async (patch) => {
      const res = await api.updateTrip(state.activeCode, { ...patch, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast('Trip settings updated.');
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
    await handleJoinCodeSubmit(document.getElementById('join-code-input'));
  });

  document.getElementById('guest-join-code-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await handleJoinCodeSubmit(document.getElementById('guest-join-code-input'));
  });

  document.getElementById('guest-demo-trip-btn').addEventListener('click', (e) => enterDemoTrip(e.currentTarget));
  document.getElementById('dash-demo-trip-btn').addEventListener('click', (e) => enterDemoTrip(e.currentTarget));

  document.getElementById('trip-code-badge').addEventListener('click', () => {
    if (!state.snapshot) return;
    const formatted = formatJoinCode(state.snapshot.trip.joinCode);
    copyToClipboard(formatted, `Join code ${formatted} copied!`);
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
      if (!isClosed) state.activeTab = 'settlement';
      applySnapshot(res);
      showToast(isClosed ? 'Trip reopened.' : 'Trip closed & final settlement generated!');
    } catch (err) {
      await handleMutationError(err);
    }
  });

  document.getElementById('manual-sync-btn').addEventListener('click', async () => {
    if (!state.activeCode) return;
    if (state.pendingRemoteUpdate && state.snapshot) {
      applySnapshot(state.snapshot, state.etag);
      showToast('Applied latest updates.');
      return;
    }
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
      let targetIdx = -1;
      if (e.key === 'ArrowRight') targetIdx = (idx + 1) % tabBtns.length;
      else if (e.key === 'ArrowLeft') targetIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
      else if (e.key === 'Home') targetIdx = 0;
      else if (e.key === 'End') targetIdx = tabBtns.length - 1;
      if (targetIdx >= 0) {
        e.preventDefault();
        tabBtns[targetIdx].click();
        tabBtns[targetIdx].focus();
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

  if (getAuthToken()) {
    try {
      const me = await api.auth.me();
      state.user = me.user;
    } catch {
      clearAuthToken();
      state.user = null;
    }
  }
  renderAuthHeader();

  try {
    await api.health();
  } catch (err) {
    showToast(err.message || 'Database connection unavailable.', 'error');
  }

  const code = getTripCodeFromUrl();
  if (code) await loadTrip(code, { updateHistory: false });
  else await showLobby();
}

init();
