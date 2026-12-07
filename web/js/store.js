/**
 * Client-side state store and localStorage session/theme persistence.
 */

const SESSION_KEY = 'tripsplit_sessions_v1';
const THEME_KEY = 'tripsplit_theme_v1';

export const state = {
  snapshot: null,
  activeCode: null,
  activeTab: 'route',
  selectedStopId: null,
  expenseFilterCategory: 'all',
  expenseFilterQuery: '',
  etag: null,
  lastSyncedAt: null
};

function readSessionsMap() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function getSavedSession(joinCode) {
  if (!joinCode) return null;
  const map = readSessionsMap();
  return map[joinCode.toUpperCase()] || null;
}

export function saveSession(joinCode, { memberId, token }) {
  if (!joinCode || !token) return;
  try {
    const map = readSessionsMap();
    map[joinCode.toUpperCase()] = { memberId, token };
    localStorage.setItem(SESSION_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

export function clearSession(joinCode) {
  if (!joinCode) return;
  try {
    const map = readSessionsMap();
    delete map[joinCode.toUpperCase()];
    localStorage.setItem(SESSION_KEY, JSON.stringify(map));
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
