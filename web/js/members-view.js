/**
 * Members, Invite Link, Late-Joiner/Early-Leaver Status, Roles, and Activity Log view.
 */

import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '/shared/constants.js';
import { formatJoinCode, isTimestampAfter, normalizeDateInput, validateUpiId } from '/shared/validation.js';
import {
  avatarBadge,
  copyToClipboard,
  el,
  formatMoney,
  formatShortDate,
  mount,
  openFormModal,
  padDateTimeLocal,
  toLocalDateTimeInputValue
} from './dom.js';
import { state } from './store.js';

function parseNormalizedTimestamp(rawValue, invalidMessage) {
  const rawNormalized = normalizeDateInput(rawValue);
  if (!rawNormalized) throw new Error(invalidMessage);
  return rawNormalized.length > 10 ? new Date(rawNormalized).toISOString() : rawNormalized;
}

function openLeaveDateModal(member, onConfirm) {
  const dateInput = el('input', { id: 'leave-date-input', type: 'datetime-local', value: toLocalDateTimeInputValue(new Date()), required: true });
  openFormModal({
    title: `Mark ${member.name} as Left`,
    introNode: el('p', { className: 'small muted field-full', textContent: `${member.name} will not be charged for expenses after this exit date/time.` }),
    submitLabel: 'Mark Left',
    submitClass: 'btn-warning',
    fields: [el('div', { className: 'field field-full' }, el('label', { for: 'leave-date-input', textContent: 'Exit Date & Time' }), dateInput)],
    onSubmit: async () => {
      const normalized = parseNormalizedTimestamp(dateInput.value, 'Enter a valid exit date and time.');
      if (isTimestampAfter(member.joinedAt, normalized)) throw new Error('Exit date cannot be earlier than join date.');
      await onConfirm(normalized);
    }
  });
}

function openJoinDateModal(member, onConfirm) {
  const dateInput = el('input', { id: 'join-date-input', type: 'datetime-local', value: padDateTimeLocal(member.joinedAt), required: true });
  openFormModal({
    title: `Edit Join Date: ${member.name}`,
    introNode: el('p', { className: 'small muted field-full', textContent: 'Adjust join date to control automatic late-joiner expense eligibility.' }),
    submitLabel: 'Update Join Date',
    fields: [el('div', { className: 'field field-full' }, el('label', { for: 'join-date-input', textContent: 'Joined Date & Time' }), dateInput)],
    onSubmit: async () => {
      const normalized = parseNormalizedTimestamp(dateInput.value, 'Enter a valid join date and time.');
      if (member.leftAt && isTimestampAfter(normalized, member.leftAt)) throw new Error('Join date cannot be later than existing exit date.');
      await onConfirm(normalized);
    }
  });
}

function openUpiModal(member, onConfirm) {
  const upiInput = el('input', { id: 'modal-upi-input', type: 'text', value: member.upiId || '', placeholder: 'name@okaxis', maxlength: 80 });
  openFormModal({
    title: `UPI ID for ${member.name}`,
    submitLabel: 'Save',
    fields: [el('div', { className: 'field field-full' }, el('label', { for: 'modal-upi-input', textContent: 'UPI ID (optional)' }), upiInput)],
    onSubmit: async () => {
      const validated = validateUpiId(upiInput.value);
      if (validated === null) throw new Error('Invalid UPI ID format (expected name@bank).');
      await onConfirm(validated);
    }
  });
}

function buildInviteCard({ trip, isAdmin, isActiveTrip, handlers }) {
  const shareUrl = `${window.location.origin}/?trip=${encodeURIComponent(trip.joinCode)}`;
  const formattedCode = formatJoinCode(trip.joinCode);
  const inviteOpen = trip.inviteEnabled !== false;

  return el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
      el('div', { style: 'display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
        el('h2', { style: 'margin:0;', textContent: 'Invite Friends' }),
        el('span', { className: `pill ${inviteOpen ? 'pill-success' : 'pill-warning'}`, textContent: inviteOpen ? 'Invites Open' : 'Invites Paused' })
      ),
      isActiveTrip && isAdmin ? el('div', { className: 'stop-actions' },
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => handlers.onToggleInvite(!inviteOpen), textContent: inviteOpen ? 'Pause Invites' : 'Resume Invites' }),
        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onRegenerateCode(), textContent: 'Rotate Code' })
      ) : null
    ),
    el('p', { className: 'xs muted mt-sm', textContent: '8-character cryptographic join code (unambiguous characters). Rotating invalidates prior links; new joiners are automatically skipped from earlier bills.' }),
    el('div', { className: 'inline-form mt-sm', style: 'flex-wrap:wrap;' },
      el('input', { type: 'text', readonly: true, value: shareUrl, 'aria-label': 'Shareable invite link', style: 'flex:1;min-width:220px;' }),
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => copyToClipboard(shareUrl, 'Invite link copied!'), textContent: 'Copy Link' }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm mono', onClick: () => copyToClipboard(formattedCode, `Join code ${formattedCode} copied!`), textContent: `Code: ${formattedCode}` })
    )
  );
}

