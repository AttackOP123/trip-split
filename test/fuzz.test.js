import test from 'node:test';
import assert from 'node:assert/strict';
import { computeEqualSplits, computeTripAnalytics, computeWeightedSplits, resolveExpenseSplits } from '../src/shared/settlement.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('Fuzz: 500 randomized multi-member expense scenarios conserve zero-sum balances and exact settlements', () => {
  const rand = mulberry32(20261207);
  const categories = ['stay', 'food', 'transport', 'activities', 'shopping', 'other'];

  for (let trial = 0; trial < 500; trial++) {
    const memberCount = 2 + Math.floor(rand() * 10);
    const members = Array.from({ length: memberCount }, (_, i) => ({
      id: `m${i}`,
      name: `User ${i}`,
      role: i === 0 ? 'admin' : 'member',
      status: 'active',
      joinedAt: '2026-12-01'
    }));

    const expenseCount = 1 + Math.floor(rand() * 25);
    const expenses = [];
    for (let e = 0; e < expenseCount; e++) {
      const amountMinor = 1 + Math.floor(rand() * 250000);
      const paidBy = members[Math.floor(rand() * memberCount)].id;
      const subsetCount = 1 + Math.floor(rand() * memberCount);
      const picked = [];
      for (let p = 0; p < subsetCount; p++) {
        picked.push(members[Math.floor(rand() * memberCount)].id);
      }
      const splits = computeEqualSplits(amountMinor, picked);
      assert.equal(
        splits.reduce((s, x) => s + x.shareMinor, 0),
        amountMinor,
        'Equal split must preserve exact total minor units'
      );

      expenses.push({
        id: `e${e}`,
        amountMinor,
        category: categories[Math.floor(rand() * categories.length)],
        expenseDate: `2026-12-0${1 + Math.floor(rand() * 8)}`,
        paidBy,
        splits
      });
    }

    const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, []);
    const netSum = analytics.memberBalances.reduce((s, m) => s + m.netMinor, 0);
    assert.equal(netSum, 0, `Trial ${trial}: sum of net balances must be 0`);

    const positiveSum = analytics.memberBalances
      .filter((m) => m.netMinor > 0)
      .reduce((s, m) => s + m.netMinor, 0);
    const transferSum = analytics.transfers.reduce((s, t) => s + t.amountMinor, 0);
    assert.equal(transferSum, positiveSum, `Trial ${trial}: settlement total must equal owed total`);
    assert.ok(analytics.transfers.length <= memberCount - 1, 'Transfers cannot exceed N-1');

    // Verify applying transfers zeroes out every member balance
    const postBalance = new Map(analytics.memberBalances.map((m) => [m.memberId, m.netMinor]));
    for (const t of analytics.transfers) {
      assert.notEqual(t.fromMemberId, t.toMemberId);
      assert.ok(t.amountMinor > 0);
      postBalance.set(t.fromMemberId, postBalance.get(t.fromMemberId) + t.amountMinor);
      postBalance.set(t.toMemberId, postBalance.get(t.toMemberId) - t.amountMinor);
    }
    for (const [id, rem] of postBalance.entries()) {
      assert.equal(rem, 0, `Trial ${trial}: member ${id} should settle cleanly to 0`);
    }
  }
});

test('Fuzz: 500 randomized weighted & sectioned splits preserve exact minor-unit totals', () => {
  const rand = mulberry32(99887766);
  const members = Array.from({ length: 6 }, (_, i) => ({
    id: `m${i}`,
    name: `Member ${i}`,
    role: i === 0 ? 'admin' : 'member',
    status: 'active',
    joinedAt: '2026-12-01'
  }));

  for (let trial = 0; trial < 500; trial++) {
    const totalMinor = 1 + Math.floor(rand() * 500000);
    const count = 1 + Math.floor(rand() * members.length);
    const picked = members.slice(0, count);
    const shareEntries = picked.map((m) => ({
      memberId: m.id,
      shares: Math.round((0.1 + rand() * 10) * 100) / 100
    }));

    const weighted = computeWeightedSplits(totalMinor, shareEntries);
    assert.equal(
      weighted.reduce((s, x) => s + x.shareMinor, 0),
      totalMinor,
      `Trial ${trial}: weighted shares must sum exactly to totalMinor`
    );

    const sec1Minor = Math.max(1, Math.floor(totalMinor * (0.2 + rand() * 0.6)));
    const sec2Minor = totalMinor - sec1Minor;
    if (sec2Minor > 0) {
      const secRes = resolveExpenseSplits({
        amountMinor: totalMinor,
        splitType: 'sections',
        expenseDate: '2026-12-02',
        adminOverride: false,
        callerIsAdmin: true,
        sections: [
          { label: 'Shared', mode: 'auto_equal', amountMinor: sec1Minor, participantIds: picked.map((m) => m.id) },
          { label: 'Weighted', mode: 'auto_shares', amountMinor: sec2Minor, shareSplits: shareEntries }
        ],
        members,
        baseCurrency: 'INR',
        originalCurrency: 'INR'
      });
      assert.equal(secRes.error, undefined);
      assert.equal(
        secRes.splits.reduce((s, x) => s + x.shareMinor, 0),
        totalMinor,
        `Trial ${trial}: sectioned shares must sum exactly to totalMinor`
      );
    }
  }
});
