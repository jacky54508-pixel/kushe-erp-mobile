'use strict';
// Run the identical synthetic scenarios from either repository root. No history or remote data.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const path = require('node:path');
const {boot, newSeed, record, vendor, otherVendor, bank} =
  require(path.join(process.cwd(), '.k46-tests/store_fixture.cjs'));
const baseline = process.argv.includes('--baseline');
const purchase = {material: 'material-' + vendor, date: '2026-11-01', quantity: 1, unitPrice: 10};
const balance = c => c.state().banks.find(row => row.id === bank).balance;

async function audit(c) {
  const before = c.state(), writes = c.commits.length;
  const a = record(await c.call('financialIntegrityAudit'));
  assert.deepEqual(c.state(), before, 'audit must never repair a record');
  assert.equal(c.commits.length, writes);
  assert.deepEqual(c.prohibited, []);
  return a;
}

async function rejected(c, method, args, label) {
  const before = c.state(), writes = c.commits.length;
  await assert.rejects(async () => c.call(method, ...args), label);
  assert.deepEqual(c.state(), before, label + ' must preserve the entire Store');
  assert.equal(c.commits.length, writes, label + ' must not commit');
  assert.deepEqual(c.prohibited, []);
}

async function monthly() {
  const c = await boot(newSeed());
  const request = {...purchase, settlementMode: 'monthly-tax', idempotencyKey: 'first'};
  const first = await c.call('addInventoryReceipt', request);
  const second = await c.call('addInventoryReceipt', {...request, date: '2026-11-15', idempotencyKey: 'second'});
  const id = first.payableId;
  assert.equal(second.payableId, id);
  async function checkPhase(phase) {
    const a = await audit(c), ap = a.payables.find(row => row.id === id);
    assert.equal(ap.materialLinkMismatch, false, phase + ' payable source is valid');
    assert.equal(ap.inventoryReceiptCount, 2);
    const issues = a.issues.filter(i => [first.id, second.id].includes(i.id));
    assert.deepEqual(issues.map(i => i.code), baseline ? Array(2).fill('INVENTORY_RECEIPT_PAYABLE_MISSING') : [],
      phase + ' reverse inventory links');
  }
  await checkPhase('open');
  const view = c.call('materialMonthlySettlementPreview', id);
  assert.deepEqual([view.netAmount, view.taxAmount, view.grossAmount], [20, 1, 21], 'round 5% once per month');
  await c.call('closeMaterialMonthlySettlement', id, view.snapshot);
  await checkPhase('closed');
  const closed = c.state();
  assert.equal(balance(c), 20000, 'closing a statement does not pay it');
  const payment = {payableId: id, bankId: bank, date: '2026-12-05', amount: 21,
    fee: 0, feePayer: 'company', idempotencyKey: 'monthly-payment'};
  await c.call('addPayablePayment', payment);
  assert.equal(balance(c), 19979);
  await checkPhase('paid');

  // Each broken link starts from an independent, otherwise valid closed statement.
  const damage = {
    sourceId: a => { a.sourceId = 'unrelated'; },
    month: a => { a.date = '2026-09-01'; },
    singleAndMonthly: (a, r, s) => s.payables.unshift({...a, id: 'other-ap',
      sourceType: 'inventory-receipt', sourceId: r.id, amount: r.amount}),
    materialAliases: (a, r) => { r.materialId = 'unknown'; },
    materialMissing: (a, r, s) => { s.materials = s.materials.filter(m => m.id !== r.material); },
    vendorMissing: (a, r, s) => { s.vendors = s.vendors.filter(v => v.id !== r.vendor); },
    duplicateKey: (a, r) => { r.idempotencyKey = second.idempotencyKey; },
    missingMode: (a, r) => { delete r.accountingMode; },
    duplicateId: (a, r, s) => s.inventoryReceipts.unshift({...r, payableId: 'other-ap', vendor: otherVendor,
      idempotencyKey: 'other-key'}),
    missingType: a => { delete a.sourceType; }
  };
  for (const [label, mutate] of Object.entries(damage)) {
    const s = record(closed);
    mutate(s.payables.find(a => a.id === id), s.inventoryReceipts.find(r => r.id === first.id), s);
    const h = await boot(s);
    if (baseline) {
      await h.call('addPayablePayment', payment);
      assert.equal(balance(h), 19979, label + ' previously permitted a debit');
      assert.deepEqual(h.prohibited, []);
    } else {
      const a = await audit(h);
      assert(a.issues.some(i => i.severity === 'BLOCKING' && [id, first.id, second.id].includes(i.id)),
        label + ' must remain visible to the audit');
      await rejected(h, 'addPayablePayment', [payment], label);
    }
  }
  console.log('Monthly statements: 3 audit phases,', Object.keys(damage).length, 'corruptions, baseline =', baseline);
}

async function single() {
  const seed = newSeed();
  seed.settings.defaultTax = 5;
  const c = await boot(seed);
  const r = await c.call('addInventoryReceipt', {...purchase, unitPrice: 1050, idempotencyKey: 'single'});
  const id = r.payableId;
  const issued = await c.call('saveInvoice', {invoiceType: 'input', sourceId: id, amount: 1050,
    taxMode: '含稅', invoiceDate: purchase.date, status: 'issued', invoiceNumber: 'ZZ00000815'});
  assert.deepEqual([issued.netAmount, issued.taxAmount, issued.grossAmount], [1000, 50, 1050]);
  const mismatch = async store => (await audit(store)).issues.some(i =>
    i.id === id && i.code === 'PAYABLE_INVOICE_MISMATCH' && i.severity === 'BLOCKING');
  assert.equal(await mismatch(c), baseline, 'explicit gross match');
  const invalid = c.state();
  const inv = invalid.invoices.find(i => i.id === issued.id);
  Object.assign(inv, {grossAmount: 1049, total: 1049, taxAmount: 49, tax: 49});
  assert.equal(await mismatch(await boot(invalid)), true, 'incorrect gross must remain flagged');

  if (!baseline) {
    const pay = {payableId:id, bankId:bank, amount:500, date:'2026-11-15', idempotencyKey:'single-pay'};
    const valid = await boot(c.state());
    await valid.call('addPayablePayment', pay);
    assert.equal(balance(valid), 19500);
    const broken = c.state();
    broken.inventoryReceipts.find(row=>row.id===r.id).amount=1000;
    await rejected(await boot(broken),'addPayablePayment',[pay],'single receipt amount mismatch');
  }
  const impossible = {...purchase, date: '2026-02-30', idempotencyKey: 'invalid-date'};
  if (baseline) {
    const accepted = await c.call('addInventoryReceipt', impossible);
    assert.equal(accepted.date, impossible.date);
  } else {
    await rejected(c, 'addInventoryReceipt', [impossible], 'nonexistent calendar date');
  }
  assert.deepEqual(c.prohibited, []);
  console.log('Individual purchase: gross, mismatch and date checks, baseline =', baseline);
}

(async () => {
  await monthly();
  await single();
})().catch(error => {console.error(error); process.exitCode = 1;});