function buildMemberControls({ member, isAdmin, isActiveTrip, isSelf, handlers }) {
  const controls = [];
  if (isActiveTrip && (isSelf || isAdmin)) {
    controls.push(el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openUpiModal(member, (upiId) => handlers.onUpdateMember(member.id, { upiId })), textContent: 'UPI ID' }));
  }
  if (isActiveTrip && isAdmin) {
    controls.push(member.status === MEMBER_STATUS.ACTIVE
      ? el('button', { type: 'button', className: 'btn btn-warning btn-sm', onClick: () => openLeaveDateModal(member, (leftAt) => handlers.onUpdateMember(member.id, { status: MEMBER_STATUS.LEFT, leftAt })), textContent: 'Mark Left' })
      : el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onUpdateMember(member.id, { status: MEMBER_STATUS.ACTIVE }), textContent: 'Reactivate' }));
    controls.push(
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => handlers.onUpdateMember(member.id, { role: member.role === MEMBER_ROLES.ADMIN ? MEMBER_ROLES.MEMBER : MEMBER_ROLES.ADMIN }), textContent: member.role === MEMBER_ROLES.ADMIN ? 'Make Member' : 'Make Admin' }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openJoinDateModal(member, (joinedAt) => handlers.onUpdateMember(member.id, { joinedAt })), textContent: 'Join Date' })
    );
  } else if (isActiveTrip && isSelf && member.status === MEMBER_STATUS.ACTIVE) {
    controls.push(el('button', { type: 'button', className: 'btn btn-warning btn-sm', onClick: () => openLeaveDateModal(member, (leftAt) => handlers.onUpdateMember(member.id, { status: MEMBER_STATUS.LEFT, leftAt })), textContent: 'Leave Early' }));
  }
  return controls;
}

function buildMemberRow({ member, idx, trip, balanceById, viewer, isAdmin, isActiveTrip, handlers }) {
  const label = member.displayName || member.name;
  const isSelf = viewer?.id === member.id;
  const stat = balanceById.get(member.id);
  const memberIsAdmin = member.role === MEMBER_ROLES.ADMIN;
  const memberIsActive = member.status === MEMBER_STATUS.ACTIVE;

  return el('div', { className: 'list-row' },
    el('div', { style: 'display:flex;gap:0.65rem;align-items:flex-start;' },
      avatarBadge(label, idx),
      el('div', {},
        el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.2rem;' },
          el('span', { className: `pill ${memberIsAdmin ? 'pill-primary' : 'pill-muted'}`, textContent: memberIsAdmin ? 'Admin' : 'Member' }),
          el('span', { className: `pill ${memberIsActive ? 'pill-success' : 'pill-warning'}`, textContent: memberIsActive ? 'Active' : 'Left' }),
          isSelf ? el('span', { className: 'meta-chip', textContent: 'You' }) : null
        ),
        el('div', { className: 'strong', textContent: label }),
        el('div', { className: 'xs muted', textContent: `Joined: ${formatShortDate(member.joinedAt)}${member.leftAt ? ` · Left: ${formatShortDate(member.leftAt)}` : ''}` }),
        stat ? el('div', { className: 'xs muted', textContent: `Paid ${formatMoney(stat.paidMinor, trip.baseCurrency)} · Share ${formatMoney(stat.consumedMinor, trip.baseCurrency)}` }) : null,
        member.upiId ? el('div', { className: 'xs muted mono', textContent: `UPI: ${member.upiId}` }) : null
      )
    ),
    el('div', { className: 'stop-actions' }, ...buildMemberControls({ member, isAdmin, isActiveTrip, isSelf, handlers }))
  );
}

/**
 * Render the Group & Activity tab view.
 * @param {HTMLElement} container
 * @param {object} handlers
 */
export function renderMembersView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, logs, analytics } = snap;
  const viewer = snap.viewer;
  const isAdmin = viewer?.role === MEMBER_ROLES.ADMIN;
  const isActiveTrip = trip.status === TRIP_STATUS.ACTIVE;
  const balanceById = new Map((analytics?.memberBalances || []).map((b) => [b.memberId, b]));

  const inviteCard = buildInviteCard({ trip, isAdmin, isActiveTrip, handlers });
  const membersCard = el('div', { className: 'card' },
    el('h2', { textContent: `Group (${members.length})` }),
    ...members.map((member, idx) => buildMemberRow({ member, idx, trip, balanceById, viewer, isAdmin, isActiveTrip, handlers }))
  );
  const logCard = el('div', { className: 'card' },
    el('h2', { textContent: 'Activity Log' }),
    logs.length === 0
      ? el('p', { className: 'muted small', textContent: 'No activity recorded yet.' })
      : el('div', { className: 'mt-sm' }, logs.map((l) => el('div', { className: 'list-row' },
          el('div', {}, el('span', { className: 'strong small', textContent: l.actorName }), el('span', { className: 'small muted', textContent: ` — ${l.detail}` })),
          el('span', { className: 'xs muted', textContent: formatShortDate(l.createdAt) })
        )))
  );

  mount(container, inviteCard, el('div', { className: 'split-layout-even' }, membersCard, logCard));
}
