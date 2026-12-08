import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateMultiPayerSplits,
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
  // ₹100.00 (10000 paise) split 3 ways -> 3334 + 3333 + 3333 = 10000
  const splits = computeEqualSplits(10000, ['a', 'b', 'c']);
  assert.deepEqual(
    splits.map((s) => s.shareMinor),
    [3334, 3333, 3333]
  );
  assert.equal(splits.reduce((acc, s) => acc + s.shareMinor, 0), 10000);

  // ₹0.10 (10 paise) split 7 ways -> 2,2,2,1,1,1,1 = 10
  const seven = computeEqualSplits(10, ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(seven.reduce((acc, s) => acc + s.shareMinor, 0), 10);
});

test('Late joiner and early leaver eligibility rules + Admin override', () => {
  const members = [
    { id: 'aman', name: 'Aman', joinedAt: '2026-12-01T07:00:00Z', leftAt: null },
    { id: 'riya', name: 'Riya', joinedAt: '2026-12-01T07:30:00Z', leftAt: '2026-12-03T18:00:00Z' },
    { id: 'neha', name: 'Neha', joinedAt: '2026-12-04T09:00:00Z', leftAt: null }
  ];

  // Day 2 expense: Aman & Riya eligible, Neha excluded
  assert.equal(isMemberEligibleForExpense(members[0], '2026-12-02'), true);
  assert.equal(isMemberEligibleForExpense(members[1], '2026-12-02'), true);
  assert.equal(isMemberEligibleForExpense(members[2], '2026-12-02'), false);

  // Day 5 expense: Aman & Neha eligible, Riya (left Day 3) excluded
  assert.equal(isMemberEligibleForExpense(members[1], '2026-12-05'), false);
  assert.equal(isMemberEligibleForExpense(members[2], '2026-12-05'), true);

  // Reject including Neha on Day 2 without adminOverride
  const blocked = resolveExpenseSplits({
    amountMinor: 30000,
    splitType: 'equal',
    expenseDate: '2026-12-02',
    adminOverride: false,
    callerIsAdmin: true,
    participantIds: ['aman', 'riya', 'neha'],
    exactSplits: [],
    members,
    baseCurrency: 'INR'
  });
  assert.match(blocked.error, /Neha/);

  // Non-admin cannot use adminOverride
  const nonAdminOverride = resolveExpenseSplits({
    amountMinor: 30000,
    splitType: 'equal',
    expenseDate: '2026-12-02',
    adminOverride: true,
    callerIsAdmin: false,
    participantIds: ['aman', 'riya', 'neha'],
    exactSplits: [],
    members,
    baseCurrency: 'INR'
  });
  assert.match(nonAdminOverride.error, /Trip Admin/);

  // Admin override succeeds and flags isOverride=1 on Neha's split
  const allowed = resolveExpenseSplits({
    amountMinor: 30000,
    splitType: 'equal',
    expenseDate: '2026-12-02',
    adminOverride: true,
    callerIsAdmin: true,
    participantIds: ['aman', 'riya', 'neha'],
    exactSplits: [],
    members,
    baseCurrency: 'INR'
  });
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
    {
      id: 'e1',
      amountMinor: 20000, // ₹200 paid by A, split between A and B only (C unaffected)
      category: 'food',
      expenseDate: '2026-12-01',
      paidBy: 'a',
      splits: [
        { memberId: 'a', shareMinor: 10000 },
        { memberId: 'b', shareMinor: 10000 }
      ]
    }
  ];

  const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, []);
  const byId = new Map(analytics.memberBalances.map((m) => [m.memberId, m]));
  assert.equal(byId.get('a').netMinor, 10000);
  assert.equal(byId.get('b').netMinor, -10000);
  assert.equal(byId.get('c').netMinor, 0);
  assert.deepEqual(analytics.transfers, [
    { fromMemberId: 'b', toMemberId: 'a', amountMinor: 10000 }
  ]);
});

