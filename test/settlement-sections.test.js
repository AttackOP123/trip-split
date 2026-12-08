import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateMultiPayerSplits,
  computeEqualSplits,
  computeTripAnalytics,
  isMemberEligibleForExpense,
  resolveExpenseSplits
} from '../src/shared/settlement.js';
import { validateExpenseInput } from '../src/shared/validation.js';

test('Multi-section bill splitting combines Automatic and Manual sections with tax/tip and late-joiner rules', () => {
  const members = [
    { id: 'aman', name: 'Aman', joinedAt: '2026-12-01', leftAt: null },
    { id: 'riya', name: 'Riya', joinedAt: '2026-12-01', leftAt: null },
    { id: 'neha', name: 'Neha', joinedAt: '2026-12-04', leftAt: null }
  ];

  const exp = validateExpenseInput({
    title: 'Jaipur Stay & Dining',
    venueName: 'Taj Lake Haveli',
    category: 'stay',
    expenseDate: '2026-12-02',
    amount: '3000',
    taxPercent: 10,
    paidBy: 'aman',
    splitType: 'sections',
    sections: [
      { label: 'Shared Room', mode: 'auto_equal', amount: '2000', participantIds: ['aman', 'riya'] },
      { label: 'Room Service', mode: 'manual_exact', amount: '1000', exactSplits: [{ memberId: 'aman', amount: '200' }, { memberId: 'riya', amount: '800' }] }
    ]
  }, 'INR');

  assert.equal(exp.error, undefined);
  assert.equal(exp.value.venueName, 'Taj Lake Haveli');
  assert.equal(exp.value.amountMinor, 330000);

  const resolved = resolveExpenseSplits({
    amountMinor: exp.value.amountMinor, splitType: exp.value.splitType, expenseDate: exp.value.expenseDate,
    adminOverride: false, callerIsAdmin: true, sections: exp.value.sections, members, baseCurrency: 'INR', originalCurrency: 'INR'
  });
  assert.equal(resolved.splits.find((s) => s.memberId === 'aman').shareMinor, 132000);
  assert.equal(resolved.splits.find((s) => s.memberId === 'riya').shareMinor, 198000);

  const blocked = resolveExpenseSplits({
    amountMinor: 200000, splitType: 'sections', expenseDate: '2026-12-02', adminOverride: false, callerIsAdmin: true,
    sections: [{ label: 'Room', mode: 'auto_equal', amountMinor: 200000, participantIds: ['aman', 'neha'], exactSplits: [], shareSplits: [] }],
    members, baseCurrency: 'INR', originalCurrency: 'INR'
  });
  assert.match(blocked.error, /Neha/);

  const dupMembers = [
    { id: 'm1', name: 'Priya', joinedAt: '2026-12-01', leftAt: null },
    { id: 'm2', name: 'Priya', joinedAt: '2026-12-05', leftAt: null }
  ];
  const dupErr = resolveExpenseSplits({
    amountMinor: 10000, splitType: 'equal', expenseDate: '2026-12-02', adminOverride: false, callerIsAdmin: true,
    participantIds: ['m1', 'm2'], members: dupMembers, baseCurrency: 'INR'
  });
  assert.match(dupErr.error, /Priya \(#2\)/);
});

test('PS Sample Scenario (Rajasthan Trip): Aman, Riya, Karan, Neha late-joiner Day 4 & settlement numbers', () => {
  const members = [
    { id: 'aman', name: 'Aman', role: 'admin', status: 'active', joinedAt: '2026-12-01T00:00:00Z', leftAt: null },
    { id: 'riya', name: 'Riya', role: 'member', status: 'active', joinedAt: '2026-12-01T08:00:00Z', leftAt: null },
    { id: 'karan', name: 'Karan', role: 'member', status: 'active', joinedAt: '2026-12-01T08:00:00Z', leftAt: null },
    { id: 'neha', name: 'Neha', role: 'member', status: 'active', joinedAt: '2026-12-04T09:00:00Z', leftAt: null }
  ];

  const hotelRes = resolveExpenseSplits({
    amountMinor: 900000, splitType: 'equal', expenseDate: '2026-12-01', adminOverride: false, callerIsAdmin: true,
    participantIds: members.filter((m) => isMemberEligibleForExpense(m, '2026-12-01')).map((m) => m.id), members, baseCurrency: 'INR'
  });
  assert.equal(hotelRes.splits.length, 3);

  const dinnerRes = resolveExpenseSplits({
    amountMinor: 240000, splitType: 'equal', expenseDate: '2026-12-02', adminOverride: false, callerIsAdmin: false,
    participantIds: members.filter((m) => isMemberEligibleForExpense(m, '2026-12-02')).map((m) => m.id), members, baseCurrency: 'INR'
  });
  assert.equal(dinnerRes.splits.length, 3);

  const scooterRes = resolveExpenseSplits({
    amountMinor: 120000, splitType: 'equal', expenseDate: '2026-12-04', adminOverride: false, callerIsAdmin: false,
    participantIds: members.filter((m) => isMemberEligibleForExpense(m, '2026-12-04')).map((m) => m.id), members, baseCurrency: 'INR'
  });
  assert.equal(scooterRes.splits.length, 4);

  const expenses = [
    { id: 'e1', amountMinor: 900000, category: 'stay', expenseDate: '2026-12-01', paidBy: 'aman', splits: hotelRes.splits },
    { id: 'e2', amountMinor: 240000, category: 'food', expenseDate: '2026-12-02', paidBy: 'riya', splits: dinnerRes.splits },
    { id: 'e3', amountMinor: 120000, category: 'transport', expenseDate: '2026-12-04', paidBy: 'karan', splits: scooterRes.splits }
  ];

  const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, []);
  assert.equal(analytics.totalMinor, 1260000);

  const byId = new Map(analytics.memberBalances.map((m) => [m.memberId, m]));
  assert.equal(byId.get('aman').consumedMinor, 410000);
  assert.equal(byId.get('aman').netMinor, 490000);
  assert.equal(byId.get('riya').consumedMinor, 410000);
  assert.equal(byId.get('riya').netMinor, -170000);
  assert.equal(byId.get('karan').consumedMinor, 410000);
  assert.equal(byId.get('karan').netMinor, -290000);
  assert.equal(byId.get('neha').consumedMinor, 30000);
  assert.equal(byId.get('neha').netMinor, -30000);

  assert.deepEqual(analytics.transfers, [
    { fromMemberId: 'karan', toMemberId: 'aman', amountMinor: 290000 },
    { fromMemberId: 'riya', toMemberId: 'aman', amountMinor: 170000 },
    { fromMemberId: 'neha', toMemberId: 'aman', amountMinor: 30000 }
  ]);
});

test('Multi-payer fixed upfront cost allocates exact shares per payer and per participant without drift', () => {
  const exp = validateExpenseInput({
    title: 'Jaipur Heritage Hotel', category: 'stay', expenseDate: '2026-12-01', amount: '100.01', isFixedCost: true,
    payers: [{ memberId: 'aman', amount: '60.01' }, { memberId: 'riya', amount: '40.00' }],
    participantIds: ['aman', 'riya', 'karan']
  }, 'INR');
  assert.equal(exp.error, undefined);
  assert.equal(exp.value.payers.length, 2);

  const targetSplits = computeEqualSplits(exp.value.amountMinor, ['aman', 'riya', 'karan']).map((s) => ({ ...s, isOverride: 0 }));
  const batches = allocateMultiPayerSplits(exp.value.payers, targetSplits);
  assert.equal(batches.length, 2);
  assert.equal(batches[0].splits.reduce((s, x) => s + x.shareMinor, 0), 6001);
  assert.equal(batches[1].splits.reduce((s, x) => s + x.shareMinor, 0), 4000);

  const combined = new Map();
  for (const b of batches) for (const sp of b.splits) combined.set(sp.memberId, (combined.get(sp.memberId) || 0) + sp.shareMinor);
  for (const t of targetSplits) assert.equal(combined.get(t.memberId), t.shareMinor);
});
