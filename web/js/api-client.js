/**
 * Fetch API wrapper with authenticated Bearer token headers, ETag polling, and 409 handling.
 */

import { getAuthToken, state } from './store.js';

export class ApiError extends Error {
  constructor(message, status, payload = null) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function request(path, { method = 'GET', body = null, headers = {} } = {}) {
  const reqHeaders = new Headers(headers);
  const authToken = getAuthToken();
  if (authToken) reqHeaders.set('Authorization', `Bearer ${authToken}`);
  if (body !== null) reqHeaders.set('Content-Type', 'application/json');

  const res = await fetch(path, {
    method,
    headers: reqHeaders,
    body: body !== null ? JSON.stringify(body) : undefined
  });

  if (res.status === 304) {
    return { notModified: true, etag: res.headers.get('etag') };
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return { data, etag: res.headers.get('etag'), notModified: false };
}

export const api = {
  health: () => request('/api/health').then((r) => r.data),

  auth: {
    register: (payload) => request('/api/auth/register', { method: 'POST', body: payload }).then((r) => r.data),
    login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }).then((r) => r.data),
    logout: () => request('/api/auth/logout', { method: 'POST', body: {} }).then((r) => r.data),
    me: () => request('/api/auth/me').then((r) => r.data),
    updateProfile: (payload) => request('/api/auth/me', { method: 'PATCH', body: payload }).then((r) => r.data)
  },

  listTrips: () => request('/api/trips').then((r) => r.data),
  createTrip: (payload) => request('/api/trips', { method: 'POST', body: payload }).then((r) => r.data),

  async getTrip(code, { useEtag = false, allowAi = false } = {}) {
    const headers = {};
    if (useEtag && state.etag) headers['If-None-Match'] = state.etag;
    const suffix = allowAi ? '?insights=ai' : '';
    return request(`/api/trips/${encodeURIComponent(code)}${suffix}`, { joinCode: code, headers });
  },

  updateTrip: (code, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}`, { method: 'PATCH', body: payload, joinCode: code }).then((r) => r.data),

  joinTrip: (code, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/join`, { method: 'POST', body: payload, joinCode: code }).then((r) => r.data),

  toggleInvite: (code, inviteEnabled, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/invite-toggle`, {
      method: 'POST',
      body: { inviteEnabled, expectedVersion },
      joinCode: code
    }).then((r) => r.data),

  regenerateCode: (code, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/regenerate-code`, {
      method: 'POST',
      body: { expectedVersion },
      joinCode: code
    }).then((r) => r.data),

  addStop: (code, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/stops`, { method: 'POST', body: payload, joinCode: code }).then((r) => r.data),

  updateStop: (code, stopId, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/stops/${encodeURIComponent(stopId)}`, { method: 'PATCH', body: payload, joinCode: code }).then((r) => r.data),

  reorderStops: (code, orderedStopIds, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/stops/reorder`, {
      method: 'POST',
      body: { orderedStopIds, expectedVersion },
      joinCode: code
    }).then((r) => r.data),

  deleteStop: (code, stopId, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/stops/${encodeURIComponent(stopId)}`, {
      method: 'DELETE',
      body: { expectedVersion },
      joinCode: code
    }).then((r) => r.data),

  addExpense: (code, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/expenses`, { method: 'POST', body: payload, joinCode: code }).then((r) => r.data),

  updateExpense: (code, expenseId, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/expenses/${encodeURIComponent(expenseId)}`, {
      method: 'PATCH',
      body: payload,
      joinCode: code
    }).then((r) => r.data),

  deleteExpense: (code, expenseId, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/expenses/${encodeURIComponent(expenseId)}`, {
      method: 'DELETE',
      body: { expectedVersion },
      joinCode: code
    }).then((r) => r.data),

  addPlannerItem: (code, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/planner`, { method: 'POST', body: payload, joinCode: code }).then((r) => r.data),

  updatePlannerItem: (code, itemId, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/planner/${encodeURIComponent(itemId)}`, { method: 'PATCH', body: payload, joinCode: code }).then((r) => r.data),

  deletePlannerItem: (code, itemId, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/planner/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
      body: { expectedVersion },
      joinCode: code
    }).then((r) => r.data),

  updateMember: (code, memberId, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}`, {
      method: 'PATCH',
      body: payload,
      joinCode: code
    }).then((r) => r.data),

  closeTrip: (code, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/close`, { method: 'POST', body: { expectedVersion }, joinCode: code }).then((r) => r.data),

  reopenTrip: (code, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/reopen`, { method: 'POST', body: { expectedVersion }, joinCode: code }).then((r) => r.data),

  recordSettlement: (code, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/settlements`, { method: 'POST', body: payload, joinCode: code }).then((r) => r.data),

  deleteSettlement: (code, paymentId, expectedVersion) =>
    request(`/api/trips/${encodeURIComponent(code)}/settlements/${encodeURIComponent(paymentId)}`, {
      method: 'DELETE',
      body: { expectedVersion },
      joinCode: code
    }).then((r) => r.data),

  async downloadExport(code, format = 'csv') {
    const reqHeaders = new Headers();
    const authToken = getAuthToken();
    if (authToken) reqHeaders.set('Authorization', `Bearer ${authToken}`);
    const res = await fetch(`/api/trips/${encodeURIComponent(code)}/export?format=${encodeURIComponent(format)}`, {
      headers: reqHeaders
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(errData?.error || 'Export failed.', res.status, errData);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tripsplit-${code}.${format === 'json' ? 'json' : 'csv'}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
};
