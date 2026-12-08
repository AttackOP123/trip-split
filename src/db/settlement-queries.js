/**
 * Settlement payment persistence helpers.
 */

import { AUDIT_ACTIONS } from '../shared/constants.js';
import { newId } from './helpers.js';
import { runVersioned } from './versioning.js';

/**
 * Records a settled transfer payment between two trip members atomically.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<string>}
 */
export async function addSettlementPaymentRecord(db, { tripId, paymentInput, createdBy, actorName, expectedVersion }) {
  const paymentId = newId('pay');
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.SETTLEMENT_PAID,
      detail: paymentInput.detail || 'Recorded settlement payment'
    },
    (tx, { now }) =>
      tx.query(
        `INSERT INTO settlement_payments (id, trip_id, from_member_id, to_member_id, amount_minor, method, note, paid_at, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          paymentId, tripId, paymentInput.fromMemberId, paymentInput.toMemberId,
          paymentInput.amountMinor, paymentInput.method, paymentInput.note,
          paymentInput.paidAt, createdBy, now
        ]
      )
  );
  return paymentId;
}

/**
 * Reverts a recorded settlement payment atomically.
 * @param {object} db
 * @param {object} params
 * @returns {Promise<void>}
 */
export async function deleteSettlementPaymentRecord(db, { tripId, paymentId, expectedVersion, actorName }) {
  await runVersioned(
    db,
    {
      tripId,
      expectedVersion,
      actorName,
      action: AUDIT_ACTIONS.SETTLEMENT_REVERTED,
      detail: 'Reverted a recorded settlement payment'
    },
    (tx) => tx.query('DELETE FROM settlement_payments WHERE id = $1 AND trip_id = $2', [paymentId, tripId])
  );
}
