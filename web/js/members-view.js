/**
 * Members, Invite Link, Late-Joiner/Early-Leaver Status, Roles, and Activity Log view.
 */

import { MEMBER_ROLES, MEMBER_STATUS, TRIP_STATUS } from '/shared/constants.js';
import { formatJoinCode, isTimestampAfter, normalizeDateInput, validateUpiId } from '/shared/validation.js';
import {
  avatarBadge,
  closeModal,
  copyToClipboard,
  el,
  formatMoney,
  formatShortDate,
  mount,
  openModal,
  padDateTimeLocal,
  toLocalDateTimeInputValue
} from './dom.js';
import { state } from './store.js';

function openLeaveDateModal(member, onConfirm) {
  const dateInput = el('input', { id: 'leave-date-input', type: 'datetime-local', value: toLocalDateTimeInputValue(new Date()), required: true });
  const errorBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-warning', textContent: 'Mark Left' });

  openModal(`Mark ${member.name} as Left`, el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      const rawNormalized = normalizeDateInput(dateInput.value);
      if (!rawNormalized) {
        errorBox.textContent = 'Enter a valid exit date and time.';
        errorBox.hidden = false;
        return;
      }
      const normalized = rawNormalized.length > 10 ? new Date(rawNormalized).toISOString() : rawNormalized;
      if (isTimestampAfter(member.joinedAt, normalized)) {
        errorBox.textContent = 'Exit date cannot be earlier than join date.';
        errorBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        await onConfirm(normalized);
        closeModal();
      } catch (err) {
        errorBox.textContent = err.message || 'Failed to update member.';
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('p', { className: 'small muted field-full', textContent: `${member.name} will not be charged for expenses after this exit date/time.` }),
    el('div', { className: 'field field-full' }, el('label', { for: 'leave-date-input', textContent: 'Exit Date & Time' }), dateInput),
    errorBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  ));
}

function openJoinDateModal(member, onConfirm) {
  const dateInput = el('input', { id: 'join-date-input', type: 'datetime-local', value: padDateTimeLocal(member.joinedAt), required: true });
  const errorBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Update Join Date' });

  openModal(`Edit Join Date: ${member.name}`, el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      const rawNormalized = normalizeDateInput(dateInput.value);
      if (!rawNormalized) {
        errorBox.textContent = 'Enter a valid join date and time.';
        errorBox.hidden = false;
        return;
      }
      const normalized = rawNormalized.length > 10 ? new Date(rawNormalized).toISOString() : rawNormalized;
      if (member.leftAt && isTimestampAfter(normalized, member.leftAt)) {
        errorBox.textContent = 'Join date cannot be later than existing exit date.';
        errorBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        await onConfirm(normalized);
        closeModal();
      } catch (err) {
        errorBox.textContent = err.message || 'Failed to update join date.';
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('p', { className: 'small muted field-full', textContent: 'Adjust join date to control automatic late-joiner expense eligibility.' }),
    el('div', { className: 'field field-full' }, el('label', { for: 'join-date-input', textContent: 'Joined Date & Time' }), dateInput),
    errorBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  ));
}

