/**
 * Client-side state store and localStorage auth/theme persistence.
 */

const AUTH_KEY = 'tripsplit_auth_v1';
const LEGACY_SESSION_KEY = 'tripsplit_sessions_v1';
const THEME_KEY = 'tripsplit_theme_v1';

export const state = {
  user: null,
  pendingJoinCode: null,
  allTrips: [],
  lobbyFilter: 'all',
  lobbyQuery: '',
  snapshot: null,
  activeCode: null,
  activeTab: 'route',
  selectedStopId: null,
  plannerFilter: 'all',
  expenseFilterCategory: 'all',
  expenseFilterQuery: '',
  etag: null,
  lastSyncedAt: null,
  pendingRemoteUpdate: false
};

export function getAuthToken() {
  try {
    return localStorage.getItem(AUTH_KEY) || '';
  } catch {
    return '';
  }
}

export function saveAuthToken(token) {
  if (!token) return;
  try {
    localStorage.setItem(AUTH_KEY, token);
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

export function clearAuthToken() {
  try {
    localStorage.removeItem(AUTH_KEY);
    localStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Ignore storage errors.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage errors.
  }
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    btn.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }
}