test('Circular debt (A -> B -> C -> A) simplifies to zero transfers', () => {
  const members = [
    { id: 'a', name: 'A', role: 'admin', status: 'active', joinedAt: '2026-12-01' },
    { id: 'b', name: 'B', role: 'member', status: 'active', joinedAt: '2026-12-01' },
    { id: 'c', name: 'C', role: 'member', status: 'active', joinedAt: '2026-12-01' }
  ];
  // A pays ₹500 for B; B pays ₹500 for C; C pays ₹500 for A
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
  assert.equal(normalizeDateInput('2024-02-29'), '2024-02-29'); // leap year valid
  assert.equal(validateUpiId('bad-upi-without-at'), null);
  assert.equal(validateUpiId('aman@okaxis'), 'aman@okaxis');

  const badTitle = validateExpenseInput({
    title: '---',
    amount: 500,
    category: 'food',
    expenseDate: '2026-12-01',
    paidBy: 'a'
  }, 'INR');
  assert.ok(badTitle.error);

  const badTax = validateExpenseInput({
    title: 'Dinner',
    amount: 500,
    taxPercent: 150,
    category: 'food',
    expenseDate: '2026-12-01',
    paidBy: 'a'
  }, 'INR');
  assert.ok(badTax.error);
});

test('Restaurant tax/tip %, JPY-to-INR conversion, and weighted shares preserve exact minor units', () => {
  const exp = validateExpenseInput({
    title: 'Sushi Dinner',
    amount: '1000',
    originalCurrency: 'JPY',
    exchangeRate: 0.56,
    taxPercent: 5,
    tipPercent: 10,
    category: 'food',
    expenseDate: '2026-12-02',
    paidBy: 'a',
    splitType: 'shares'
  }, 'INR');
  assert.equal(exp.error, undefined);
  assert.equal(exp.value.originalAmountMinor, 1150); // 1000 JPY + 15%
  assert.equal(convertToBaseMinor(1150, 'JPY', 'INR', 0.56), 64400); // ₹644.00
  assert.equal(exp.value.amountMinor, 64400);

  const shares = computeWeightedSplits(10000, [
    { memberId: 'a', shares: 2 },
    { memberId: 'b', shares: 1 },
    { memberId: 'c', shares: 1 }
  ]);
  assert.deepEqual(shares.map((s) => s.shareMinor), [5000, 2500, 2500]);

  const oddShares = computeWeightedSplits(1000, [
    { memberId: 'a', shares: 2 },
    { memberId: 'b', shares: 1 }
  ]);
  assert.equal(oddShares.reduce((s, x) => s + x.shareMinor, 0), 1000);
});

test('Recorded settlement payments update net balances and remaining transfers without inflating trip spend', () => {
  const members = [
    { id: 'a', name: 'Aman', role: 'admin', status: 'active', joinedAt: '2026-12-01' },
    { id: 'b', name: 'Riya', role: 'member', status: 'active', joinedAt: '2026-12-01' }
  ];
  const expenses = [
    {
      id: 'e1',
      amountMinor: 10000,
      category: 'food',
      expenseDate: '2026-12-01',
      paidBy: 'a',
      splits: [
        { memberId: 'a', shareMinor: 5000 },
        { memberId: 'b', shareMinor: 5000 }
      ]
    }
  ];
  const payments = [
    { id: 'p1', fromMemberId: 'b', toMemberId: 'a', amountMinor: 5000, method: 'upi', paidAt: '2026-12-02T10:00:00Z' }
  ];

  const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, [], payments);
  assert.equal(analytics.totalMinor, 10000);
  assert.equal(analytics.totalSettledMinor, 5000);
  assert.equal(analytics.transfers.length, 0);
  assert.equal(analytics.memberBalances.find((m) => m.memberId === 'a').netMinor, 0);
  assert.equal(analytics.memberBalances.find((m) => m.memberId === 'b').netMinor, 0);

  const badPay = validateSettlementPaymentInput({ fromMemberId: 'a', toMemberId: 'a', amount: '100' }, 'INR');
  assert.ok(badPay.error);
  const badTripEdit = validateUpdateTrip({ name: 'Go', startDate: '2026-12-05', endDate: '2026-12-01', budget: '100' }, 'INR');
  assert.ok(badTripEdit.error);

  assert.equal(normalizeJoinCode('k9p4-m2x8'), 'K9P4M2X8');
  assert.equal(formatJoinCode('K9P4M2X8'), 'K9P4-M2X8');
  assert.ok(validateRegisterUser({ name: 'A', email: 'bad', password: '123' }).error);
  assert.equal(validateRegisterUser({ name: 'Aarav', email: 'Aarav@Example.COM', password: 'Password123' }).value.email, 'aarav@example.com');
});