export function renderMembersView(container, handlers) {
  const snap = state.snapshot;
  if (!snap) return;

  const { trip, members, logs, analytics } = snap;
  const viewer = snap.viewer;
  const isAdmin = viewer?.role === MEMBER_ROLES.ADMIN;
  const isActiveTrip = trip.status === TRIP_STATUS.ACTIVE;
  const shareUrl = `${window.location.origin}/?trip=${encodeURIComponent(trip.joinCode)}`;
  const balanceById = new Map((analytics?.memberBalances || []).map((b) => [b.memberId, b]));

  const formattedCode = formatJoinCode(trip.joinCode);
  const inviteOpen = trip.inviteEnabled !== false;

  const inviteCard = el('div', { className: 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
      el('div', { style: 'display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
        el('h2', { style: 'margin:0;', textContent: 'Invite Friends' }),
        el('span', {
          className: `pill ${inviteOpen ? 'pill-success' : 'pill-warning'}`,
          textContent: inviteOpen ? 'Invites Open' : 'Invites Paused'
        })
      ),
      isActiveTrip && isAdmin
        ? el('div', { className: 'stop-actions' },
            el('button', {
              type: 'button', className: 'btn btn-ghost btn-sm',
              onClick: () => handlers.onToggleInvite(!inviteOpen),
              textContent: inviteOpen ? 'Pause Invites' : 'Resume Invites'
            }),
            el('button', {
              type: 'button', className: 'btn btn-secondary btn-sm',
              onClick: () => handlers.onRegenerateCode(),
              textContent: 'Rotate Code'
            })
          )
        : null
    ),
    el('p', { className: 'xs muted mt-sm', textContent: '8-character cryptographic join code (unambiguous characters). Rotating invalidates prior links; new joiners are automatically skipped from earlier bills.' }),
    el('div', { className: 'inline-form mt-sm', style: 'flex-wrap:wrap;' },
      el('input', { type: 'text', readonly: true, value: shareUrl, 'aria-label': 'Shareable invite link', style: 'flex:1;min-width:220px;' }),
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => copyToClipboard(shareUrl, 'Invite link copied!'), textContent: 'Copy Link' }),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm mono', onClick: () => copyToClipboard(formattedCode, `Join code ${formattedCode} copied!`), textContent: `Code: ${formattedCode}` })
    )
  );

  const memberCards = members.map((m, idx) => {
    const label = m.displayName || m.name;
    const isSelf = viewer?.id === m.id;
    const stat = balanceById.get(m.id);
    const controls = [];

    if (isActiveTrip && isAdmin) {
      if (m.status === MEMBER_STATUS.ACTIVE) {
        controls.push(el('button', { type: 'button', className: 'btn btn-warning btn-sm', onClick: () => openLeaveDateModal(m, (leftAt) => handlers.onUpdateMember(m.id, { status: MEMBER_STATUS.LEFT, leftAt })), textContent: 'Mark Left' }));
      } else {
        controls.push(el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onUpdateMember(m.id, { status: MEMBER_STATUS.ACTIVE }), textContent: 'Reactivate' }));
      }
      controls.push(
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => handlers.onUpdateMember(m.id, { role: m.role === MEMBER_ROLES.ADMIN ? MEMBER_ROLES.MEMBER : MEMBER_ROLES.ADMIN }), textContent: m.role === MEMBER_ROLES.ADMIN ? 'Make Member' : 'Make Admin' }),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => openJoinDateModal(m, (joinedAt) => handlers.onUpdateMember(m.id, { joinedAt })), textContent: 'Join Date' })
      );
    } else if (isActiveTrip && isSelf && m.status === MEMBER_STATUS.ACTIVE) {
      controls.push(el('button', { type: 'button', className: 'btn btn-warning btn-sm', onClick: () => openLeaveDateModal(m, (leftAt) => handlers.onUpdateMember(m.id, { status: MEMBER_STATUS.LEFT, leftAt })), textContent: 'Leave Early' }));
    }

    return el('div', { className: 'list-row' },
      el('div', { style: 'display:flex;gap:0.65rem;align-items:flex-start;' },
        avatarBadge(label, idx),
        el('div', {},
          el('div', { style: 'display:flex;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.2rem;' },
            el('span', { className: `pill ${m.role === 'admin' ? 'pill-primary' : 'pill-muted'}`, textContent: m.role === 'admin' ? 'Admin' : 'Member' }),
            el('span', { className: `pill ${m.status === 'active' ? 'pill-success' : 'pill-warning'}`, textContent: m.status === 'active' ? 'Active' : 'Left' }),
            isSelf ? el('span', { className: 'meta-chip', textContent: 'You' }) : null
          ),
          el('div', { className: 'strong', textContent: label }),
          el('div', { className: 'xs muted', textContent: `Joined: ${formatShortDate(m.joinedAt)}${m.leftAt ? ` · Left: ${formatShortDate(m.leftAt)}` : ''}` }),
          stat
            ? el('div', { className: 'xs muted', textContent: `Paid ${formatMoney(stat.paidMinor, trip.baseCurrency)} · Share ${formatMoney(stat.consumedMinor, trip.baseCurrency)}` })
            : null,
          m.upiId ? el('div', { className: 'xs muted mono', textContent: `UPI: ${m.upiId}` }) : null
        )
      ),
      el('div', { className: 'stop-actions' },
        ...(isActiveTrip && (isSelf || isAdmin)
          ? [
              el('button', {
                type: 'button', className: 'btn btn-ghost btn-sm',
                onClick: () => {
                  const upiInput = el('input', { id: 'modal-upi-input', type: 'text', value: m.upiId || '', placeholder: 'name@okaxis', maxlength: 80 });
                  const errBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
                  openModal(`UPI ID for ${m.name}`, el('form', {
                    className: 'grid-form', novalidate: true,
                    onSubmit: async (e) => {
                      e.preventDefault();
                      errBox.hidden = true;
                      const validated = validateUpiId(upiInput.value);
                      if (validated === null) {
                        errBox.textContent = 'Invalid UPI ID format (expected name@bank).';
                        errBox.hidden = false;
                        return;
                      }
                      try {
                        await handlers.onUpdateMember(m.id, { upiId: validated });
                        closeModal();
                      } catch (err) {
                        errBox.textContent = err.message;
                        errBox.hidden = false;
                      }
                    }
                  },
                    el('div', { className: 'field field-full' }, el('label', { for: 'modal-upi-input', textContent: 'UPI ID (optional)' }), upiInput),
                    errBox,
                    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
                      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
                      el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Save' })
                    )
                  ));
                },
                textContent: 'UPI ID'
              })
            ]
          : []),
        ...controls
      )
    );
  });

  const membersCard = el('div', { className: 'card' }, el('h2', { textContent: `Group (${members.length})` }), ...memberCards);
  const logCard = el('div', { className: 'card' },
    el('h2', { textContent: 'Activity Log' }),
    logs.length === 0
      ? el('p', { className: 'muted small', textContent: 'No activity recorded yet.' })
      : el('div', { className: 'mt-sm' },
          logs.map((l) =>
            el('div', { className: 'list-row' },
              el('div', {}, el('span', { className: 'strong small', textContent: l.actorName }), el('span', { className: 'small muted', textContent: ` — ${l.detail}` })),
              el('span', { className: 'xs muted', textContent: formatShortDate(l.createdAt) })
            )
          )
        )
  );

  mount(container, inviteCard, el('div', { className: 'split-layout-even' }, membersCard, logCard));
}
