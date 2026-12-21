'use strict';

// The fixture runs the real Store with a synthetic seed, in-memory commits and no network.
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const {boot, newSeed, bank, source} = require(path.join(root, '.k46-tests/store_fixture.cjs'));
const billing = 'SYN-K30-BILL-C', ar = billing + '-AR', date = '2026-10-20';
const account = seed => seed.receivables.find(row => row.id === ar);
const bill = seed => seed.billings.find(row => row.id === billing);
const snapshot = h => h.call('receivableChequeSnapshot', ar);
const claim = h => h.call('retentionClaimRows', ar, date)[0];
const transfer = (h, amount, idempotencyKey = 'SYN-TRANSFER') => ({
  date, receivableId:ar, amount, bankId:bank, paymentMethod:'銀行轉帳', fee:0, feePayer:'company',
  idempotencyKey, expectedSnapshot:snapshot(h)
});

function historical(seed, received, legacy) {
  if (legacy === undefined) delete account(seed).legacyRetentionReceived;
  else account(seed).legacyRetentionReceived = legacy;
  for (const row of [account(seed), bill(seed)]) {
    Object.assign(row, {retentionReceived:received, remainingRetention:2000-received});
  }
  return seed;
}

function verify(h, received, open, balance) {
  const row = claim(h);
  assert.equal(row.valid, true, row.issues.join(', '));
  assert.deepEqual([row.retentionReceived, row.outstanding], [received, open]);
  assert.equal(h.state().banks.find(item => item.id === bank).balance, balance);
  assert.deepEqual(h.prohibited, []);
}

async function rejected(h, action) {
  const before = h.state(), count = h.commits.length;
  await assert.rejects(async () => action(), /核對|保留款/);
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, count);
  assert.deepEqual(h.prohibited, []);
}

async function baseline() {
  const old = source;
  assert.equal(createHash('sha256').update(old).digest('hex'),
    '99f4972cad06723c0bb4ce8688a139ef53b86bfbdd4b0071c716950055968066', 'Expected K81.2C Store');
  const h = await boot(historical(newSeed(), 100), old);
  verify(h, 100, 1900, 20000);
  const row = await h.call('addRetentionReceipt', transfer(h, 300));
  verify(h, 300, 1700, 20300);
  await h.call('deleteRetentionReceipt', row.id);
  verify(h, 0, 2000, 20000);
  const other = await boot(historical(newSeed(), 100), old);
  await other.call('addRetentionReceipt', transfer(other, 2000));
  verify(other, 2000, 0, 22000);
  console.log('K81.2C reproduced: historical 100 lost after receipt/reversal, accepted 2000 against 1900 due');
}

async function unresolved() {
  const h = await boot(historical(newSeed(), 100));
  verify(h, 100, 1900, 20000);
  for (const amount of [300, 2000]) {
    await rejected(h, () => h.call('addRetentionReceipt', transfer(h, amount)));
  }
  const fresh = await boot(historical(newSeed(), 0));
  const row = await fresh.call('addRetentionReceipt', transfer(fresh, 300));
  verify(fresh, 300, 1700, 20300);
  // Preserve the exact Store-produced receipt and its bank transaction.
  for (const issue of ['missing split', 'inconsistent split', 'billing mismatch', 'remaining mismatch']) {
    const seed = historical(fresh.state(), 400, issue === 'missing split' ? undefined : 100);
    if (issue === 'inconsistent split') account(seed).legacyRetentionReceived = 0;
    if (issue === 'billing mismatch') Object.assign(bill(seed), {retentionReceived:300, remainingRetention:1700});
    if (issue === 'remaining mismatch') bill(seed).remainingRetention = 1700;
    const impaired = await boot(seed);
    if (issue === 'missing split') verify(impaired, 400, 1600, 20300);
    else assert.equal(claim(impaired).valid, false, issue);
    await rejected(impaired, () => impaired.call('addRetentionReceipt', transfer(impaired, 50, 'SYN-NEW')));
    await rejected(impaired, () => impaired.call('updateRetentionReceipt', row.id, transfer(impaired, 250)));
    await rejected(impaired, () => impaired.call('deleteRetentionReceipt', row.id));
  }
}

