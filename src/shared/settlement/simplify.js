/**
 * Debt simplification engine eliminating circular debts via exact-pair matching and min-cash-flow.
 */

const sortDesc = (a, b) => (b.amount - a.amount) || a.memberId.localeCompare(b.memberId);

function splitDebtorsAndCreditors(balances) {
  const creditors = [];
  const debtors = [];
  for (const b of balances) {
    if (b.netMinor > 0) creditors.push({ memberId: b.memberId, amount: b.netMinor });
    else if (b.netMinor < 0) debtors.push({ memberId: b.memberId, amount: -b.netMinor });
  }
  creditors.sort(sortDesc);
  debtors.sort(sortDesc);
  return { creditors, debtors };
}

function matchExactPairs(debtors, creditors, transfers) {
  const creditorsByAmount = new Map();
  for (const c of creditors) {
    const bucket = creditorsByAmount.get(c.amount) || [];
    bucket.push(c);
    creditorsByAmount.set(c.amount, bucket);
  }
  for (const d of debtors) {
    if (d.amount === 0) continue;
    const bucket = creditorsByAmount.get(d.amount);
    if (bucket && bucket.length > 0) {
      const matched = bucket.shift();
      transfers.push({ fromMemberId: d.memberId, toMemberId: matched.memberId, amountMinor: d.amount });
      d.amount = 0;
      matched.amount = 0;
    }
  }
}

function settleRemainingGreedy(debtors, creditors, transfers) {
  const remCreditors = creditors.filter((c) => c.amount > 0).sort(sortDesc);
  const remDebtors = debtors.filter((d) => d.amount > 0).sort(sortDesc);
  let cIdx = 0;
  let dIdx = 0;

  while (cIdx < remCreditors.length && dIdx < remDebtors.length) {
    const creditor = remCreditors[cIdx];
    const debtor = remDebtors[dIdx];
    const transferMinor = Math.min(creditor.amount, debtor.amount);
    if (transferMinor > 0 && debtor.memberId !== creditor.memberId) {
      transfers.push({ fromMemberId: debtor.memberId, toMemberId: creditor.memberId, amountMinor: transferMinor });
    }
    creditor.amount -= transferMinor;
    debtor.amount -= transferMinor;
    if (creditor.amount === 0) cIdx++;
    if (debtor.amount === 0) dIdx++;
  }
}

/**
 * Minimizes settlement transactions using exact-pair elimination (O(N log N)) + greedy min-cash-flow.
 * @param {Array<{ memberId: string, netMinor: number }>} balances
 * @returns {Array<{ fromMemberId: string, toMemberId: string, amountMinor: number }>}
 */
export function simplifyDebts(balances) {
  const { creditors, debtors } = splitDebtorsAndCreditors(balances);
  const transfers = [];
  matchExactPairs(debtors, creditors, transfers);
  settleRemainingGreedy(debtors, creditors, transfers);
  return transfers;
}

/**
 * Counts irreducible pairwise debts before circular-debt simplification.
 * @param {Array<object>} expenses
 * @returns {number}
 */
export function computeRawPairwiseCount(expenses) {
  const pairLedger = new Map();
  for (const exp of expenses) {
    for (const split of exp.splits || []) {
      if (split.memberId === exp.paidBy || split.shareMinor <= 0) continue;
      const forward = `${split.memberId}->${exp.paidBy}`;
      const reverse = `${exp.paidBy}->${split.memberId}`;
      if (pairLedger.has(reverse)) {
        const diff = pairLedger.get(reverse) - split.shareMinor;
        if (diff > 0) pairLedger.set(reverse, diff);
        else if (diff < 0) { pairLedger.delete(reverse); pairLedger.set(forward, -diff); }
        else pairLedger.delete(reverse);
      } else {
        pairLedger.set(forward, (pairLedger.get(forward) || 0) + split.shareMinor);
      }
    }
  }
  return pairLedger.size;
}
