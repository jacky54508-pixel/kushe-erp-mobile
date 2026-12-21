'use strict';

// Only synthetic data, in-memory storage and the public Store API.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const path = require('node:path');
const {boot, newSeed, bank} = require('../.k46-tests/store_fixture.cjs');

const base = 'c2a1d13f65f51531929ebd8fb8ced23a3924b284';
const billing = 'SYN-K30-BILL-C';
const ar = billing + '-AR';
const date = '2026-10-20';
const payment = (key, extra={}) => ({
  receivableId:ar, date, bankId:bank, paymentMethod:'銀行轉帳',
  amount:600, fee:0, feePayer:'company', idempotencyKey:key, ...extra
});
const add = (h, input) => h.call('addRetentionReceipt', input);
const reverse = (h, id) => h.call('deleteRetentionReceipt', id);

function check(h, collected, count, credited=collected) {
  const s = h.state();
  const a = s.receivables.find(row => row.id === ar);
  const b = s.billings.find(row => row.id === billing);
  for (const row of [a, b]) {
    assert.equal(row.retentionReceived, collected);
    assert.equal(row.remainingRetention, 2000-collected);
  }
  assert.equal(a.received, 0);
  const account = s.banks.find(row => row.id === bank);
  assert.equal(account.balance, 20000+credited);
  assert.equal(account.income, credited);
  const entries = s.bankTransactions.filter(row => row.bankId === bank);
  const receipts = s.retentionReceipts.filter(row => row.receivableId === ar);
  assert.equal(entries.length, count);
  assert.equal(receipts.length, count);
  assert.equal(new Set(receipts.map(row => row.id)).size, count);
  assert.equal(entries.reduce((sum, row) => sum + row.amount, 0), credited);
  for (const receipt of receipts) {
    const tx = entries.find(row => row.id === receipt.bankTransactionId);
    assert.equal(tx.sourceType, 'retention_receipt');
    assert.equal(tx.sourceId, receipt.id);
    assert.equal(tx.amount, receipt.netAmount);
  }
  assert.deepEqual(h.prohibited, []);
}

async function baseline(ref) {
  const source = execFileSync('git', ['show', ref + ':assets/js/erp-store.js'], {
    cwd:path.resolve(__dirname, '..'), encoding:'utf8', maxBuffer:8*1024*1024,
    env:{...process.env, GIT_NO_LAZY_FETCH:'1'}
  });
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'b94f7277049163d90e2760543c04d2b17df80276133b0e48550f9d2f5a996ec8', 'Expected K81.2B Store');
  const h = await boot(newSeed(), source);
  const input = payment('SYN-ORIGINAL');
  const paid = await add(h, input);
  check(h, 600, 1);
  await reverse(h, paid.id);
  check(h, 0, 0);
  const restored = await boot(h.commits.at(-1), source);
  const again = await add(restored, input);
  assert.notEqual(again.id, paid.id);
  check(restored, 600, 1);
  console.log('K81.2B reproduced: after reversal and reload, identical request credited 600 again. Bank 20000 -> 20600, retention outstanding 2000 -> 1400.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--baseline' && args.length <= 2) return baseline(args[1] || base);
  assert.equal(args.length, 0, 'Usage: node replay.cjs [--baseline [revision]]');
  await candidate();
}

const reversed = {code:'RETENTION_RECEIPT_REVERSED'};
const conflict = {code:'IDEMPOTENCY_CONFLICT'};
const snapshot = h => h.call('receivableChequeSnapshot', ar);

async function unchanged(h, work, error) {
  const before = h.state(), commits = h.commits.length;
  if (error) await assert.rejects(async () => work(), error);
  else await work();
  assert.equal(h.commits.length, commits);
  assert.deepEqual(h.state(), before);
  assert.deepEqual(h.prohibited, []);
}