async function reconciled() {
  const h = await boot(historical(newSeed(), 100, 100));
  const env = {document:{addEventListener() {}}, addEventListener() {}, setInterval() {},
    KuSheERPStore:{retentionClaimRows:(...args) => h.call('retentionClaimRows', ...args)}};
  env.window = env;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'assets/js/retention-claims.js'), 'utf8'), env);
  await h.call('saveRetentionClaimPlan', ar, {claimDate:date, conditionNote:'SYN', conditionsConfirmed:true,
    idempotencyKey:'SYN-PLAN', expectedSnapshot:h.call('retentionClaimSnapshot', ar)});
  function check(received, open, pending, balance) {
    verify(h, received, open, balance);
    const row = claim(h), available = open - pending;
    assert.equal(row.reminderState, !open ? 'settled' : !available ? 'pending_cheque' : 'claimable');
    assert.equal(row.pendingRetentionReserved, pending);
    assert.equal(row.availableToClaim, available);
    assert.equal(h.call('receivableChequeCapacity', ar, 'retention').available, available);
    const reminders = env.KusheRetentionClaims.attentionItems(h.state(), date);
    assert.equal(reminders.find(item => item.retentionFilter === 'claimable')?.amount ?? 0, available);
    assert.equal(account(h.state()).legacyRetentionReceived, 100);
  }
  const posted = await h.call('addRetentionReceipt', transfer(h, 300));
  check(400, 1600, 0, 20300);
  await h.call('updateRetentionReceipt', posted.id, transfer(h, 250));
  check(350, 1650, 0, 20250);
  await h.call('deleteRetentionReceipt', posted.id);
  check(100, 1900, 0, 20000);
  const ticket = await h.call('saveReceivableCheque', ar, {purpose:'retention', number:'SYN-400', amount:400,
    receivedDate:date, dueDate:date, reminderDays:3, idempotencyKey:'SYN-TICKET', expectedSnapshot:snapshot(h)});
  const reductions = {untaxed:2000, tax:0, grossTotal:2000, retention:200, receivable:1800};
  const proposal = {scope:'billing', billingId:billing, date, reason:'SYN', reference:'SYN',
    approvedGrossReduction:2000, allocations:[{billingId:billing, reductions}], confirmed:true, idempotencyKey:'SYN-ALLOW'};
  const preview = h.call('billingAllowancePreview', proposal);
  assert.equal(preview.allowed, true, JSON.stringify(preview.blockers));
  const event = await h.call('postBillingAllowance', {...proposal, expectedSnapshot:preview.snapshot});
  check(100, 1700, 400, 20000);
  await rejected(h, () => h.call('addRetentionReceipt', transfer(h, 1301, 'SYN-OVER')));
  const receipt = await h.call('addRetentionReceipt', transfer(h, 1300, 'SYN-FIT'));
  check(1400, 400, 400, 21300);
  await rejected(h, () => h.call('updateRetentionReceipt', receipt.id, transfer(h, 1301, 'SYN-FIT')));
  await h.call('clearReceivableCheque', ar, ticket.id, {date, bankId:bank, fee:15, feePayer:'company',
    confirmed:true, idempotencyKey:'SYN-CLEAR', expectedSnapshot:snapshot(h)});
  check(1800, 0, 0, 21685);
  const reversal = {reverseOf:event.id, date, reason:'SYN', reference:'SYN', confirmed:true, idempotencyKey:'SYN-REV'};
  const reverse = h.call('billingAllowancePreview', reversal);
  assert.equal(reverse.allowed, true, JSON.stringify(reverse.blockers));
  await h.call('reverseBillingAllowance', event.id, {...reversal, expectedSnapshot:reverse.snapshot});
  check(1800, 200, 0, 21685);
  verify(await boot(h.commits.at(-1)), 1800, 200, 21685);
}

async function main() {
  if (process.argv.length === 3 && process.argv[2] === '--baseline') return baseline();
  assert.equal(process.argv.length, 2, 'Usage: node claims.cjs [--baseline]');
  await unresolved();
  await reconciled();
  console.log('PASS: historical retention write guards, reconciled receipts, allowances, pending cheques and claims');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