test('Multi-section bill splitting combines Automatic and Manual sections with tax/tip and late-joiner rules', () => {
  const members = [
    { id: 'aman', name: 'Aman', joinedAt: '2026-12-01', leftAt: null },
    { id: 'riya', name: 'Riya', joinedAt: '2026-12-01', leftAt: null },
    { id: 'neha', name: 'Neha', joinedAt: '2026-12-04', leftAt: null }
  ];

  // Hotel bill ₹3,000 subtotal + 10% tax = ₹3,300 (330000 paise)
  // Section 1: Shared Room (₹2,000 Auto Equal among Aman & Riya -> 100000 each)
  // Section 2: Room Service (₹1,000 Manual Exact -> Aman 200, Riya 800)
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
    amountMinor: exp.value.amountMinor,
    splitType: exp.value.splitType,
    expenseDate: exp.value.expenseDate,
    adminOverride: false,
    callerIsAdmin: true,
    sections: exp.value.sections,
    members,
    baseCurrency: 'INR',
    originalCurrency: 'INR'
  });

  // Aman: (1000 + 200) * 1.1 = ₹1,320 (132000); Riya: (1000 + 800) * 1.1 = ₹1,980 (198000)
  assert.equal(resolved.splits.find((s) => s.memberId === 'aman').shareMinor, 132000);
  assert.equal(resolved.splits.find((s) => s.memberId === 'riya').shareMinor, 198000);

  // Including late joiner Neha in a Day 2 section is blocked without override
  const blocked = resolveExpenseSplits({
    amountMinor: 200000,
    splitType: 'sections',
    expenseDate: '2026-12-02',
    adminOverride: false,
    callerIsAdmin: true,
    sections: [{ label: 'Room', mode: 'auto_equal', amountMinor: 200000, participantIds: ['aman', 'neha'], exactSplits: [], shareSplits: [] }],
    members,
    baseCurrency: 'INR',
    originalCurrency: 'INR'
  });
  assert.match(blocked.error, /Neha/);

  // Duplicate member names render disambiguated labels (#1 / #2) in eligibility error messages
  const dupMembers = [
    { id: 'm1', name: 'Priya', joinedAt: '2026-12-01', leftAt: null },
    { id: 'm2', name: 'Priya', joinedAt: '2026-12-05', leftAt: null }
  ];
  const dupErr = resolveExpenseSplits({
    amountMinor: 10000,
    splitType: 'equal',
    expenseDate: '2026-12-02',
    adminOverride: false,
    callerIsAdmin: true,
    participantIds: ['m1', 'm2'],
    members: dupMembers,
    baseCurrency: 'INR'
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

  // Day 1: Rs 9,000 hotel paid by Aman; Neha excluded automatically
  const hotelRes = resolveExpenseSplits({
    amountMinor: 900000,
    splitType: 'equal',
    expenseDate: '2026-12-01',
    adminOverride: false,
    callerIsAdmin: true,
    participantIds: members.filter((m) => isMemberEligibleForExpense(m, '2026-12-01')).map((m) => m.id),
    members,
    baseCurrency: 'INR'
  });
  assert.equal(hotelRes.splits.length, 3);

  // Day 2: Rs 2,400 dinner paid by Riya; Neha excluded automatically
  const dinnerRes = resolveExpenseSplits({
    amountMinor: 240000,
    splitType: 'equal',
    expenseDate: '2026-12-02',
    adminOverride: false,
    callerIsAdmin: false,
    participantIds: members.filter((m) => isMemberEligibleForExpense(m, '2026-12-02')).map((m) => m.id),
    members,
    baseCurrency: 'INR'
  });
  assert.equal(dinnerRes.splits.length, 3);

  // Day 4: Rs 1,200 scooter paid by Karan; Neha joined Day 4 so all 4 included
  const scooterRes = resolveExpenseSplits({
    amountMinor: 120000,
    splitType: 'equal',
    expenseDate: '2026-12-04',
    adminOverride: false,
    callerIsAdmin: false,
    participantIds: members.filter((m) => isMemberEligibleForExpense(m, '2026-12-04')).map((m) => m.id),
    members,
    baseCurrency: 'INR'
  });
  assert.equal(scooterRes.splits.length, 4);

  const expenses = [
    { id: 'e1', amountMinor: 900000, category: 'stay', expenseDate: '2026-12-01', paidBy: 'aman', splits: hotelRes.splits },
    { id: 'e2', amountMinor: 240000, category: 'food', expenseDate: '2026-12-02', paidBy: 'riya', splits: dinnerRes.splits },
    { id: 'e3', amountMinor: 120000, category: 'transport', expenseDate: '2026-12-04', paidBy: 'karan', splits: scooterRes.splits }
  ];

  const analytics = computeTripAnalytics({ budgetMinor: 0 }, members, expenses, []);
  assert.equal(analytics.totalMinor, 1260000); // Rs 12,600

  const byId = new Map(analytics.memberBalances.map((m) => [m.memberId, m]));
  assert.equal(byId.get('aman').consumedMinor, 410000); // 3000 + 800 + 300
  assert.equal(byId.get('aman').netMinor, 490000);       // +4,900
  assert.equal(byId.get('riya').consumedMinor, 410000);
  assert.equal(byId.get('riya').netMinor, -170000);      // -1,700
  assert.equal(byId.get('karan').consumedMinor, 410000);
  assert.equal(byId.get('karan').netMinor, -290000);     // -2,900
  assert.equal(byId.get('neha').consumedMinor, 30000);
  assert.equal(byId.get('neha').netMinor, -30000);       // -300

  assert.deepEqual(analytics.transfers, [
    { fromMemberId: 'karan', toMemberId: 'aman', amountMinor: 290000 },
    { fromMemberId: 'riya', toMemberId: 'aman', amountMinor: 170000 },
    { fromMemberId: 'neha', toMemberId: 'aman', amountMinor: 30000 }
  ]);
});

