import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEqualSplits,
  computeTripAnalytics,
  computeWeightedSplits,
  isMemberEligibleForExpense,
  resolveExpenseSplits,
  simplifyDebts
} from '../src/shared/settlement.js';
import {
  convertToBaseMinor,
  formatCurrency,
  formatJoinCode,
  normalizeDateInput,
  normalizeJoinCode,
  toMinorUnits,
  validateExpenseInput,
  validateRegisterUser,
  validateSettlementPaymentInput,
  validateUpdateTrip,
  validateUpiId
} from '../src/shared/validation.js';

test('toMinorUnits parses decimals without IEEE-754 float drift', () => {
  assert.equal(toMinorUnits('19.99', 'INR'), 1999);
  assert.equal(toMinorUnits(19.99, 'USD'), 1999);
  assert.equal(toMinorUnits('9000', 'INR'), 900000);
  assert.equal(toMinorUnits('500', 'JPY'), 500);
  assert.equal(toMinorUnits('-10', 'INR'), null);
});

test('computeEqualSplits handles uneven division so sum matches total exactly', () => {
  const splits = computeEqualSplits(10000, ['a', 'b', 'c']);
  assert.deepEqual(splits.map((s) => s.shareMinor), [3334, 3333, 3333]);
  assert.equal(splits.reduce((acc, s) => acc + s.shareMinor, 0), 10000);

  const seven = computeEqualSplits(10, ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(seven.reduce((acc, s) => acc + s.shareMinor, 0), 10);
});

test('Late joiner and early leaver eligibility rules + Admin override', () => {
  const members = [
    { id: 'aman', name: 'Aman', joinedAt: '2026-12-01T07:00:00Z', leftAt: null },
    { id: 'riya', name: 'Riya', joinedAt: '2026-12-01T07:30:00Z', leftAt: '2026-12-03T18:00:00Z' },
    { id: 'neha', name: 'Neha', joinedAt: '2026-12-04T09:00:00Z', leftAt: null }
  ];

  assert.equal(isMemberEligibleForExpense(members[0], '2026-12-02'), true);
  assert.equal(isMemberEligibleForExpense(members[1], '2026-12-02'), true);
  assert.equal(isMemberEligibleForExpense(members[2], '2026-12-02'), false);
  assert.equal(isMemberEligibleForExpense(members[1], '2026-12-05'), false);
  assert.equal(isMemberEligibleForExpense(members[2], '2026-12-05'), true);

  const blocked = resolveExpenseSplits({ amountMinor: 30000, splitType: 'equal', expenseDate: '2026-12-02', adminOverride: false, callerIsAdmin: true, participantIds: ['aman', 'riya', 'neha'], exactSplits: [], members, baseCurrency: 'INR' });
  assert.match(blocked.error, /Neha/);

  const nonAdminOverride = resolveExpenseSplits({ amountMinor: 30000, splitType: 'equal', expenseDate: '2026-12-02', adminOverride: true, callerIsAdmin: false, participantIds: ['aman', 'riya', 'neha'], exactSplits: [], members, baseCurrency: 'INR' });
  assert.match(nonAdminOverride.error, /Trip Admin/);

  const allowed = resolveExpenseSplits({ amountMinor: 30000, splitType: 'equal', expenseDate: '2026-12-02', adminOverride: true, callerIsAdmin: true, participantIds: ['aman', 'riya', 'neha'], exactSplits: [], members, baseCurrency: 'INR' });
  assert.equal(allowed.splits.length, 3);
  assert.equal(allowed.splits.find((s) => s.memberId === 'neha').isOverride, 1);
});

test('Payer included in split does not owe themselves & subset split isolates others', () => {
  const members = [
    { id: 'a', name: 'Aman', role: 'admin', status: 'active', joinedAt: '2026-12-01' },
    { id: 'b', name: 'Riya', role: 'member', status: 'active', joinedAt: '2026-12-01' },
    { id: 'c', name: 'Karan', role: 'member', status: 'active', joinedAt: '2026-12-01' }
  ];
  const expenses = [
    { id: 'e1', amountMinor: 20000, category: 'food', expenseDate: '2026-12-01', paidBy: 'a', splits: [{ memberId: 'a', shareMinor: 10000 }, { memberId: 'b', shareMinor: 10000 }] }
  ];

  const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, []);
  const byId = new Map(analytics.memberBalances.map((m) => [m.memberId, m]));
  assert.equal(byId.get('a').netMinor, 10000);
  assert.equal(byId.get('b').netMinor, -10000);
  assert.equal(byId.get('c').netMinor, 0);
  assert.deepEqual(analytics.transfers, [{ fromMemberId: 'b', toMemberId: 'a', amountMinor: 10000 }]);
});

