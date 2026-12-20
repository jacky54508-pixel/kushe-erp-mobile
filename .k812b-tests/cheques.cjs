'use strict';

// Synthetic records only. The Store fixture intercepts all storage and network calls.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {boot, newSeed, bank, record} = require('../.k46-tests/store_fixture.cjs');

const billing = 'SYN-K30-BILL-C';
const ar = billing + '-AR';
const date = '2026-10-20';
const due = '2026-10-23';
const direct = {date, receivableId:ar, amount:400, paymentMethod:'支票', bankId:bank,
  fee:0, feePayer:'company', idempotencyKey:'SYN-BOOKED'};

function evidence(h) {
  const s = h.state();
  const account = s.banks.find(item => item.id === bank);
  const a = s.receivables.find(item => item.id === ar);
  const b = s.billings.find(item => item.id === billing);
  assert.equal(a.remainingRetention, b.remainingRetention);
  assert.equal(a.retentionReceived, b.retentionReceived);
  assert.equal(a.remainingRetention + a.retentionReceived, 2000);
  assert.deepEqual(h.prohibited, []);
  return {bank:account.balance, remaining:a.remainingRetention,
    received:a.received, entries:s.bankTransactions.filter(item => item.bankId === bank).length,
    retained:s.retentionReceipts.filter(item => item.receivableId === ar).length,
    pending:h.call('receivableChequeRows', ar).filter(item => item.status === 'pending').length};
}

async function baseline(ref) {
  const content = execFileSync('git', ['show', ref + ':assets/js/erp-store.js'], {
    cwd:path.join(__dirname, '..'), encoding:'utf8', maxBuffer:8*1024*1024,
    env:{...process.env, GIT_NO_LAZY_FETCH:'1'}
  });
  assert.equal(createHash('sha256').update(content).digest('hex'),
    '13f1f0093e211c23b58ca7b0a3497b90d7c401487cc6c89c71d9582793355e80', 'Expected K81.2A Store');
  const h = await boot(newSeed(), content);
  assert.deepEqual(evidence(h), {bank:20000, remaining:2000, received:0, entries:0, retained:0, pending:0});
  await h.call('addRetentionReceipt', direct);
  assert.deepEqual(evidence(h), {bank:20400, remaining:1600, received:0, entries:1, retained:1, pending:0});
  console.log('K81.2A reproduced: cheque 400, bank 20000 -> 20400, retention due 2000 -> 1600, no pending ticket');
  return h.state();
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--baseline' && args.length <= 2) {
    return baseline(args[1] || '22ca3b4f496116fe0043bc68b0281890d724bf79');
  }
  assert.equal(args.length, 0, 'Usage: node cheques.cjs [--baseline [revision]]');
  await candidate();
}

const snapshot = h => h.call('receivableChequeSnapshot', ar);
const ticket = (h, number, amount, extra={}) => ({
  purpose:'retention', number, amount, receivedDate:date, dueDate:due, reminderDays:3,
  idempotencyKey:'save-' + number, expectedSnapshot:snapshot(h), ...extra
});
const clear = (h, id, extra={}) => ({
  date:due, bankId:bank, fee:15, feePayer:'company', confirmed:true,
  idempotencyKey:'confirm-' + id, expectedSnapshot:snapshot(h), ...extra
});
const transfer = (amount, idempotencyKey) => ({...direct, paymentMethod:'銀行轉帳', amount, idempotencyKey});
const register = (h, data, id='') => h.call('saveReceivableCheque', ar, data, id);
const confirm = (h, id, data) => h.call('clearReceivableCheque', ar, id, data);
const cancel = (h, id) => h.call('cancelReceivableCheque', ar, id, {
  expectedSnapshot:snapshot(h), reason:'SYN-returned'
});
const ledger = h => {
  const {banks,bankTransactions,receipts,retentionReceipts,commissions,salaryPayments} = h.state();
  return {banks,bankTransactions,receipts,retentionReceipts,commissions,salaryPayments};
};