async function installments() {
  const h = await boot(newSeed());
  const original = payment('SYN-ONE');
  const [one, duplicate] = await Promise.all([add(h, original), add(h, original)]);
  assert.equal(one.id, duplicate.id);
  assert.equal(one.bankTransactionId, duplicate.bankTransactionId);
  assert.equal(h.commits.length, 1);
  check(h, 600, 1);
  await unchanged(h, () => add(h, {...original, amount:601}), conflict);
  await unchanged(h, () => add(h, {...original, note:'changed'}), conflict);
  await unchanged(h, () => add(h, {...original, receivableId:'SYN-K30-BILL-A-AR'}), conflict);

  const two = await add(h, payment('SYN-TWO'));
  assert.notEqual(one.id, two.id);
  check(h, 1200, 2);
  const before = h.commits.length;
  await reverse(h, one.id);
  assert.equal(h.commits.length, before+1);
  check(h, 600, 1);
  assert.equal(h.state().retentionReceipts.find(row => row.receivableId === ar).id, two.id);
  await unchanged(h, () => add(h, original), reversed);
  await unchanged(h, () => add(h, payment('SYN-TWO')));

  const reloaded = await boot(h.commits.at(-1));
  check(reloaded, 600, 1);
  for (const change of [
    {}, {amount:601}, {date:'2026-10-21'}, {note:'different'}, {fee:15},
    {bankId:'SYN-K30-BANK'}, {receivableId:'SYN-K30-BILL-A-AR'}, {idempotencyKey:' SYN-ONE '}
  ]) await unchanged(reloaded, () => add(reloaded, {...original, ...change}), reversed);
  const three = await add(reloaded, payment('SYN-THREE'));
  assert.notEqual(three.id, one.id);
  assert.notEqual(three.bankTransactionId, one.bankTransactionId);
  check(reloaded, 1200, 2);
  await reverse(reloaded, two.id);
  await reverse(reloaded, three.id);
  const restored = await boot(reloaded.commits.at(-1));
  for (const key of ['SYN-ONE', 'SYN-TWO', 'SYN-THREE']) {
    await unchanged(restored, () => add(restored, payment(key)), reversed);
  }
  check(restored, 0, 0);
}

