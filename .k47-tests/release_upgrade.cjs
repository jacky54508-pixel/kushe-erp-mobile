'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {boot, newSeed, vendor, bank} = require('../.k46-tests/store_fixture.cjs');

const release = '775d556deaa0dd9d07acc1aa1075b058a39dd444';
const originalStore = execFileSync('git', ['show', release + ':assets/js/erp-store.js'], {
  cwd: path.resolve(__dirname, '..'), encoding: 'utf8', maxBuffer: 4000000,
});

function purchase(date, key) {
  return {material: 'material-' + vendor, date, quantity: '2.01', unitPrice: '50',
    settlementMode: 'monthly-tax', idempotencyKey: key};
}

async function testReleaseUpgrade() {
  const released = await boot(newSeed(), originalStore);
  const october = await released.call('addInventoryReceipt', purchase('2026-10-01', 'SYN-PAID'));
  const novemberPurchase = purchase('2026-11-01', 'SYN-OPEN');
  const oldReceipt = await released.call('addInventoryReceipt', novemberPurchase);
  const octoberStatement = released.call('materialMonthlySettlementPreview', october.payableId);
  await released.call('closeMaterialMonthlySettlement', october.payableId, octoberStatement.snapshot);
  await released.call('saveInvoice', {sourceId: october.payableId, invoiceType: 'input',
    taxMode: '未稅', amount: 100, status: 'issued', invoiceDate: '2026-10-02', invoiceNumber: 'SYN-OCT'});
  await released.call('addPayablePayment', {payableId: october.payableId, bankId: bank,
    date: '2026-10-02', amount: 105, fee: 0, feePayer: 'company', idempotencyKey: 'SYN-PAID-OCT'});
  const original = released.state();
  const candidate = await boot(original);
  assert.deepEqual(candidate.state(), original);
  assert.equal(candidate.commits.length, 0);

  const replay = await candidate.call('addInventoryReceipt', novemberPurchase);
  assert.equal(replay.id, oldReceipt.id);
  assert.equal(replay.amount, 100);
  const newReceipt = await candidate.call('addInventoryReceipt', purchase('2026-11-03', 'SYN-NEW'));
  assert.equal(newReceipt.amount, 101);
  assert.equal(newReceipt.payableId, oldReceipt.payableId);
  const mixed = candidate.call('materialMonthlySettlementPreview', oldReceipt.payableId);
  assert.deepEqual([mixed.netAmount, mixed.taxAmount, mixed.grossAmount], [201, 10, 211]);
  await candidate.call('closeMaterialMonthlySettlement', oldReceipt.payableId, mixed.snapshot);

  const saved = candidate.state();
  for (const key of ['payments', 'banks', 'bankTransactions', 'invoices']) {
    assert.deepEqual(saved[key], original[key], key + ' changed after unrelated monthly close');
  }
  assert.deepEqual(saved.payables.find(row => row.id === october.payableId),
    original.payables.find(row => row.id === october.payableId));
  for (const row of original.inventoryReceipts) {
    assert.deepEqual(saved.inventoryReceipts.find(r => r.id === row.id), row);
  }
  const reopened = await boot(saved);
  assert.deepEqual(reopened.state(), saved);
  assert.equal(reopened.call('materialMonthlySettlementPreview', october.payableId).grossAmount, 105);
  assert.deepEqual([...released.prohibited, ...candidate.prohibited, ...reopened.prohibited], []);
  console.log('PASS: actual K46.1 snapshots, idempotent retry, mixed month, earlier paid invoice and bank records');
}
testReleaseUpgrade().catch(error => { console.error(error); process.exitCode = 1; });
