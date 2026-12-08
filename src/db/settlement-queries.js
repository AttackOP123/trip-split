/**
 * Settlement payment persistence helpers shared by TripRepository.
 */

import { randomUUID } from 'node:crypto';

/** Records a settled transfer payment between two trip members atomically. */
export async function addSettlementPaymentRecord(repo, { tripId, paymentInput, createdBy, actorName, expectedVersion }) {
  const now = new Date().toISOString();
  const paymentId = `pay_${randomUUID().slice(0, 12)}`;
  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    await tx.query(
      `INSERT INTO settlement_payments (id, trip_id, from_member_id, to_member_id, amount_minor, method, note, paid_at, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        paymentId, tripId, paymentInput.fromMemberId, paymentInput.toMemberId,
        paymentInput.amountMinor, paymentInput.method, paymentInput.note,
        paymentInput.paidAt, createdBy, now
      ]
    );
    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'settlement.paid',
      detail: paymentInput.detail || 'Recorded settlement payment'
    });
  });
  return paymentId;
}

/** Reverts a recorded settlement payment atomically. */
export async function deleteSettlementPaymentRecord(repo, { tripId, paymentId, expectedVersion, actorName }) {
  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    await tx.query('DELETE FROM settlement_payments WHERE id = $1 AND trip_id = $2', [paymentId, tripId]);
    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'settlement.reverted',
      detail: 'Reverted a recorded settlement payment'
    });
  });
}