function limits(h, retained, retainedReserved, ordinary=18000, ordinaryReserved=0) {
  const shape = (outstanding, reserved) => ({
    outstanding, reserved, available:outstanding-reserved, inconsistent:false
  });
  assert.deepEqual(record(h.call('receivableChequeCapacity', ar, 'retention')), {purpose:'retention', ...shape(retained, retainedReserved)});
  assert.deepEqual(record(h.call('receivableChequeCapacity', ar)), shape(ordinary, ordinaryReserved));
  const financial = h.call('billingFinancialState', billing);
  assert.equal(financial.valid, true, financial.issues?.join(', '));
  assert.equal(financial.settlement.retentionOutstanding, retained);
  assert.equal(financial.settlement.pendingRetentionReserved, retainedReserved);
  const settlement = h.call('receivableFinancialState', ar).settlement;
  assert.equal(settlement.pendingRetentionReserved, retainedReserved);
  assert.equal(settlement.available, ordinary-ordinaryReserved);
  assert.equal(financial.settlement.available, ordinary-ordinaryReserved);
  assert.equal(financial.settlement.pendingChequeReserved, ordinaryReserved);
  const [claim] = h.call('retentionClaimRows', ar, due);
  assert.equal(claim.valid, true, claim.issues?.join(', '));
  assert.equal(claim.outstanding, retained);
  assert.equal(claim.pendingRetentionReserved, retainedReserved);
  assert.equal(claim.availableToClaim, retained-retainedReserved);
  assert.equal(claim.reminderState, !retained ? 'settled' :
    retained === retainedReserved ? 'pending_cheque' : 'unplanned');
  assert.deepEqual(h.prohibited, []);
}

// Rejections and harmless replays must leave both the draft and committed snapshots intact.
async function unchanged(h, work, error) {
  const before = h.state(), count = h.commits.length;
  if (error) await assert.rejects(async () => work(), error);
  else await work();
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, count);
  assert.deepEqual(h.prohibited, []);
}

