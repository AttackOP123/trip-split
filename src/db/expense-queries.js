/**
 * Expense & multi-payer batch persistence helpers shared by TripRepository.
 */

import { randomUUID } from 'node:crypto';

/**
 * Inserts a batch of expense splits in a single parameterized multi-row statement.
 * @param {object} tx
 * @param {string} expenseId
 * @param {Array<{ memberId: string, shareMinor: number, isOverride: number }>} splits
 */
export async function insertSplitsBatch(tx, expenseId, splits) {
  if (!splits || splits.length === 0) return;
  const placeholders = [];
  const params = [];
  let idx = 1;
  for (const sp of splits) {
    placeholders.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++})`);
    params.push(expenseId, sp.memberId, sp.shareMinor, sp.isOverride ? 1 : 0);
  }
  await tx.query(
    `INSERT INTO expense_splits (expense_id, member_id, share_minor, is_override) VALUES ${placeholders.join(', ')}`,
    params
  );
}

/**
 * Inserts one or more linked expense rows (single or multi-payer upfront cost) atomically.
 * @param {import('./repository.js').TripRepository} repo
 * @param {object} params
 * @returns {Promise<Array<string>>}
 */
export async function addExpensesBatchRecord(repo, { tripId, entries, createdBy, actorName, expectedVersion }) {
  const now = new Date().toISOString();
  const createdIds = [];

  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    for (const entry of entries) {
      const expenseId = `exp_${randomUUID().slice(0, 12)}`;
      createdIds.push(expenseId);
      const { expenseInput, splits } = entry;
      await tx.query(
        `INSERT INTO expenses (id, trip_id, title, amount_minor, original_amount_minor, original_currency, exchange_rate, category, expense_date, paid_by, split_type, is_fixed_cost, admin_override, stop_id, venue_name, sections_json, notes, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)`,
        [
          expenseId, tripId, expenseInput.title, expenseInput.amountMinor,
          expenseInput.originalAmountMinor, expenseInput.originalCurrency, expenseInput.exchangeRate,
          expenseInput.category, expenseInput.expenseDate, expenseInput.paidBy, expenseInput.splitType,
          expenseInput.isFixedCost ? 1 : 0, expenseInput.adminOverride ? 1 : 0,
          expenseInput.stopId, expenseInput.venueName || '', JSON.stringify(expenseInput.sections || []),
          expenseInput.notes, createdBy, now
        ]
      );
      await insertSplitsBatch(tx, expenseId, splits);
    }

    const label = entries.length > 1
      ? `Logged "${entries[0].baseTitle || entries[0].expenseInput.title}" across ${entries.length} payers`
      : `Logged "${entries[0].expenseInput.title}"`;
    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'expense.added',
      detail: label
    });
  });

  return createdIds;
}

/**
 * Updates an expense and replaces its split rows atomically.
 * @param {import('./repository.js').TripRepository} repo
 * @param {object} params
 */
export async function updateExpenseRecord(repo, { tripId, expenseId, expenseInput, splits, actorName, expectedVersion }) {
  const now = new Date().toISOString();
  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    await tx.query(
      `UPDATE expenses
       SET title = $1, amount_minor = $2, original_amount_minor = $3, original_currency = $4,
           exchange_rate = $5, category = $6, expense_date = $7, paid_by = $8, split_type = $9,
           is_fixed_cost = $10, admin_override = $11, stop_id = $12, venue_name = $13,
           sections_json = $14, notes = $15, updated_at = $16
       WHERE id = $17 AND trip_id = $18`,
      [
        expenseInput.title, expenseInput.amountMinor, expenseInput.originalAmountMinor,
        expenseInput.originalCurrency, expenseInput.exchangeRate, expenseInput.category,
        expenseInput.expenseDate, expenseInput.paidBy, expenseInput.splitType,
        expenseInput.isFixedCost ? 1 : 0, expenseInput.adminOverride ? 1 : 0,
        expenseInput.stopId, expenseInput.venueName || '', JSON.stringify(expenseInput.sections || []),
        expenseInput.notes, now, expenseId, tripId
      ]
    );
    await tx.query('DELETE FROM expense_splits WHERE expense_id = $1', [expenseId]);
    await insertSplitsBatch(tx, expenseId, splits);
    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'expense.updated',
      detail: `Updated "${expenseInput.title}"`
    });
  });
}

/**
 * Deletes an expense row (cascade removes its splits) atomically.
 * @param {import('./repository.js').TripRepository} repo
 * @param {object} params
 */
export async function deleteExpenseRecord(repo, { tripId, expenseId, expectedVersion, actorName }) {
  await repo.db.withTransaction(async (tx) => {
    await repo._lockTripAndCheckVersion(tx, tripId, expectedVersion);
    await tx.query('DELETE FROM expenses WHERE id = $1 AND trip_id = $2', [expenseId, tripId]);
    await repo._bumpVersionAndLog(tx, {
      tripId,
      alreadyChecked: true,
      actorName,
      action: 'expense.deleted',
      detail: 'Removed an expense entry'
    });
  });
}
