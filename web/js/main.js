/**
 * TripSplit frontend entry point: auth header, lobby navigation, URL state, and workspace coordination.
 */

import { TRIP_STATUS } from '/shared/constants.js';
import { formatJoinCode, normalizeJoinCode } from '/shared/validation.js';
import { api, ApiError } from './api-client.js';
import { avatarBadge, closeModal, copyToClipboard, el, formatMoney, mount, showToast } from './dom.js';
import { applyTheme, clearAuthToken, getAuthToken, getPreferredTheme, saveAuthToken, state } from './store.js';
import { openAuthModal, openProfileModal, renderAuthLandingCard } from './auth-view.js';
import { openCreateTripModal, openEditTripModal, openJoinModal, renderTripsDirectory } from './lobby-view.js';
import { createWorkspaceHandlers } from './trip-handlers.js';
import { createPoller, isUserActivelyEditingForm } from './polling.js';
import { renderActiveTab, renderSessionBar, updateTabBadges, updateWorkspaceHeader } from './trip-shell.js';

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

async function signOutUser() {
  try { await api.auth.logout(); } catch { /* ignore */ }
  clearAuthToken();
  state.user = null;
  state.pendingJoinCode = null;
  state.allTrips = [];
  renderAuthHeader();
  showToast('Signed out.');
  await showLobby();
}

function renderAuthHeader() {
  const slot = document.getElementById('auth-header-slot');
  if (!slot) return;
  if (!state.user) {
    mount(
      slot,
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openAuthModal('login', onAuthSuccess), textContent: 'Sign In' }),
      el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => openAuthModal('register', onAuthSuccess), textContent: 'Register' })
    );
    return;
  }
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
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: signOutUser, textContent: 'Sign Out' })
  );
}

async function onAuthSuccess() {
  renderAuthHeader();
  const targetCode = state.pendingJoinCode || state.activeCode;
  state.pendingJoinCode = null;
  if (targetCode) await loadTrip(targetCode, { updateHistory: true });
  else await showLobby();
}

function buildBudgetKpiCard(trip, analytics) {
  const pct = analytics.budgetUsedPercent;
  const fillWidth = Math.min(100, pct);
  const over = pct > 100;
  return el('div', { className: 'kpi-box' },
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
  );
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
    const netClass = viewerStat.netMinor > 0 ? 'text-positive' : viewerStat.netMinor < 0 ? 'text-negative' : '';
    const netText = viewerStat.netMinor > 0 ? `+${formatMoney(viewerStat.netMinor, trip.baseCurrency)}` : formatMoney(viewerStat.netMinor, trip.baseCurrency);
    cards.push(el('div', { className: 'kpi-box' }, el('div', { className: 'xs muted', textContent: `Your Net (${viewerStat.displayName || viewerStat.name})` }), el('div', { className: `kpi-value ${netClass}`, textContent: netText })));
  }
  if (trip.budgetMinor > 0) cards.push(buildBudgetKpiCard(trip, analytics));
  mount(kpiStrip, ...cards);
}

const handlers = createWorkspaceHandlers({
  applySnapshot,
  handleMutationError,
  renderActiveTab: () => renderActiveTab(handlers),
  setUrlTripCode
});

const poller = createPoller({
  onSnapshot: applySnapshot,
  onTripUnavailable: async () => {
    showToast('Trip invite code changed or trip is unavailable. Returning to My Trips.', 'error');
    await showLobby();
  }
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

function applySnapshot(snap, etag = null, { preserveActiveForm = false } = {}) {
  state.snapshot = snap;
  state.activeCode = snap.trip.joinCode;
  state.etag = etag || null;
  state.lastSyncedAt = new Date();

  updateWorkspaceHeader(snap);
  renderSessionBar(snap);
  renderKpis(snap);
  updateTabBadges(snap);

  const dot = document.querySelector('#sync-indicator .sync-dot');
  const syncLabel = document.getElementById('sync-label');
  if (preserveActiveForm && isUserActivelyEditingForm()) {
    state.pendingRemoteUpdate = true;
    dot?.classList.add('is-pending');
    syncLabel.textContent = 'Updates ready';
    return;
  }

  dot?.classList.remove('is-pending');
  syncLabel.textContent = `Synced ${state.lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  renderActiveTab(handlers);
}

function enterLoadedTrip(snap, etag, updateHistory) {
  if (updateHistory) setUrlTripCode(snap.trip.joinCode);
  state.selectedStopId = null;
  state.plannerFilter = 'all';
  state.activeTab = snap.trip.status === TRIP_STATUS.CLOSED ? 'settlement' : 'route';
  applySnapshot(snap, etag);
  poller.start();
}

async function handleLoadTripError(err, code) {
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
    openJoinModal({ joinCode: code }, (joinedSnap) => enterLoadedTrip(joinedSnap, null, true));
    return;
  }
  showToast(err.message, 'error');
  await showLobby();
}

async function loadTrip(code, { updateHistory = true } = {}) {
  if (!state.user) {
    state.pendingJoinCode = code;
    showToast(`Sign in or register to open or join trip ${formatJoinCode(code)}.`);
    if (document.getElementById('lobby-view').hidden || document.getElementById('auth-landing').hidden) await showLobby();
    else document.querySelector('#auth-card-mount input')?.focus();
    return;
  }
  try {
    const res = await api.getTrip(code);
    enterLoadedTrip(res.data, res.etag, updateHistory);
  } catch (err) {
    await handleLoadTripError(err, code);
  }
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
    enterLoadedTrip(snap, res.etag, true);
    state.activeTab = 'route';
    renderActiveTab(handlers);
    showToast('Loaded pre-filled Rajasthan Roadtrip demo!');
  } catch (err) {
    showToast(err.message || 'Could not launch demo trip.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function showLobby() {
  poller.stop();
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

function wireLobbyAndGlobalEvents() {
  document.getElementById('nav-home-btn').addEventListener('click', showLobby);
  document.getElementById('back-to-trips-btn').addEventListener('click', showLobby);
  document.getElementById('dialog-close-btn').addEventListener('click', closeModal);
  document.getElementById('theme-toggle-btn').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });

  document.getElementById('open-create-trip-btn').addEventListener('click', () => {
    openCreateTripModal((created) => enterLoadedTrip(created, null, true));
  });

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
}

function wireWorkspaceEvents() {
  document.getElementById('edit-trip-btn').addEventListener('click', () => {
    if (!state.snapshot) return;
    openEditTripModal(state.snapshot.trip, async (patch) => {
      const res = await api.updateTrip(state.activeCode, { ...patch, expectedVersion: state.snapshot.trip.version });
      applySnapshot(res);
      showToast('Trip settings updated.');
    });
  });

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

  document.getElementById('manual-sync-btn').addEventListener('click', () => poller.syncNow());
}

function wireTabEvents() {
  const tabBtns = [...document.querySelectorAll('.tab-btn')];
  tabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderActiveTab(handlers);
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
  wireLobbyAndGlobalEvents();
  wireWorkspaceEvents();
  wireTabEvents();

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