async function lifecycle() {
  let h = await boot(newSeed());
  const initial = ledger(h);
  const request = ticket(h, '00012', 400);
  const prior = h.call('billingDocumentState', billing).snapshot;
  await unchanged(h, () => h.call('addRetentionReceipt', direct), /支票/);
  const pending = await register(h, request);
  const id = pending.id;
  assert.equal(pending.purpose, 'retention');
  assert.equal(pending.schema, 'kushe-retention-cheque-v1');
  assert.equal(pending.status, 'pending');
  assert.equal(h.commits.length, 1);
  assert.deepEqual(ledger(h), initial);
  assert.equal(h.call('receivableChequeRows', ar, due)[0].reminderState, 'today');
  assert.equal(h.call('receivableChequeRows', ar, '2026-10-24')[0].reminderState, 'overdue');
  assert.equal(h.call('billingDocumentState', billing).protected, true);
  await unchanged(h, () => h.call('updateBillingInvoice', billing, {
    expectedSnapshot:prior, invoiceChoice:'no_invoice', invoiceDate:date
  }), /變更|更新/);
  await unchanged(h, () => h.call('updateBillingInvoice', billing, {
    expectedSnapshot:h.call('billingDocumentState', billing).snapshot,
    invoiceChoice:'invoice_required', invoiceDate:date
  }), /鎖定|切換/);
  await unchanged(h, () => h.call('deleteReceivableAccounting', ar), /支票/);
  h = await boot(h.commits.at(-1));
  assert.deepEqual(ledger(h), initial);
  limits(h, 2000, 400);
  await unchanged(h, () => register(h, request));
  await unchanged(h, () => register(h, {...request, amount:399}), /內容|識別/);
  await unchanged(h, () => register(h, {...request, purpose:undefined}), /內容|識別|用途/);
  await unchanged(h, () => register(h, ticket(h, '00 012', 400, {purpose:undefined})), /票號/);
  await unchanged(h, () => register(h, ticket(h, '00013', 1601)), /保留款|餘額/);
  await unchanged(h, () => h.call('addRetentionReceipt', transfer(1601, 'X')), /保留款|餘額/);
  await unchanged(h, () => register(h, ticket(h, '00014', 100, {
    deductions:[{category:'清潔費',amount:10}]
  })), /扣款/);
  await unchanged(h, () => register(h, ticket(h, '00012', 400, {purpose:'current'}), id), /用途/);
  const payment = clear(h, id);
  const wrongBalance = h.state();
  wrongBalance.banks.find(item => item.id === bank).balance += 1;
  const inconsistent = await boot(wrongBalance);
  await unchanged(inconsistent, () => confirm(inconsistent, id, payment), /銀行|餘額/);
  for (const [patch, error] of [
    [{confirmed:false}, /確認/], [{date}, /日期/], [{date:'2999-01-01'}, /今天/],
    [{fee:401}, /手續費/], [{bankId:'SYN-MISSING'}, /銀行|帳戶/],
    [{expectedSnapshot:request.expectedSnapshot}, /變動|核對/]
  ]) await unchanged(h, () => confirm(h, id, {...payment,...patch}), error);
  h.fail(true);
  await unchanged(h, () => confirm(h, id, payment), /Simulated storage failure/);
  h.fail(false);
  const [cleared, replay] = await Promise.all([confirm(h, id, payment), confirm(h, id, payment)]);
  assert.equal(cleared.status, 'cleared');
  assert.equal(cleared.receiptId, replay.receiptId);
  assert.equal(cleared.bankTransactionId, replay.bankTransactionId);
  assert.equal(h.commits.length, 1);
  h = await boot(h.commits.at(-1));
  limits(h, 1600, 0);
  assert.deepEqual(evidence(h), {bank:20385, remaining:1600, received:0, entries:1, retained:1, pending:0});
  const {retentionReceipts,bankTransactions,receipts} = ledger(h);
  assert.deepEqual(receipts, initial.receipts);
  const [r] = retentionReceipts.filter(row => row.chequeId === id);
  const [tx] = bankTransactions.filter(row => row.chequeId === id);
  assert.equal(r.id, cleared.receiptId);
  assert.equal(r.id, cleared.retentionReceiptId);
  assert.equal(r.paymentMethod, '支票');
  assert.equal(r.amount, 400);
  assert.equal(r.netAmount, 385);
  assert.equal(r.date, due);
  assert.equal(tx.sourceId, r.id);
  assert.equal(tx.sourceType, 'retention_receipt');
  assert.equal(tx.id, r.bankTransactionId);
  assert.equal(tx.id, cleared.bankTransactionId);
  assert.equal(tx.amount, 385);
  await unchanged(h, () => confirm(h, id, payment));
  await unchanged(h, () => confirm(h, id, {...payment, fee:0}), /重複|兌現/);
  await unchanged(h, () => confirm(h, id, clear(h, id, {idempotencyKey:'other'})), /重複|兌現/);
  await unchanged(h, () => cancel(h, id), /兌現/);
  await unchanged(h, () => h.call('updateRetentionReceipt', r.id, transfer(401, 'X')), /支票|票據/);
  await unchanged(h, () => h.call('deleteRetentionReceipt', r.id), /支票|票據/);
  const damaged = h.state();
  damaged.bankTransactions.find(item => item.id === tx.id).amount -= 1;
  const broken = await boot(damaged);
  await unchanged(broken, () => confirm(broken, id, payment), /核對|不一致|流水|關聯/);
}

async function installments() {
  const h = await boot(newSeed());
  const part = await h.call('addRetentionReceipt', transfer(400, 'cash-1'));
  const one = await register(h, ticket(h, 'SYN-A', 400));
  const two = await register(h, ticket(h, 'SYN-B', 800));
  await unchanged(h, () => register(h, ticket(h, 'SYN-A', 801), one.id), /餘額|保留款/);
  await unchanged(h, () => h.call('updateRetentionReceipt', part.id, transfer(801, 'cash-1')), /餘額|保留款/);
  await unchanged(h, () => h.call('updateRetentionReceipt', part.id, direct), /支票/);
  const revised = await register(h, ticket(h, 'SYN-A', 800), one.id);
  assert.equal(revised.purpose, 'retention');
  limits(h, 1600, 1600);
  const before = ledger(h);
  await cancel(h, two.id);
  assert.deepEqual(ledger(h), before);
  await unchanged(h, () => confirm(h, two.id, clear(h, two.id)), /取消/);
  limits(h, 1600, 800);
  const general = await register(h, ticket(h, 'SYN-G', 17000, {
    purpose:undefined, deductions:[{category:'清潔費', amount:1000}]
  }));
  limits(h, 1600, 800, 18000, 18000);
  await confirm(h, general.id, clear(h, general.id, {fee:0}));
  limits(h, 1600, 800, 0);
  await h.call('addRetentionReceipt', transfer(800, 'cash-2'));
  limits(h, 800, 800, 0);
  await confirm(h, one.id, clear(h, one.id, {feePayer:'counterparty'}));
  limits(h, 0, 0, 0);
  assert.deepEqual(evidence(h), {bank:39000, remaining:0, received:18000, entries:4, retained:3, pending:0});
  assert.equal(ledger(h).receipts.filter(row => row.chequeId === general.id).length, 1);
}