test('Circular debt (A -> B -> C -> A) simplifies to zero transfers', () => {
  const members = [
    { id: 'a', name: 'A', role: 'admin', status: 'active', joinedAt: '2026-12-01' },
    { id: 'b', name: 'B', role: 'member', status: 'active', joinedAt: '2026-12-01' },
    { id: 'c', name: 'C', role: 'member', status: 'active', joinedAt: '2026-12-01' }
  ];
  const expenses = [
    { id: 'e1', amountMinor: 50000, category: 'food', expenseDate: '2026-12-01', paidBy: 'a', splits: [{ memberId: 'b', shareMinor: 50000 }] },
    { id: 'e2', amountMinor: 50000, category: 'food', expenseDate: '2026-12-01', paidBy: 'b', splits: [{ memberId: 'c', shareMinor: 50000 }] },
    { id: 'e3', amountMinor: 50000, category: 'food', expenseDate: '2026-12-01', paidBy: 'c', splits: [{ memberId: 'a', shareMinor: 50000 }] }
  ];

  const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, []);
  assert.equal(analytics.rawPairwiseCount, 3);
  assert.equal(analytics.transfers.length, 0);
  assert.equal(analytics.savedTransactions, 3);
});

test('simplifyDebts settles exact-match pairs first and stays <= N-1 transfers', () => {
  const transfers = simplifyDebts([
    { memberId: 'm1', netMinor: 5000 },
    { memberId: 'm2', netMinor: -5000 },
    { memberId: 'm3', netMinor: 3000 },
    { memberId: 'm4', netMinor: -1000 },
    { memberId: 'm5', netMinor: -2000 }
  ]);
  assert.equal(transfers.length, 3);
  assert.equal(formatCurrency(5000, 'INR'), '₹50');
});

test('Strict input validation rejects impossible calendar dates, bad UPI IDs, and unreadable titles', () => {
  assert.equal(normalizeDateInput('2026-02-30'), null);
  assert.equal(normalizeDateInput('2026-04-31'), null);
  assert.equal(normalizeDateInput('2024-02-29'), '2024-02-29');
  assert.equal(validateUpiId('bad-upi-without-at'), null);
  assert.equal(validateUpiId('aman@okaxis'), 'aman@okaxis');

  assert.ok(validateExpenseInput({ title: '---', amount: 500, category: 'food', expenseDate: '2026-12-01', paidBy: 'a' }, 'INR').error);
  assert.ok(validateExpenseInput({ title: 'Dinner', amount: 500, taxPercent: 150, category: 'food', expenseDate: '2026-12-01', paidBy: 'a' }, 'INR').error);
});

test('Restaurant tax/tip %, JPY-to-INR conversion, and weighted shares preserve exact minor units', () => {
  const exp = validateExpenseInput({
    title: 'Sushi Dinner', amount: '1000', originalCurrency: 'JPY', exchangeRate: 0.56,
    taxPercent: 5, tipPercent: 10, category: 'food', expenseDate: '2026-12-02', paidBy: 'a', splitType: 'shares'
  }, 'INR');
  assert.equal(exp.error, undefined);
  assert.equal(exp.value.originalAmountMinor, 1150);
  assert.equal(convertToBaseMinor(1150, 'JPY', 'INR', 0.56), 64400);
  assert.equal(exp.value.amountMinor, 64400);

  const shares = computeWeightedSplits(10000, [{ memberId: 'a', shares: 2 }, { memberId: 'b', shares: 1 }, { memberId: 'c', shares: 1 }]);
  assert.deepEqual(shares.map((s) => s.shareMinor), [5000, 2500, 2500]);

  const oddShares = computeWeightedSplits(1000, [{ memberId: 'a', shares: 2 }, { memberId: 'b', shares: 1 }]);
  assert.equal(oddShares.reduce((s, x) => s + x.shareMinor, 0), 1000);
});

test('Recorded settlement payments update net balances and remaining transfers without inflating trip spend', () => {
  const members = [
    { id: 'a', name: 'Aman', role: 'admin', status: 'active', joinedAt: '2026-12-01' },
    { id: 'b', name: 'Riya', role: 'member', status: 'active', joinedAt: '2026-12-01' }
  ];
  const expenses = [
    { id: 'e1', amountMinor: 10000, category: 'food', expenseDate: '2026-12-01', paidBy: 'a', splits: [{ memberId: 'a', shareMinor: 5000 }, { memberId: 'b', shareMinor: 5000 }] }
  ];
  const payments = [{ id: 'p1', fromMemberId: 'b', toMemberId: 'a', amountMinor: 5000, method: 'upi', paidAt: '2026-12-02T10:00:00Z' }];

  const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, [], payments);
  assert.equal(analytics.totalMinor, 10000);
  assert.equal(analytics.totalSettledMinor, 5000);
  assert.equal(analytics.transfers.length, 0);
  assert.equal(analytics.memberBalances.find((m) => m.memberId === 'a').netMinor, 0);
  assert.equal(analytics.memberBalances.find((m) => m.memberId === 'b').netMinor, 0);

  assert.ok(validateSettlementPaymentInput({ fromMemberId: 'a', toMemberId: 'a', amount: '100' }, 'INR').error);
  assert.ok(validateUpdateTrip({ name: 'Go', startDate: '2026-12-05', endDate: '2026-12-01', budget: '100' }, 'INR').error);
  assert.equal(normalizeJoinCode('k9p4-m2x8'), 'K9P4M2X8');
  assert.equal(formatJoinCode('K9P4M2X8'), 'K9P4-M2X8');
  assert.ok(validateRegisterUser({ name: 'A', email: 'bad', password: '123' }).error);
  assert.equal(validateRegisterUser({ name: 'Aarav', email: 'Aarav@Example.COM', password: 'Password123' }).value.email, 'aarav@example.com');
});
