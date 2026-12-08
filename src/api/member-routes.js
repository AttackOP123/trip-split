/**
 * Trip member update validators and route handler (`PATCH /members/:id`).
 */

import { MEMBER_ROLES, MEMBER_STATUS } from '../shared/constants.js';
import { AppError } from '../shared/errors.js';
import { isTimestampAfter, normalizeDateInput, validateUpiId } from '../shared/validation.js';
import { isTripAdmin } from './auth.js';

function applyJoinDateChange(target, rawJoinedAt, admin) {
  if (rawJoinedAt === undefined) return {};
  if (!admin) throw new AppError(403, 'Only a Trip Admin can edit join dates.');
  const joinedAt = normalizeDateInput(rawJoinedAt);
  if (!joinedAt) throw new AppError(400, 'Invalid join date/time.');
  if (target.leftAt && isTimestampAfter(joinedAt, target.leftAt)) {
    throw new AppError(400, 'Join date cannot be later than existing exit date.');
  }
  return { joinedAt, detail: `${target.name} join date -> ${joinedAt.slice(0, 10)}` };
}

function applyRoleChange(target, rawRole, admin, activeAdmins) {
  if (rawRole === undefined) return {};
  if (!admin) throw new AppError(403, 'Only a Trip Admin can change member roles.');
  if (rawRole !== MEMBER_ROLES.ADMIN && rawRole !== MEMBER_ROLES.MEMBER) {
    throw new AppError(400, 'Invalid role.');
  }
  if (target.role === MEMBER_ROLES.ADMIN && rawRole === MEMBER_ROLES.MEMBER && activeAdmins.length <= 1) {
    throw new AppError(400, 'At least one active Trip Admin is required.');
  }
  return { role: rawRole, detail: `role -> ${rawRole}` };
}

function applyStatusChange(target, body, { admin, isSelf, activeAdmins, nextJoined }) {
  if (body.status === undefined) return {};
  if (!admin && !(isSelf && body.status === MEMBER_STATUS.LEFT)) {
    throw new AppError(403, 'Only a Trip Admin can reactivate members.');
  }
  if (body.status === MEMBER_STATUS.LEFT) {
    if (target.role === MEMBER_ROLES.ADMIN && target.status === MEMBER_STATUS.ACTIVE && activeAdmins.length <= 1) {
      throw new AppError(400, 'Promote another member to Trip Admin before leaving.');
    }
    const leftAt = body.leftAt ? normalizeDateInput(body.leftAt) : new Date().toISOString();
    if (!leftAt) throw new AppError(400, 'Invalid exit date/time.');
    if (isTimestampAfter(nextJoined, leftAt)) {
      throw new AppError(400, 'Exit date cannot be earlier than join date.');
    }
    return { status: MEMBER_STATUS.LEFT, leftAt, detail: `${target.name} marked left (${leftAt.slice(0, 10)})` };
  }
  if (body.status === MEMBER_STATUS.ACTIVE) {
    return { status: MEMBER_STATUS.ACTIVE, leftAt: null, detail: `${target.name} reactivated` };
  }
  throw new AppError(400, 'Invalid member status.');
}

function applyUpiChange(target, rawUpiId) {
  if (rawUpiId === undefined) return {};
  const upiId = validateUpiId(rawUpiId);
  if (upiId === null) throw new AppError(400, 'Invalid UPI ID format (expected name@bank).');
  return { upiId, detail: `updated UPI ID for ${target.name}` };
}

/**
 * Handles `PATCH /members/:id` with role, self-leave, join-date, and UPI validation.
 * @param {object} ctx
 * @returns {Promise<{ status: number }>}
 */
export async function handleMemberPatch({ repo, snapshot, match, body, caller, expectedVersion }) {
  const target = snapshot.members.find((m) => m.id === match[1]);
  if (!target) throw new AppError(404, 'Member not found.');

  const isSelf = caller.id === target.id;
  const admin = isTripAdmin(caller);
  if (caller.status === MEMBER_STATUS.LEFT) {
    const onlyOwnUpi = isSelf && body.upiId !== undefined
      && body.joinedAt === undefined && body.role === undefined && body.status === undefined;
    if (!onlyOwnUpi) throw new AppError(403, 'Members who left the trip have read-only membership.');
  } else if (!admin && !isSelf) {
    throw new AppError(403, 'Only a Trip Admin can manage other members.');
  }

  const activeAdmins = snapshot.members.filter(
    (m) => m.role === MEMBER_ROLES.ADMIN && m.status === MEMBER_STATUS.ACTIVE
  );
  const joinFrag = applyJoinDateChange(target, body.joinedAt, admin);
  const nextJoined = joinFrag.joinedAt || target.joinedAt;
  const roleFrag = applyRoleChange(target, body.role, admin, activeAdmins);
  const statusFrag = applyStatusChange(target, body, { admin, isSelf, activeAdmins, nextJoined });
  const upiFrag = applyUpiChange(target, body.upiId);

  const detailParts = [joinFrag.detail, roleFrag.detail, statusFrag.detail, upiFrag.detail].filter(Boolean);
  if (detailParts.length === 0) throw new AppError(400, 'No valid member fields provided.');

  const patch = { ...joinFrag, ...roleFrag, ...statusFrag, ...upiFrag, detail: detailParts.join(', ') };
  await repo.updateMember({ tripId: snapshot.trip.id, memberId: target.id, patch, expectedVersion, actorName: caller.name });
  return { status: 200 };
}
