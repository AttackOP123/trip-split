/**
 * Trip workspace shell chrome helpers: header badges, session banner, URL helpers,
 * auth slot rendering, tab badges, and active view mounting.
 */

import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '/shared/constants.js';
import { formatJoinCode, normalizeJoinCode } from '/shared/validation.js';
import { api } from './api-client.js';
import { avatarBadge, el, mount, showToast } from './dom.js';
import { clearAuthToken, state } from './store.js';
import { openAuthModal, openProfileModal } from './auth-view.js';
import { renderRouteView } from './route-view.js';
import { renderPlannerView } from './planner-view.js';
import { renderExpenseView } from './expense-view.js';
import { renderMembersView } from './members-view.js';
import { renderSettlementView } from './settlement-view.js';

const TAB_LABELS = {
  route: 'Route',
  planner: 'Food & Plans',
  expenses: 'Expenses',
  members: 'Group',
  settlement: 'Settlement'
};

/**
 * Parse a trip join code from `?trip=` or `/trip/CODE`.
 * @returns {string|null}
 */
export function getTripCodeFromUrl() {
  const url = new URL(window.location.href);
  const queryCode = url.searchParams.get('trip');
  if (queryCode) return normalizeJoinCode(queryCode) || queryCode.trim().toUpperCase();
  const pathMatch = url.pathname.match(/^\/trip\/([A-Za-z0-9_-]+)$/);
  return pathMatch ? (normalizeJoinCode(pathMatch[1]) || pathMatch[1].toUpperCase()) : null;
}

/**
 * Synchronize the browser URL with the active trip code.
 * @param {string|null} code
 */
export function setUrlTripCode(code) {
  const url = new URL(window.location.href);
  url.pathname = '/';
  if (code) url.searchParams.set('trip', code);
  else url.searchParams.delete('trip');
  window.history.pushState({}, '', url);
}

/**
 * Render Sign In / Register or signed-in user profile + Sign Out buttons in the header.
 * @param {object} callbacks
 */
export function renderAuthHeader({ onAuthSuccess, onReloadActive, onSignedOut }) {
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
    el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openProfileModal(state.user, onReloadActive) }, avatarBadge(state.user.name, 0), el('span', { textContent: state.user.name })),
    el('button', {
      type: 'button', className: 'btn btn-ghost btn-sm', textContent: 'Sign Out',
      onClick: async () => {
        try { await api.auth.logout(); } catch { /* ignore */ }
        clearAuthToken();
        state.user = null;
        state.pendingJoinCode = null;
        state.allTrips = [];
        renderAuthHeader({ onAuthSuccess, onReloadActive, onSignedOut });
        showToast('Signed out.');
        await onSignedOut();
      }
    })
  );
}

/**
 * Render the signed-in viewer's role/status banner inside the active trip workspace.
 * @param {object} snap
 */
export function renderSessionBar(snap) {
  const sessionBanner = document.getElementById('session-banner');
  const isAdmin = snap.viewer.role === MEMBER_ROLES.ADMIN;
  mount(
    sessionBanner,
    el('span', { className: 'small' },
      el('span', { className: 'muted', textContent: 'Signed in as ' }),
      el('strong', { textContent: snap.viewer.displayName || snap.viewer.name }),
      el('span', { className: 'pill pill-primary', style: 'margin-left:0.4rem;', textContent: isAdmin ? 'Admin' : 'Member' }),
      snap.viewer.status === MEMBER_STATUS.LEFT ? el('span', { className: 'pill pill-warning', style: 'margin-left:0.35rem;', textContent: 'Left (Read-only)' }) : null
    )
  );
}

/**
 * Update numeric count badges across the 5 workspace tabs.
 * @param {object} snap
 */
export function updateTabBadges(snap) {
  const counts = {
    route: snap.stops?.length || 0,
    planner: snap.plannerItems?.length || 0,
    expenses: snap.expenses?.length || 0,
    members: snap.members?.length || 0,
    settlement: snap.analytics?.transfers?.length || 0
  };
  for (const [key, label] of Object.entries(TAB_LABELS)) {
    const btn = document.getElementById(`tab-${key}`);
    if (!btn) continue;
    mount(btn, label, el('span', { className: 'tab-count', textContent: String(counts[key]) }));
  }
}

/**
 * Switch visible tab panel and render its view controller.
 * @param {object} handlers
 */
export function renderActiveTab(handlers) {
  state.pendingRemoteUpdate = false;
  const panels = {
    route: document.getElementById('panel-route'),
    planner: document.getElementById('panel-planner'),
    expenses: document.getElementById('panel-expenses'),
    members: document.getElementById('panel-members'),
    settlement: document.getElementById('panel-settlement')
  };
  const renderers = { route: renderRouteView, planner: renderPlannerView, expenses: renderExpenseView, members: renderMembersView, settlement: renderSettlementView };
  for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== state.activeTab;
  document.querySelectorAll('.tab-btn').forEach((btn) => btn.setAttribute('aria-selected', btn.dataset.tab === state.activeTab ? 'true' : 'false'));
  renderers[state.activeTab]?.(panels[state.activeTab], handlers);
}

/**
 * Update workspace header metadata, visibility toggles, and admin action buttons.
 * @param {object} snap
 */
export function updateWorkspaceHeader(snap) {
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

  const isClosed = snap.trip.status === TRIP_STATUS.CLOSED;
  const statusBadge = document.getElementById('trip-status-badge');
  statusBadge.textContent = isClosed ? 'Settled' : 'Ongoing';
  statusBadge.className = `status-tag ${isClosed ? 'status-closed' : 'status-active'}`;

  document.getElementById('trip-code-badge').textContent = formatJoinCode(snap.trip.joinCode);
  document.getElementById('trip-version-badge').textContent = `v${snap.trip.version}`;

  const isAdmin = snap.viewer?.role === MEMBER_ROLES.ADMIN;
  document.getElementById('edit-trip-btn').hidden = !(isAdmin && snap.trip.status === TRIP_STATUS.ACTIVE);
  const closeBtn = document.getElementById('toggle-close-trip-btn');
  closeBtn.hidden = !isAdmin;
  closeBtn.textContent = isClosed ? 'Reopen Trip' : 'Close & Settle';
}
