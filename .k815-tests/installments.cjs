'use strict';
// Use the unmodified public Store with a memory-only fake transport and synthetic records.
// Run from the checkout being tested, passing --baseline only for K81.4.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {boot, newSeed, vendor, record} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const add = 'addPayablePayment', edit = 'updatePayablePayment', remove = 'deletePayablePayment';
const bank = (s, id) => s.banks.find(b => b.id === id);
const balances = s => ['A', 'B'].map(id => bank(s, id).balance);
let checked = 0;

async function compare(seed, description, ...args) {
  const h = await boot(seed);
  const before = h.state();
  if (baseline) {
    await h.call(...args);
    assert.equal(h.commits.length, 1, description);
  } else {
    await assert.rejects(async () => h.call(...args), undefined, description);
    assert.equal(h.commits.length, 0, description);
    assert.deepEqual(h.state(), before, description);
  }
  assert.deepEqual(h.prohibited, []);
  checked++;
  return h.state();
}

async function main() {
  const seed = newSeed();
  for (const id of ['A', 'B']) seed.banks.push({id, openingBalance:10000, income:0, expense:0, balance:10000});
  const h = await boot(seed);
  const {payableId} = await h.call('addInventoryReceipt', {material:'material-' + vendor,
    date:'2026-11-01', quantity:10, unitPrice:100, idempotencyKey:'stock', settlementMode:'monthly-tax'});
  const preview = h.call('materialMonthlySettlementPreview', payableId);
  assert.equal(preview.grossAmount, 1050);
  await h.call('closeMaterialMonthlySettlement', payableId, preview.snapshot);
  const invoice = s => s.payables.find(p => p.id === payableId);
  const pay = {payableId, date:'2026-11-30', bankId:'A', amount:400, fee:15,
    feePayer:'company', idempotencyKey:'first'};
  const first = await h.call(add, pay);
  const next = {...pay, date:'2026-12-02', bankId:'B', amount:650, idempotencyKey:'next'};
  const source = s => s.payments.find(p => p.id === first.id);
  const entry = s => s.bankTransactions.find(t => t.id === first.bankTransactionId);
  const alone = h.state();
  assert.deepEqual(balances(alone), [9585, 10000]);

  // If both the first payment and its paid summary were lost, the 415 debit still exists.
  const orphan = record(alone);
  orphan.payments = orphan.payments.filter(p => p.id !== first.id);
  invoice(orphan).paid = 0;
  const result = await compare(orphan, 'orphan debit followed by full payment', add, {...next, amount:1050});
  assert.deepEqual(balances(result), baseline ? [9585, 8935] : [9585, 10000]);
  const totalDebited = result.bankTransactions.filter(t => t.payableId === payableId).reduce((n,t) => n+t.amount, 0);
  assert.equal(totalDebited, baseline ? 1480 : 415);

  const second = await h.call(add, {...next, amount:250});
  const both = h.state();
  assert.deepEqual(balances(both), [9585, 9735]);
  const third = {...next, amount:100, idempotencyKey:'third'};
  const cases = {
    missing(s) {
      s.bankTransactions = s.bankTransactions.filter(t => t.id !== first.bankTransactionId);
      Object.assign(bank(s, 'A'), {expense:0, balance:10000});
    },
    orphan(s) {
      s.payments = s.payments.filter(p => p.id !== first.id);
      invoice(s).paid = 250;
    },
    duplicate(s) {
      s.payments.push({...source(s), amount:100, idempotencyKey:'copied'});
      invoice(s).paid += 100;
    },
    source(s) { entry(s).sourceId = 'wrong-payment'; },
    target(s) { entry(s).payableId = 'wrong-payable'; },
    date(s) { entry(s).date = '2026-12-04'; },
    fee(s) { entry(s).fee = 30; },
    payer(s) { entry(s).feePayer = 'recipient'; },
    bank(s) { source(s).bankId = 'B'; },
    debit(s) { source(s).actualDebit = 400; }
  };
  for (const [label, corrupt] of Object.entries(cases)) {
    const damaged = record(both);
    corrupt(damaged);
    await compare(damaged, label + ' add', add, third);
    await compare(damaged, label + ' edit', edit, second.id, {amount:200, bankId:'B'});
    await compare(damaged, label + ' reverse', remove, second.id);
  }

  // Ordinary editing, reversal, re-opening and final payment must still work.
  await h.call(edit, second.id, {amount:300, bankId:'B', feePayer:'recipient'});
  assert.deepEqual(balances(h.state()), [9585, 9700]);
  await h.call(remove, second.id);
  assert.deepEqual(balances(h.state()), [9585, 10000]);
  const restored = await boot(h.state());
  await restored.call(add, {...next, idempotencyKey:'final'});
  assert.deepEqual(balances(restored.state()), [9585, 9335]);
  assert.equal(invoice(restored.state()).paid, 1050);
  assert.equal(invoice(restored.state()).status, '已付清');

  // A different invoice's bad linkage must not freeze this one.
  const separate = record(alone);
  entry(separate).sourceId = 'damaged-link';
  const other = await boot(separate);
  const unrelated = await other.call('savePayable', {vendorId:vendor, amount:650, date:'2026-12-01'});
  await other.call(add, {...next, payableId:unrelated.id});
  assert.deepEqual(balances(other.state()), [9585, 9335]);
  assert.deepEqual(entry(other.state()), entry(separate));

  // A known legacy summary has a historical bank entry tied directly to the payable.
  const old = record(alone);
  Object.assign(source(old), {legacy:true, id:'legacy-'+payableId, idempotencyKey:'legacy-'+payableId});
  Object.assign(entry(old), {sourceType:'payable', sourceId:payableId});
  const history = await boot(old);
  await history.call(add, next);
  assert.deepEqual(balances(history.state()), [9585, 9335]);
  assert.deepEqual(entry(history.state()), entry(old));
  for (const fixture of [h, restored, other, history]) assert.deepEqual(fixture.prohibited, []);
  console.log('PASS installments:', checked, baseline ? 'unsafe operations reproduced' : 'unsafe operations blocked');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