async function allowances() {
  const h = await boot(newSeed());
  const reductions = {untaxed:2000, tax:0, grossTotal:2000, retention:200, receivable:1800};
  const proposal = {scope:'billing', date, reason:'SYN', reference:'SYN', approvedGrossReduction:2000,
    allocations:[{billingId:billing, reductions}], billingId:billing, confirmed:true, idempotencyKey:'SYN-ALLOWANCE'};
  const row = await register(h, ticket(h, 'SYN-BIG', 1900));
  const blocked = h.call('billingAllowancePreview', proposal);
  assert.equal(blocked.allowed, false);
  assert.match(blocked.blockers[0].message, /保留款/);
  await cancel(h, row.id);
  const preview = h.call('billingAllowancePreview', proposal);
  assert.equal(preview.allowed, true, JSON.stringify(preview.blockers));
  await h.call('postBillingAllowance', {...proposal,expectedSnapshot:preview.snapshot});
  await unchanged(h, () => register(h, ticket(h, 'SYN-OVER', 1801)), /餘額|保留款/);
  const fit = await register(h, ticket(h, 'SYN-FIT', 1800));
  limits(h, 1800, 1800, 16200);
  await confirm(h, fit.id, clear(h, fit.id, {fee:0}));
  limits(h, 0, 0, 16200);
}

async function invoiceMetadata() {
  const h = await boot(newSeed()), id = 'SYN-K30-BILL-A', receivable = id + '-AR';
  const before = ledger(h);
  const cheque = await h.call('saveReceivableCheque', receivable, ticket(h, 'SYN-INVOICE', 5000, {
    expectedSnapshot:h.call('receivableChequeSnapshot', receivable)
  }));
  await h.call('updateBillingInvoice', id, {invoiceChoice:'invoice_required', invoiceDate:date,
    invoiceNo:'ZZ81200022', expectedSnapshot:h.call('billingDocumentState', id).snapshot});
  const a = h.state().receivables.find(row => row.id === receivable);
  assert.equal(a.invoiceNo, 'ZZ81200022');
  assert.equal(a.received, 40000);
  assert.equal(a.remainingRetention, 5000);
  assert.deepEqual(a.receivableCheques, [record(cheque)]);
  assert.deepEqual(ledger(h), before);
  assert.deepEqual(h.prohibited, []);
}

async function historical() {
  const seed = newSeed(), old = seed.retentionReceipts[0];
  old.paymentMethod = '支票';
  const h = await boot(seed);
  const before = ledger(h);
  assert.deepEqual(before.retentionReceipts[0], old);
  assert.equal(h.call('receivableChequeRows', old.receivableId).length, 0);
  assert.equal(h.call('receivableChequeCapacity', old.receivableId, 'retention').available, 3000);
  await register(h, ticket(h, 'SYN-OTHER', 400));
  assert.deepEqual(ledger(await boot(h.commits.at(-1))), before);

  // Some old snapshots store an already-paid summary without the source split.
  // A new clearance must never erase that prior payment.
  const historical = newSeed(), a = historical.receivables.find(row => row.id === ar);
  delete a.legacyRetentionReceived;
  for (const row of [a, historical.billings.find(row => row.id === billing)]) {
    row.retentionReceived = 100;
    row.remainingRetention = 1900;
  }
  const unresolved = await boot(historical);
  await unchanged(unresolved, () => register(unresolved, ticket(unresolved, 'SYN-HISTORY', 400)), /保留款|核對/);
}

async function candidate() {
  await lifecycle();
  await installments();
  await allowances();
  await invoiceMetadata();
  await historical();
  console.log('K81.2B PASS: pending/clear, independent reservations, rollback, replay, bank integrity, installments, deductions, allowance, history');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
