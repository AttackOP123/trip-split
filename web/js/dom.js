/**
 * Safe DOM & SVG element builders (zero innerHTML usage), strict numeric guards, and modal/toast helpers.
 */

import { formatCurrency as sharedFormatCurrency, getCurrencyInfo } from '/shared/validation.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const AVATAR_PALETTE = ['#0f766e', '#2563eb', '#b45309', '#7c3aed', '#db2777', '#059669', '#dc2626', '#4338ca'];
const TOAST_DURATION_MS = 4200;

export function avatarBadge(name, index = 0) {
  const parts = String(name || '?').trim().split(/\s+/).map((p) => p.replace(/^[^A-Za-z0-9]+/, '')).filter(Boolean);
  const initials = parts.length >= 2 ? `${parts[0][0]}${parts[1][0]}` : (parts[0] || '?').slice(0, 2);
  const color = AVATAR_PALETTE[Math.abs(index) % AVATAR_PALETTE.length];
  return el('span', {
    className: 'avatar-dot',
    style: `background:${color};`,
    'aria-hidden': 'true',
    textContent: initials.toUpperCase()
  });
}

export function getAmountStep(currencyCode) {
  return getCurrencyInfo(currencyCode).minorFactor === 1 ? '1' : '0.01';
}

export function toLocalDateInputValue(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toLocalDateTimeInputValue(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${toLocalDateInputValue(date)}T${hh}:${mm}`;
}

export function padDateTimeLocal(isoStr) {
  if (!isoStr) return '';
  const str = String(isoStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return `${str}T09:00`;
  return str.slice(0, 16);
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === null || val === undefined || val === false) continue;
    if (key === 'className') {
      node.className = val;
    } else if (key === 'textContent') {
      node.textContent = String(val);
    } else if (key.startsWith('on') && typeof val === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (key === 'dataset' && typeof val === 'object') {
      for (const [dk, dv] of Object.entries(val)) node.dataset[dk] = String(dv);
    } else if (val === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(val));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

export function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === null || val === undefined) continue;
    node.setAttribute(key, String(val));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

export function mount(container, ...children) {
  container.replaceChildren(...children.flat().filter(Boolean));
}

export function formatMoney(minor, currencyCode) {
  return sharedFormatCurrency(minor, currencyCode);
}

export function formatShortDate(isoStr) {
  if (!isoStr) return '—';
  return String(isoStr).slice(0, 16).replace('T', ' ');
}

/**
 * Prevents invalid numeric keystrokes ('e', 'E', '+', '-') inside strict decimal inputs.
 */
export function guardNumericInput(input) {
  input.addEventListener('keydown', (e) => {
    if (['e', 'E', '+', '-'].includes(e.key)) e.preventDefault();
  });
  return input;
}

export function showToast(message, type = 'success') {
  const region = document.getElementById('toast-region');
  const announcer = document.getElementById('live-announcer');
  if (announcer) announcer.textContent = message;
  if (!region) return;

  const toast = el('div', {
    className: `toast toast-${type}`,
    role: type === 'error' ? 'alert' : 'status',
    textContent: message
  });
  region.appendChild(toast);
  setTimeout(() => toast.remove(), TOAST_DURATION_MS);
}

/**
 * Opens a modal containing a validated form with consistent error display and submit-locking.
 */
export function openFormModal({
  title,
  introNode = null,
  fields = [],
  submitLabel = 'Save',
  submitClass = 'btn btn-primary',
  onSubmit
}) {
  const errorBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: submitClass, textContent: submitLabel });

  const form = el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      submitBtn.disabled = true;
      try {
        const result = await onSubmit(errorBox);
        if (result !== false) closeModal();
      } catch (err) {
        errorBox.textContent = err.message || 'Action failed.';
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    introNode,
    ...fields,
    errorBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  );

  openModal(title, form);
}

export function openModal(title, contentNode) {
  const dialog = document.getElementById('app-dialog');
  const titleEl = document.getElementById('dialog-title');
  const bodyEl = document.getElementById('dialog-body');
  if (!dialog || !titleEl || !bodyEl) return;

  titleEl.textContent = title;
  mount(bodyEl, contentNode);
  if (!dialog.open) dialog.showModal();
}

export function closeModal() {
  const dialog = document.getElementById('app-dialog');
  if (dialog && dialog.open) dialog.close();
}

export async function copyToClipboard(text, successMsg = 'Copied to clipboard.') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = el('textarea', { value: text });
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    showToast(successMsg, 'success');
  } catch {
    showToast('Copy failed. Please copy manually.', 'error');
  }
}
