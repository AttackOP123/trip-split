/**
 * Fetch API wrapper with session headers, ETag conditional polling, and 409 conflict handling.
 */

import { getSavedSession, state } from './store.js';

export class ApiError extends Error {
  constructor(message, status, payload = null) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function request(path, { method = 'GET', body = null, joinCode = null, headers = {} } = {}) {
  const reqHeaders = new Headers(headers);
  const code = joinCode || state.activeCode;
  const session = getSavedSession(code);
  if (session?.token) reqHeaders.set('X-Member-Token', session.token);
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
  listTrips: () => request('/api/trips').then((r) => r.data),
  createTrip: (payload) => request('/api/trips', { method: 'POST', body: payload }).then((r) => r.data),

  async getTrip(code, { useEtag = false, allowAi = false } = {}) {
    const headers = {};
    if (useEtag && state.etag) headers['If-None-Match'] = state.etag;
    const suffix = allowAi ? '?insights=ai' : '';
    return request(`/api/trips/${encodeURIComponent(code)}${suffix}`, { joinCode: code, headers });
  },

  joinTrip: (code, payload) =>
    request(`/api/trips/${encodeURIComponent(code)}/join`, { method: 'POST', body: payload, joinCode: code }).then((r) => r.data),

  demoSession: (code, memberId) =>
    request(`/api/trips/${encodeURIComponent(code)}/demo-session`, { method: 'POST', body: { memberId }, joinCode: code }).then((r) => r.data),

  resetDemo: (code) =>
    request(`/api/trips/${encodeURIComponent(code)}/demo-reset`, { method: 'POST', body: {}, joinCode: code }).then((r) => r.data),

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
    request(`/api/trips/${encodeURIComponent(code)}/reopen`, { method: 'POST', body: { expectedVersion }, joinCode: code }).then((r) => r.data)
};