async function failedWrites() {
  const h = await boot(newSeed());
  const input = payment('SYN-RETRY', {fee:15, expectedSnapshot:snapshot(h)});
  h.fail(true);
  await unchanged(h, () => add(h, input), /Simulated storage failure/);
  h.fail(false);
  const paid = await add(h, input);
  check(h, 600, 1, 585);

  h.fail(true);
  await unchanged(h, () => reverse(h, paid.id), /Simulated storage failure/);
  h.fail(false);
  await unchanged(h, () => add(h, input));
  check(h, 600, 1, 585);
  const results = await Promise.allSettled([reverse(h, paid.id), reverse(h, paid.id)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(h.commits.length, 2);
  check(h, 0, 0);
  const restored = await boot(h.commits.at(-1));
  await unchanged(restored, () => add(restored, input), reversed);
  await unchanged(restored, () => add(restored, {...input, expectedSnapshot:snapshot(restored)}), reversed);
  await add(restored, payment('SYN-NEW', {fee:15, expectedSnapshot:snapshot(restored)}));
  check(restored, 600, 1, 585);
}

async function queuedReplay() {
  const h = await boot(newSeed()), request = payment('SYN-QUEUED');
  const paid = await add(h, request);
  const [reversal, resend] = await Promise.allSettled([reverse(h, paid.id), add(h, request)]);
  assert.equal(reversal.status, 'fulfilled');
  assert.equal(resend.status, 'rejected');
  assert.equal(resend.reason.code, reversed.code);
  assert.equal(h.commits.length, 2);
  check(h, 0, 0);
  // The retention rule must not consume identifiers from ordinary collections.
  const ordinary = await h.call('addReceipt', {...request, collectionType:'bank', cashAmount:600});
  const state = h.state();
  assert.equal(state.receivables.find(row => row.id === ar).received, 600);
  assert.equal(state.receivables.find(row => row.id === ar).remainingRetention, 2000);
  assert.equal(state.receipts.filter(row => row.id === ordinary.id).length, 1);
  await unchanged(h, () => add(h, request), reversed);
}

async function correctedBeforeReversal() {
  const h = await boot(newSeed());
  const original = payment('SYN-MODIFIED');
  const correction = {...original, amount:750, fee:25, note:'SYN-corrected'};
  const paid = await add(h, original);
  await h.call('updateRetentionReceipt', paid.id, correction);
  check(h, 750, 1, 725);
  await unchanged(h, () => add(h, original), conflict);
  await reverse(h, paid.id);
  const restored = await boot(h.commits.at(-1));
  for (const input of [original, correction]) await unchanged(restored, () => add(restored, input), reversed);
  check(restored, 0, 0);
}

async function history(keyed) {
  // The fixture has a prior receipt without requestFingerprint and a linked bank transaction.
  const seed = newSeed(), old = seed.retentionReceipts[0];
  if (keyed) old.idempotencyKey = 'SYN-LEGACY';
  const h = await boot(seed);
  const balance = x => x.state().banks.find(row => row.id === old.bankId).balance;
  const initial = balance(h);
  assert.deepEqual(h.state().retentionReceipts[0], old);
  if (keyed) await unchanged(h, () => add(h, old));
  await reverse(h, old.id);
  const restored = await boot(h.commits.at(-1));
  assert.equal(balance(restored), initial-old.netAmount);
  if (!keyed) assert.equal(restored.state().meta.retentionReceiptReversals, undefined);
  assert.ok(!restored.state().bankTransactions.some(row => row.id === old.bankTransactionId));
  if (keyed) await unchanged(restored, () => add(restored, old), reversed);
  const replacement = await add(restored, payment('SYN-NEW-LEGACY', {
    date:old.date, amount:old.amount, bankId:old.bankId, fee:old.fee, note:old.note,
    receivableId:old.receivableId
  }));
  assert.notEqual(replacement.id, old.id);
  assert.equal(balance(restored), initial);
  assert.deepEqual(restored.prohibited, []);
}

async function restoreGuards() {
  const h = await boot(newSeed());
  const options = {userId:'SYN-OWNER', syncVersion:10};
  const restore = data => h.call('loadEphemeralSnapshot', data, options);
  const invalid = {code:'RETENTION_REVERSAL_HISTORY'};
  const before = h.state(), other = 'SYN-K30-BILL-A-AR';
  const untouched = h.call('receivableChequeSnapshot', other);
  const paid = await add(h, payment('SYN-REVERSED', {note:'SYN-PRIVATE-NOTE'}));
  const active = h.state();
  assert.equal(active.meta.retentionReceiptReversals, undefined);
  await reverse(h, paid.id);
  const after = h.state();
  const [row] = after.meta.retentionReceiptReversals;
  assert.deepEqual(row, {receiptId:paid.id, receivableId:ar,
    idempotencyKey:'SYN-REVERSED', reversedAt:new Date(row.reversedAt).toISOString()});
  assert.equal(h.call('receivableChequeSnapshot', other), untouched);
  for (const stale of [before, active]) await unchanged(h, () => restore(stale), invalid);
  for (const corrupt of [
    r => {r.idempotencyKey = ' ';}, r => {r.reversedAt = 'yesterday';},
    r => {r.receiptId = '';}, r => {r.receivableId = 'SYN-OTHER';}, r => {r.note = 'SYN';}
  ]) {
    const bad = h.state();
    corrupt(bad.meta.retentionReceiptReversals[0]);
    await unchanged(h, () => restore(bad), invalid);
  }
  for (const identity of [{idempotencyKey:row.idempotencyKey}, {id:paid.id}, {retentionReceiptId:paid.id}]) {
    const bad = h.state();
    Object.assign(bad.retentionReceipts[0], identity);
    await assert.rejects(boot(bad), invalid);
    await unchanged(h, () => restore(bad), invalid);
  }
  await unchanged(h, () => restore(after));
  await unchanged(h, () => add(h, payment('SYN-REVERSED')), reversed);
}

async function generatedKey() {
  const h = await boot(newSeed());
  const input = payment(undefined);
  const paid = await add(h, input);
  assert.ok(typeof paid.idempotencyKey === 'string' && paid.idempotencyKey.trim());
  const replay = {...input, idempotencyKey:paid.idempotencyKey};
  await unchanged(h, () => add(h, replay));
  await reverse(h, paid.id);
  const restored = await boot(h.commits.at(-1));
  await unchanged(restored, () => add(restored, replay), reversed);
  check(restored, 0, 0);
}

async function bulk() {
  // Give the synthetic bill a resolvable work line, required by the full deletion preflight.
  const seed = newSeed(), bill = seed.billings.find(item => item.id === billing);
  const groupId = 'SYN-GROUP', workItemId = 'SYN-WORK', logId = 'SYN-ENTRY';
  const link = {project:bill.project, billingId:billing, billingNo:bill.number, billingStatus:'已請款'};
  bill.sourceType = 'daily-work';
  bill.sourceItemRefs = [{workItemId, sourceGroupKey:groupId, sourceItemIndex:0, dailyLogIds:[logId]}];
  seed.dailyLogs.push({...link, id:logId, groupId, customer:bill.customer, date:bill.date,
    items:[{...bill.lines[0], ...link, workItemId, billable:true}]});
  const h = await boot(seed);
  const keys = ['SYN-ACCOUNT-1', 'SYN-ACCOUNT-2'];
  for (const key of keys) await add(h, payment(key));
  check(h, 1200, 2);
  const before = h.commits.length;
  h.fail(true);
  await unchanged(h, () => h.call('deleteReceivableAccounting', ar), /Simulated storage failure/);
  h.fail(false);
  const summary = await h.call('deleteReceivableAccounting', ar);
  assert.equal(summary.retentionReceiptCount, 2);
  assert.equal(summary.bankTransactionCount, 2);
  assert.equal(h.commits.length, before+1);
  const restored = await boot(h.commits.at(-1)), s = restored.state();
  assert.ok(!s.receivables.some(row => row.id === ar));
  assert.ok(!s.retentionReceipts.some(row => row.receivableId === ar));
  assert.ok(!s.bankTransactions.some(row => row.bankId === bank));
  assert.equal(s.banks.find(row => row.id === bank).balance, 20000);
  for (const key of keys) {
    // Change the target to an existing AR, so an absent old bill cannot mask a lost key.
    await unchanged(restored, () => add(restored, payment(key, {receivableId:'SYN-K30-BILL-A-AR'})), reversed);
  }
}

async function chequeIsolation() {
  const h = await boot(newSeed());
  const old = payment('SYN-CHANGED-METHOD');
  await reverse(h, (await add(h, old)).id);
  const ticket = await h.call('saveReceivableCheque', ar, {
    purpose:'retention', number:'00079', amount:600, receivedDate:date, dueDate:date,
    reminderDays:1, expectedSnapshot:snapshot(h), idempotencyKey:'SYN-TICKET'
  });
  check(h, 0, 0);
  const clear = {date, bankId:bank, confirmed:true, fee:0, feePayer:'company',
    expectedSnapshot:snapshot(h), idempotencyKey:'SYN-CLEAR'};
  const cleared = await h.call('clearReceivableCheque', ar, ticket.id, clear);
  check(h, 600, 1);
  const restored = await boot(h.commits.at(-1));
  await unchanged(restored, () => reverse(restored, cleared.retentionReceiptId), /支票/);
  await unchanged(restored, () => restored.call('clearReceivableCheque', ar, ticket.id, clear));
  await unchanged(restored, () => add(restored, old), reversed);
  check(restored, 600, 1);
}

async function candidate() {
  await installments();
  await failedWrites();
  await queuedReplay();
  await correctedBeforeReversal();
  await history(true);
  await history(false);
  await generatedKey();
  await bulk();
  await restoreGuards();
  await chequeIsolation();
  console.log('K81.2C PASS: reversed keys, same-day installments, retry, double-submit, corrections, history, bulk deletion and cheque protection');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
