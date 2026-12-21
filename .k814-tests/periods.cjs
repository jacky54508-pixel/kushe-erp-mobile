'use strict';
// Read-only synthetic fixtures. Run from the repository root with Node.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('assets/js/dashboard.js', 'utf8');
const month = '2026-12';
const ar = (id, date, amount, received = 0) => ({ id, date, amount, received });
const receipt = (id, receivableId, amount, date = '2026-12-15') => ({ id, receivableId, amount, date });

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function snapshot(rows, selected = month) {
  const state = freeze({
    banks: [], receivables: [], payables: [], billings: [], receipts: [], retentionReceipts: [],
    bankTransactions: [], projects: [], customers: [], vendors: [], employees: [], payroll: [],
    dailyLogs: [], salaryPayments: [], materials: [], commissions: [], ...rows
  });
  const before = JSON.stringify(state);
  const window = { KuSheERPStore: { getState: () => state }, KusheKpi: { register() {} } };
  vm.runInNewContext(source, { window }, { timeout: 2000 });
  const result = window.KusheDashboard.readSnapshot(selected);
  assert.equal(JSON.stringify(state), before);
  assert.equal(result.month, selected);
  return result;
}

function check(v, current, prior, retention, review) {
  assert.equal(v.collected, current + prior + retention + review);
  assert.deepEqual({ ...v.principalSources }, { current, prior, retention, review });
  for (const key of ['ar', 'ap']) assert.doesNotMatch(v.deltas[key].text, /%|↑|↓/);
}

// No December movements. All-period balances cannot be compared with November-only invoices.
const unchanged = {
  receivables: [ar('oct', '2026-10-01', 500), ar('nov', '2026-11-15', 100)],
  payables: [{ date: '2026-10-01', amount: 350, paid: 50 }, { date: '2026-11-15', amount: 100 }]
};
for (const selected of ['2026-11', month, '2027-01']) {
  const v = snapshot(unchanged, selected);
  assert.deepEqual([v.outstandingAR, v.outstandingAP], [600, 400]);
  check(v, 0, 0, 0, 0);
}

// A previous invoice is settled in December while this month's own invoice remains fully open.
const carry = snapshot({
  receivables: [ar('past', '2026-10-01', 500, 250), ar('new', '2026-12-01', 50)],
  receipts: [receipt('r', 'past', 250)]
});
assert.deepEqual([carry.structurePaid, carry.structureOpen, carry.outstandingAR], [0, 50, 300]);
check(carry, 0, 250, 0, 0);

// A customer deduction of 20 settles debt but is not principal. The bank deducts a fee of 15.
const mixed = {
  receivables: [ar('old', '2026-11-20', 400, 300), ar('new', '2026-12-01', 900, 520)],
  receipts: [
    { ...receipt('a', 'old', 300, '2026-11-30'), bankTransactionId: 'tx1' },
    { ...receipt('b', 'new', 500), bankTransactionId: 'tx2', deductionAmount: 20, fee: 15 },
    { ...receipt('copy', 'new', 500), bankTransactionId: 'tx2' }
  ],
  retentionReceipts: [receipt('ret', 'old', 60)],
  bankTransactions: [
    { id: 'tx1', date: '2026-12-01', amount: 300, direction: 'in' },
    { id: 'tx2', date: '2026-12-15', amount: 485, direction: 'in' },
    { id: 'tx3', date: '2026-12-15', amount: 60, direction: 'in', retentionReceiptId: 'ret' }
  ]
};
const v = snapshot(mixed);
assert.deepEqual([v.structureTotal, v.structurePaid, v.structureOpen, v.cash], [900, 520, 380, 845]);
check(v, 500, 300, 60, 0);
check(snapshot(mixed, '2026-11'), 0, 0, 0, 0);

const rollover = {
  receivables: [ar('dec', '2026-12-25', 80, 80)],
  receipts: [receipt('year', 'dec', 80, '2027-01-02')]
};
assert.equal(snapshot(rollover).structurePaid, 80);
check(snapshot(rollover), 0, 0, 0, 0);
check(snapshot(rollover, '2027-01'), 0, 80, 0, 0);

// Unknown, ambiguous, conflicting or impossible dates remain counted without guessing a period.
check(snapshot({
  receivables: [
    ar('duplicate', '2026-12-01', 10), ar('duplicate', '2026-11-01', 10),
    ar('future', '2027-01-03', 10), ar('bad-date', '2026-02-30', 10),
    { ...ar('conflict', '2026-11-01', 10), billingId: 'one' }
  ],
  receipts: [
    receipt('r1', 'unknown', 1), receipt('r2', 'duplicate', 2), receipt('r3', 'future', 3),
    receipt('r4', 'bad-date', 4), { ...receipt('r5', 'conflict', 5), billingId: 'two' }
  ]
}), 0, 0, 0, 15);

// Only a unique legacy receipt linked to an actual bank entry contributes to principal.
const legacy = {
  receivables: [{ ...ar('legacy', '2026-09-30', 100, 100), legacyReceived: 100 }],
  bankTransactions: [{
    id: 'l1', date: '2026-12-02', direction: 'in', sourceType: 'receivable',
    sourceId: 'legacy', amount: 85, fee: 15, feePayer: 'company'
  }]
};
check(snapshot(legacy), 0, 100, 0, 0);
check(snapshot({ ...legacy, bankTransactions: [] }), 0, 0, 0, 0);
const tx = legacy.bankTransactions[0];
check(snapshot({ ...legacy, bankTransactions: [tx, { ...tx, id: 'l2' }] }), 0, 0, 0, 0);
// A linked invoice can identify the AR row. A missing or non-unique link cannot.
const billed = { ...ar('billed', '2026-11-07', 100, 80), billingId: 'invoice' };
const byBill = { ...receipt('single', '', 80), billingId: 'invoice' };
check(snapshot({receivables: [billed], receipts: [byBill]}), 0, 80, 0, 0);
check(snapshot({receivables: [billed, {...billed, id:'also'}], receipts: [byBill]}), 0, 0, 0, 80);
const bill = { id:'x', date:'2026-12-31', invoiceStatus:'no_invoice' };
for (const [values, basis] of [[{amount:500},'未稅'], [{untaxedAmount:500},'未稅'], [{total:500},'稅額待核對']]) {
  const result = snapshot({billings: [{...bill, ...values}]});
  assert.equal(result.revenue, 500);
  assert.equal(result.revenueBasis, basis);
}
console.log('PASS dashboard balance scope, settlement dates, principal sources and unchanged records');
