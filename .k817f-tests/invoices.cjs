'use strict';
// Run against the unmodified Store in the checkout at cwd. Only synthetic, in-memory snapshots.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {newSeed, boot, bank, vendor, otherVendor, source} =
  require(process.cwd() + '/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const seed = newSeed(), date = '2026-11-30', next = '2026-12-03', number = 'ZZ00000201';
for (const [key, value] of Object.entries(seed))
  if (Array.isArray(value) && !['banks','vendors','projects','materials'].includes(key)) seed[key] = [];
seed.banks = seed.banks.filter(b => b.id === bank);
seed.meta = {};
seed.settings.defaultTax = 5;

const save = 'saveInvoice', add = 'addPayablePayment', edit = 'updatePayablePayment';
const manual = (h, vendorId = vendor, amount = 1050) => h.call('savePayable', {date, vendorId, amount,
  category:'材料採購', item:'合成材料', projectId:seed.projects[0].id});
const issue = (sourceId, extra = {}) => ({sourceId, invoiceType:'input', invoiceNumber:number,
  invoiceDate:date, taxMode:'含稅', amount:1050, status:'issued', ...extra});
const pay = (payableId, amount = 1050, when = date, fee = 0) => ({payableId, bankId:bank, amount,
  date:when, fee, feePayer:'company', paymentMethod:'銀行轉帳', idempotencyKey:'SYN-' + payableId + when});
const handles = [];
async function open(s = seed) {
  const h = await boot(s);
  handles.push(h);
  return h;
}
let refused = 0;
function unchanged(h, before, commits, label) {
  assert.deepEqual(h.state(), before, label);
  assert.equal(h.commits.length, commits, label);
  assert.deepEqual(h.prohibited, [], label);
}
async function block(h, label, ...args) {
  const before = h.state(), commits = h.commits.length;
  await assert.rejects(async () => h.call(...args), error =>
    error.name === 'Error' && /發票|核對|金額|應付|進項/.test(error.message), label);
  unchanged(h, before, commits, label);
  refused++;
}
function review(h, request, blocked, label) {
  const before = h.state(), commits = h.commits.length;
  for (const args of [[request], [request, before]]) {
    const result = h.call('inputInvoiceReview', ...args);
    assert.equal(result.blocked, blocked, label);
    if (blocked) assert.ok(result.message, label);
  }
  unchanged(h, before, commits, label);
}
function ledger(h, records, debit) {
  const s = h.state();
  assert.deepEqual([s.payments.length, s.bankTransactions.length, s.banks[0].expense,
    s.banks[0].balance], [records, records, debit, 20000 - debit]);
}

async function numbersAndTypes() {
  const start = await open(), a = await manual(start), b = await manual(start);
  const other = await manual(start, otherVendor);
  assert.equal(a.vendorName, other.vendorName);
  const pending = start.state();
  await start.call(save, issue(a.id));
  const signed = start.state();
  // First test typed values against a clean ledger, then reverse the order for old imports.
  for (const ch of ['\u200c','\u200d','\u2060','\u00ad','\u200e','\u2015']) {
    const label = 'separator U+' + ch.codePointAt(0).toString(16);
    const fields = issue(b.id, {invoiceNumber:'ZZ' + ch + '00000201'});
    const h = await open(signed);
    review(h, {kind:'invoice', ...fields}, !baseline, label);
    if (baseline) {
      await h.call(save, fields);
      await h.call(add, pay(a.id));
      await h.call(add, pay(b.id));
      assert.equal(h.state().invoices.reduce((n, i) => n + i.taxAmount, 0), 100);
      ledger(h, 2, 2100);
    } else {
      await block(h, label, save, fields);
      const history = structuredClone(signed);
      history.invoices[0].invoiceNumber = history.invoices[0].number = fields.invoiceNumber;
      await block(await open(history), 'stored ' + label, save, issue(b.id));
    }
  }
  for (const fields of [issue(a.id, {invoiceNumber:'\u200d'}), issue(a.id, {amount:'0'})]) {
    const h = await open(pending);
    review(h, {kind:'invoice', ...fields}, !baseline, 'empty number or zero amount');
    if (baseline) await h.call(save, fields);
    else await block(h, 'empty number or zero amount', save, fields);
  }
  for (const [invoiceType, type] of [['input','銷項'], ['output','進項']]) {
    const mixed = structuredClone(signed);
    Object.assign(mixed.invoices[0], {invoiceType, type});
    const h = await open(mixed);
    review(h, {kind:'invoice', ...issue(b.id)}, !baseline, 'mixed ' + invoiceType);
    if (baseline) {
      await h.call(save, issue(b.id));
      await h.call(add, pay(a.id));
      await h.call(add, pay(b.id));
      ledger(h, 2, 2100);
    } else {
      await block(h, 'mixed direction cannot release number', save, issue(b.id));
      await block(h, 'mixed direction cannot pay original AP', add, pay(a.id));
      await block(h, 'mixed direction cannot be rewritten', save, issue(a.id), mixed.invoices[0].id);
    }
  }
  // A matching vendor label is not a shared ID. A partial invoice is not a malformed sum.
  const healthy = await open(signed);
  await healthy.call(save, issue(other.id));
  const part = issue(b.id, {invoiceNumber:'ZZ00000202', taxMode:'未稅', amount:500});
  const i = await healthy.call(save, part);
  assert.deepEqual([i.netAmount, i.taxAmount, i.grossAmount], [500, 25, 525]);
  await healthy.call(save, {...part, note:'部分開票'}, i.id);
  for (const ap of [a, b, other]) await healthy.call(add, pay(ap.id));
  ledger(healthy, 3, 3150);
}

async function originalLinks() {
  for (const kind of ['old-source','old-vendor','paired-vendor','paired-source','old-ok','paired-ok']) {
    const t = await open(), a = await manual(t), b = await manual(t, kind === 'old-source' ? vendor : otherVendor);
    const s = t.state();
    const row = kind.startsWith('paired') ?
      structuredClone(await t.call(save, issue(b.id, {taxMode:'未稅'}))) :
      {id:'OLD', type:'進項', party:b.vendorName, sourceNo:b.payableNo, amount:1050,
        tax:53, total:1103, status:'已開票', date, number};
    if (kind === 'old-source') row.sourceId = a.id;
    if (kind === 'old-ok') row.vendorId = b.vendor;
    if (kind === 'old-vendor' || kind === 'paired-vendor') row.vendorId = a.vendor;
    if (kind === 'paired-source') row.sourceNo = a.payableNo;
    s.invoices = [row];
    const h = await open(s), conflict = !kind.endsWith('-ok');
    review(h, {kind:'payment', payableId:b.id}, conflict, kind);
    // These are exactly the old editor's defaults. No request to change ownership.
    const fields = issue(b.id, {taxMode:'未稅', note:'只改備註'});
    const offersB = h.call('inputInvoiceSourceIds', row.id).includes(b.id);
    if (offersB) review(h, {kind:'invoice', editId:row.id, ...fields}, conflict && !baseline, kind);
    if (conflict && !baseline) {
      await block(h, kind, save, fields, row.id);
      await block(h, kind + ' remains on hold', add, pay(b.id));
      if (kind === 'old-source') await block(h, 'original ID remains on hold', add, pay(a.id));
      ledger(h, 0, 0);
    } else {
      assert.ok(offersB, kind);
      await h.call(save, fields, row.id);
      const stored = h.state().invoices[0];
      assert.deepEqual([stored.vendorId, stored.sourceNo, stored.sourceId, stored.note],
        [b.vendor, b.payableNo, b.id, fields.note]);
      ledger(h, 0, 0);
      await h.call(add, pay(b.id));
      await h.call(add, pay(a.id));
      ledger(h, 2, 2100);
    }
  }
}

async function auditAmount(h, ap, expected, label) {
  const before = h.state(), writes = h.commits.length;
  const audit = await h.call('financialIntegrityAudit');
  const mismatch = audit.issues.some(i => i.id === ap && i.code === 'PAYABLE_INVOICE_MISMATCH'
    && i.severity === 'BLOCKING');
  assert.equal(mismatch, expected, label);
  unchanged(h, before, writes, label);
}

async function amounts(kind, net = false) {
  const h = await open();
  const amount = net ? 1000 : 1050;
  let ap;
  if (kind === 'manual') ap = (await manual(h, vendor, amount)).id;
  else {
    const monthly = kind === 'monthly';
    ap = (await h.call('addInventoryReceipt', {date, material:'material-' + vendor, quantity:1,
      unitPrice:monthly ? 1000 : amount, idempotencyKey:'SYN-IN',
      ...(monthly ? {settlementMode:'monthly-tax'} : {})})).payableId;
    if (monthly) await h.call('closeMaterialMonthlySettlement', ap,
      h.call('materialMonthlySettlementPreview', ap).snapshot);
  }
  const inv = await h.call(save, issue(ap, {taxMode:net ? '未稅' : '含稅', amount}));
  assert.deepEqual([inv.netAmount, inv.taxAmount, inv.grossAmount], [1000, 50, 1050]);
  await auditAmount(h, ap, baseline && !net && kind === 'manual', kind + ' valid ' + amount);
  const first = await h.call(add, pay(ap, 400, date, 15)), snapshot = h.state();
  await h.call(add, pay(ap, amount - 400, next));
  ledger(h, 2, amount + 15);
  for (const fault of [{taxAmount:51, tax:51}, {tax:51}, {amount:999}, {total:1049}]) {
    const damaged = structuredClone(snapshot), label = kind + ' ' + amount + ' ' + JSON.stringify(fault);
    Object.assign(damaged.invoices[0], fault);
    const x = await open(damaged);
    // Equality to AP net alone must not override contradictory figures on the invoice itself.
    await auditAmount(x, ap, !baseline || !net, label);
    const changes = [edit, first.id, {bankId:bank, date, amount:500, fee:10}];
    if (baseline && kind !== 'monthly') {
      await x.call(...changes);
      await x.call(add, pay(ap, amount - 500, next));
      ledger(x, 2, amount + 10);
    } else {
      await block(x, label, add, pay(ap, amount - 400, next));
      await block(x, label, ...changes);
      ledger(x, 1, 415);
    }
  }
}

async function resolveDuplicate() {
  const h = await open(), a = await manual(h), b = await manual(h);
  const i = await h.call(save, issue(a.id));
  const j = await h.call(save, issue(b.id, {invoiceNumber:'ZZ00000202'}));
  const p = await h.call(add, pay(a.id, 400, date, 15));
  const s = h.state(), row = s.invoices.find(r => r.id === j.id);
  row.invoiceNumber = row.number = i.invoiceNumber;
  const x = await open(s);
  await block(x, 'old duplicate', add, pay(a.id, 650, next));
  await x.call('deletePayablePayment', p.id);
  ledger(x, 0, 0);
  assert.deepEqual(x.state().invoices, s.invoices);
  const y = await open(s);
  await y.call(save, issue(b.id, {status:'void'}), j.id);
  await y.call(add, pay(a.id, 650, next));
  ledger(y, 2, 1065);
}

(async () => {
  if (baseline) assert.equal(createHash('sha256').update(source).digest('hex'),
    'da3727e6f2ebaa0a42e00ef7347cf171a9314fda8e9a8e5032c0ec15a3b4bdee');
  await numbersAndTypes();
  await originalLinks();
  for (const kind of ['manual','single','monthly']) await amounts(kind);
  for (const kind of ['manual','single']) await amounts(kind, true);
  await resolveDuplicate();
  for (const h of handles) assert.deepEqual(h.prohibited, []);
  console.log(baseline ? 'Reproduced K81.7D input invoice risks' : 'PASS input invoice ownership, numbers, direction, tax, installments and reversals',
    {immutableRefusals:refused, syntheticLedgers:handles.length});
})().catch(error => {console.error(error); process.exitCode = 1;});