test('Multi-payer fixed upfront cost allocates exact shares per payer and per participant without drift', () => {
  const exp = validateExpenseInput({
    title: 'Jaipur Heritage Hotel',
    category: 'stay',
    expenseDate: '2026-12-01',
    amount: '100.01', // 10001 paise (uneven!)
    isFixedCost: true,
    payers: [
      { memberId: 'aman', amount: '60.01' },
      { memberId: 'riya', amount: '40.00' }
    ],
    participantIds: ['aman', 'riya', 'karan']
  }, 'INR');
  assert.equal(exp.error, undefined);
  assert.equal(exp.value.payers.length, 2);

  const targetSplits = computeEqualSplits(exp.value.amountMinor, ['aman', 'riya', 'karan'])
    .map((s) => ({ ...s, isOverride: 0 }));
  const batches = allocateMultiPayerSplits(exp.value.payers, targetSplits);
  assert.equal(batches.length, 2);

  // Each payer row's splits must sum exactly to that payer's paid amount
  assert.equal(batches[0].splits.reduce((s, x) => s + x.shareMinor, 0), 6001);
  assert.equal(batches[1].splits.reduce((s, x) => s + x.shareMinor, 0), 4000);

  // Each participant's combined share across both rows must equal their exact target share
  const combined = new Map();
  for (const b of batches) {
    for (const sp of b.splits) {
      combined.set(sp.memberId, (combined.get(sp.memberId) || 0) + sp.shareMinor);
    }
  }
  for (const t of targetSplits) {
    assert.equal(combined.get(t.memberId), t.shareMinor);
  }
});
