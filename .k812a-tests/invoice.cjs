'use strict';

// K81.2A. Run the real Store with synthetic records and in-memory commits only.
// --baseline reproduces K81.1. With no flags the same scenarios test the candidate.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {boot, newSeed, bank, source} = require('../.k46-tests/store_fixture.cjs');

const version = 'a578a28b98685fbdb3aba3a37b8052233db532cc';
const digest = 'b443a1526a6bd0c3ad5aefb79906978930b0748e67f87b3e9f9d5928f93d5c39';
function readStore(args) {
  if (!args.length) return source;
  let old;
  if (args.length === 1 && args[0] === '--baseline') {
    old = execFileSync('git', ['show', version + ':assets/js/erp-store.js'], {
      cwd:path.resolve(__dirname, '..'), encoding:'utf8', maxBuffer:8 * 1024 * 1024,
      env:{...process.env, GIT_NO_LAZY_FETCH:'1'}
    });
  } else if (args.length === 2 && args[0] === '--baseline-file') {
    old = fs.readFileSync(args[1], 'utf8');
  } else throw Error('Usage: node invoice.cjs [--baseline | --baseline-file PATH]');
  assert.equal(createHash('sha256').update(old).digest('hex'), digest, 'Expected K81.1 Store');
  return old;
}

const args = process.argv.slice(2);
const baseline = args.length > 0;
const tested = readStore(args);
const date = '2026-02-02';
const next = '2026-02-03';
const yes = 'invoice_required';
const no = 'no_invoice';
const number = 'AB81200001';

// Start at the quotation and the strict daily-work form, not hand-built billing rows.
async function work(price, mixed) {
  const seed = newSeed();
  seed.settings.defaultTax = 5;
  const {id:project, customer} = seed.projects[0];
  const h = await boot(seed, tested);
  const lines = [{item:'SYN-ACTUAL', unit:'式', qty:1, price, pricingType:'actual'}];
  if (mixed) lines.push({item:'SYN-PROGRESS', unit:'式', qty:'', price:0,
    pricingType:'lump_sum', lumpSumAmount:100000});
  const {quotation} = await h.call('saveQuotationBundle', {
    project, customer, date:'2026-01-30', status:'已確認', taxMode:'未稅',
    pricingMode:mixed ? 'mixed' : 'actual', lines
  }, '', {projectPrices:[], priceSourcePrefix:'quotation'});
  const choices = h.call('confirmedQuotationItems', project, customer)
    .filter(q => q.quotationId === quotation.id);
  assert.equal(choices.length, lines.length);
  const draft = {
    date:'2026-02-01', employeeIds:[seed.employees[0].id], commissionEnabled:false,
    workMode:'none', workQty:0, workOnly:false, workRates:{}, note:'SYN',
    lines:choices.map(q => {
      const progress = q.pricingType === 'lump_sum';
      const inputPrice = progress ? q.lumpSumAmount : q.price;
      return {project, house:'SYN-H', item:q.item, itemName:q.item, unit:q.unit,
        qty:'1', inputPrice, unitPrice:inputPrice, taxMode:q.taxMode, billable:!progress,
        sourceType:'quotation', pricingType:q.pricingType, quotationId:q.quotationId,
        quotationLineId:q.quotationLineId, quotationNo:q.quotationNo, quoteId:q.quotationId,
        quoteLineId:q.quotationLineId, lumpSumAmount:q.lumpSumAmount, workItemId:''};
    })
  };
  await h.call('saveDailyBatch', draft, '', {
    strictRows:true, draftRowKeys:draft.lines.map((_, i) => 'SYN-' + i),
    expectedDailyDraftSnapshot:h.call('dailyDraftSnapshot', draft, '', h.state()),
    expectedDraftPrincipal:'SYN-OWNER'
  });
  assert.deepEqual(h.prohibited, []);
  return {h, project, customer};
}

async function create({kind='actual', taxMode='未稅', choice=yes, mode='custom',
  rate=0, fixed=1000, base='taxIncluded'} = {}) {
  const price = taxMode === '含稅' ? 10500 : 10000;
  const {h, project, customer} = await work(price, kind !== 'actual');
  const [group] = h.call('unbilledWork', {project});
  const [d] = group.details;
  const sourceItemRefs = [], sourceContractRefs = [], lines = [];
  if (kind !== 'actual') {
    const [c] = group.contractDetails;
    sourceContractRefs.push({contractKey:c.contractKey, quotationId:c.quotationId,
      quotationLineId:c.quotationLineId, quotationNo:c.quotationNo, item:c.item,
      contractAmount:c.contractAmount, priorBilled:c.billedAmount, billingAmount:20000,
      pricingType:'lump_sum'});
    lines.push({date, house:'', item:c.item, unit:'式', price:20000, qty:1,
      note:'總價／進度請款', pricingType:'lump_sum', taxMode, sourceRefs:[], sourceContractRefs});
  }
  if (kind !== 'contract') {
    sourceItemRefs.push({workItemId:d.workItemId, sourceGroupKey:d.sourceGroupKey,
      sourceItemIndex:d.sourceItemIndex, dailyLogIds:d.dailyLogIds, date:d.date,
      pricingType:d.pricingType, taxMode:d.taxMode, quotationId:d.quotationId,
      quotationLineId:d.quotationLineId});
    lines.push({date:d.date, house:d.house, item:d.item, unit:d.unit, price:d.price,
      qty:d.qty, note:d.note, pricingType:d.pricingType, taxMode:d.taxMode, sourceRefs:sourceItemRefs});
  }
  const {id, receivableId, sourceType} = await h.call('createBilling', {
    project, customer, projectName:group.projectName, customerName:group.customerName,
    date, lines, sourceItemRefs, sourceContractRefs, taxMode, retentionBase:base,
    retentionMode:mode, retentionRate:rate, retentionCustom:fixed,
    invoiceStatus:choice === yes ? 'invoice_pending' : no, invoiceDate:choice === yes ? date : ''
  });
  assert.equal(sourceType, {actual:'daily-work', mixed:'mixed-pricing', contract:'quotation-progress'}[kind]);
  return {h, id, receivableId, project};
}

function entries({h, id, receivableId}) {
  const s = h.state();
  const b = s.billings.find(x => x.id === id);
  const a = s.receivables.find(x => x.id === receivableId);
  assert.equal(a.billingId, id);
  assert.equal(b.receivableId, a.id);
  return {s, b, a};
}

function check(f, retention, receivable, gross = 10500, tax = 500, retained = 0) {
  const {a, b} = entries(f);
  assert.equal(retention + receivable, gross);
  for (const row of [b, a]) {
    assert.equal(row.grossTotal, gross);
    assert.equal(row.taxIncludedAmount, gross);
    assert.equal(row.tax, tax);
    assert.equal(row.taxAmount, tax);
    assert.equal(row.preTaxAmount, gross - tax);
    assert.equal(row.retention, retention);
    assert.equal(row.retentionAmount, retention);
    assert.equal(row.retentionReceived, retained);
    assert.equal(row.remainingRetention, retention - retained);
  }
  assert.equal(b.amount, gross - tax);
  assert.equal(a.untaxedAmount, gross - tax);
  assert.equal(b.total, receivable);
  assert.equal(a.amount, receivable);
  const doc = f.h.call('billingDocumentState', f.id);
  // Switching a pending invoice to exempt may retain a void invoice as history.
  const issues = doc.issues.filter(note => !(b.invoiceStatus === no && note === '來源發票已作廢，請先核對帳務'));
  assert.equal(issues.length, 0, issues.join(', '));
  const financial = f.h.call('billingFinancialState', f.id);
  assert.equal(financial.valid, true, financial.issues?.join(', '));
  assert.equal(financial.effective.retention, retention);
  assert.equal(financial.effective.receivable, receivable);
  assert.equal(doc.amounts.retention, retention);
  assert.equal(doc.amounts.receivable, receivable);
  assert.deepEqual(f.h.prohibited, []);
}

function money(h) {
  const {banks, bankTransactions, receipts, retentionReceipts} = h.state();
  return {banks, bankTransactions, receipts, retentionReceipts};
}

function preview({h, id}, choice, retention, receivable) {
  if (baseline) return;
  const before = h.state(), n = h.commits.length;
  const p = h.call('billingInvoicePreview', id, choice);
  assert.equal(p.retention, retention);
  assert.equal(p.receivable, receivable);
  assert.equal(h.commits.length, n);
  assert.deepEqual(h.state(), before);
}

function update({h, id}, choice, invoiceNo = '', invoiceDate = date,
  expectedSnapshot = h.call('billingDocumentState', id).snapshot) {
  return h.call('updateBillingInvoice', id, {invoiceChoice:choice, invoiceNo, invoiceDate, expectedSnapshot});
}

async function reload(f) {
  const restored = await boot(f.h.commits.at(-1), tested);
  assert.deepEqual(money(restored), money(f.h));
  assert.deepEqual(f.h.prohibited, []);
  return {...f, h:restored};
}

async function unchanged(f, fn, reason) {
  const {h} = f, before = h.state(), n = h.commits.length;
  await assert.rejects(fn(), reason);
  assert.equal(h.commits.length, n);
  assert.deepEqual(h.state(), before);
  assert.deepEqual(h.prohibited, []);
}

async function metadata({kind = 'actual', taxMode, choice = yes, rate = 0,
  invoiceNo = number, invoiceDate = date, base} = {}) {
  const f = await create({kind, taxMode, choice, rate, base});
  const gross = choice === no ? 10000 : {actual:10500, contract:21000, mixed:31500}[kind];
  const tax = choice === no ? 0 : gross / 21;
  check(f, 1000, gross - 1000, gross, tax);
  const before = money(f.h);
  assert.equal(f.h.call('billingDocumentState', f.id).protected, false);
  if (!baseline) assert.equal(entries(f).b.retentionCustom, 1000);
  preview(f, choice, 1000, gross - 1000);
  await update(f, choice, invoiceNo, invoiceDate);
  // In K81.1 a recorded retentionBase causes the fixed amount to be dropped.
  const expected = baseline ? Math.round(gross * rate / 100) : 1000;
  for (const current of [f, await reload(f)]) {
    check(current, expected, gross - expected, gross, tax);
    const {s, b, a} = entries(current);
    if (!baseline) assert.equal(b.retentionCustom, 1000);
    assert.equal(a.invoiceNo, invoiceNo);
    assert.equal(b.invoiceNo, invoiceNo);
    assert.equal(b.invoiceStatus, choice === no ? no : invoiceNo ? 'invoiced' : 'invoice_pending');
    assert.deepEqual(money(current.h), before);
    const invoices = s.invoices.filter(i => i.billingId === f.id);
    assert.equal(invoices.length, choice === yes ? 1 : 0);
    if (choice === yes) {
      assert.equal(invoices[0].invoiceNumber, invoiceNo);
      assert.equal(invoices[0].invoiceDate, invoiceDate);
      assert.equal(b.invoiceDate, invoiceDate);
    }
    if (kind !== 'actual') {
      const [group] = current.h.call('unbilledWork', {project:f.project});
      assert.equal(group.contractAmount, 80000);
    }
  }
}

async function taxChange({mode='custom', rate=0, fixed=0, base='taxIncluded'}, withTax, withoutTax) {
  const f = await create({mode, rate, fixed, base});
  const before = money(f.h);
  check(f, withTax, 10500 - withTax);
  if (mode === 'custom') assert.equal(entries(f).b.retentionCustom, fixed);
  await update(f, yes, '', next);
  assert.equal(entries(f).a.invoiceDate, next);
  preview(f, no, withoutTax, 10000 - withoutTax);
  await update(f, no);
  check(f, withoutTax, 10000 - withoutTax, 10000, 0);
  assert.equal(entries(f).b.invoiceStatus, no);
  assert.equal(entries(f).a.invoiceDate, '');
  const g = await reload(f);
  check(g, withoutTax, 10000 - withoutTax, 10000, 0);
  if (mode === 'custom') assert.equal(entries(g).b.retentionCustom, fixed);
  preview(g, yes, withTax, 10500 - withTax);
  await update(g, yes);
  check(g, withTax, 10500 - withTax);
  assert.equal(entries(g).b.invoiceStatus, 'invoice_pending');
  assert.equal(entries(g).a.invoiceDate, date);
  assert.equal(entries(g).b.invoiceDate, date);
  assert.equal(entries(g).s.invoices.find(x=>x.billingId===g.id).invoiceDate, date);
  assert.deepEqual(money(g.h), before);
  check(await reload(g), withTax, 10500 - withTax);
}

async function locked(kind) {
  const f = await create(), {h, id, receivableId} = f;
  const stale = h.call('billingDocumentState', id).snapshot;
  const before = money(h);
  const income = kind === 'cheque' ? 0 : kind === 'retention' ? 300 : 9500;
  if (kind === 'cheque') {
    await h.call('saveReceivableCheque', receivableId, {
      number:'SYN-CHEQUE-1', amount:4200, receivedDate:date, dueDate:next,
      reminderDays:1, idempotencyKey:'SYN-CH', expectedSnapshot:h.call('receivableChequeSnapshot', receivableId)
    });
  } else {
    await h.call(kind === 'retention' ? 'addRetentionReceipt' : 'addReceipt', {
      date, receivableId, amount:income, cashAmount:income, bankId:bank, bankAccountId:bank,
      paymentMethod:'銀行轉帳', collectionType:'bank', fee:0, feePayer:'company', idempotencyKey:'SYN-' + kind
    });
  }
  const settled = money(h);
  assert.equal(settled.banks.find(b => b.id === bank).balance, 20000 + income);
  assert.equal(settled.bankTransactions.length, before.bankTransactions.length + (income ? 1 : 0));
  assert.equal(h.call('billingDocumentState', id).protected, true);
  await unchanged(f, () => update(f, yes, number, next, stale), /更新|變更/);
  await unchanged(f, () => update(f, no), /鎖定|切換/);
  await update(f, yes, number, next);
  for (const current of [f, await reload(f)]) {
    check(current, 1000, 9500, 10500, 500, kind === 'retention' ? 300 : 0);
    assert.deepEqual(money(current.h), settled);
    const {a, b} = entries(current);
    assert.equal(b.invoiceNo, number);
    assert.equal(a.received, kind === 'ordinary' ? 9500 : 0);
    if (kind === 'cheque') {
      assert.equal(a.receivableCheques.length, 1);
      assert.equal(a.receivableCheques[0].status, 'pending');
      assert.equal(a.receivableCheques[0].reservedAmount, 4200);
    }
  }
}

async function historical(rate, fixed) {
  const f = await create({rate, fixed});
  // Recreate the pre-K81.2A shape in a detached synthetic snapshot only.
  const {s, b, a} = entries(f);
  delete b.retentionCustom;
  delete a.retentionCustom;
  // A later settings change must not reprice the original 5% invoice.
  if (!rate) s.settings.defaultTax = 8;
  const legacy = {...f, h:await boot(s, tested)};
  check(legacy, fixed, 10500 - fixed);
  assert.equal(Object.hasOwn(entries(legacy).b, 'retentionCustom'), false);
  if (rate) {
    // Both 10% and a fixed 1,050 fit this bill, but would diverge without tax.
    assert.throws(() => legacy.h.call('billingInvoicePreview', f.id, no), /保留款|核對/);
    await unchanged(legacy, () => update(legacy, no), /保留款|核對/);
  }
  preview(legacy, yes, fixed, 10500 - fixed);
  await update(legacy, yes, number);
  assert.equal(entries(legacy).b.invoiceNo, number);
  assert.equal(Object.hasOwn(entries(legacy).b, 'retentionCustom'), false);
  check(legacy, fixed, 10500 - fixed);
  check(await reload(legacy), fixed, 10500 - fixed);
  assert.deepEqual(money(legacy.h), money(f.h));
}

async function main() {
  await metadata();                                      // Number only
  await metadata({invoiceNo:'', invoiceDate:next});      // Date only
  await metadata({invoiceNo:''});                        // Unchanged
  await metadata({choice:no, invoiceNo:'', base:'preTax'});
  await metadata({taxMode:'含稅'});
  await metadata({rate:5});                             // Fixed amount takes precedence
  await metadata({kind:'contract'});
  await metadata({kind:'mixed'});
  if (baseline) {
    console.log('K81.1 reproduced: 10500 gross, retention 1000 -> 0, receivable 9500 -> 10500');
    return;
  }
  await taxChange({fixed:1000}, 1000, 1000);
  await taxChange({fixed:1000, rate:5}, 1000, 1000);
  await taxChange({fixed:1050, rate:10}, 1050, 1050);
  await taxChange({rate:10}, 1050, 1000);
  await taxChange({rate:7}, 735, 700);
  await taxChange({rate:7, base:'preTax'}, 700, 700);
  await taxChange({mode:'5'}, 525, 500);
  await taxChange({mode:'10'}, 1050, 1000);
  await taxChange({mode:'none'}, 0, 0);
  const capped = await create({fixed:10200});
  assert.throws(() => capped.h.call('billingInvoicePreview', capped.id, no), /固定保留款/);
  await unchanged(capped, () => update(capped, no), /固定保留款/);
  check(capped, 10200, 300);
  await historical(0, 1000);
  await historical(10, 1050);
  const old = await create();
  const missing = entries(old);
  delete missing.b.retentionMode;
  delete missing.b.retentionCustom;
  const unmarked = {...old, h:await boot(missing.s, tested)};
  assert.equal(unmarked.h.call('billingRetentionKind', entries(unmarked).b), 'custom_review');
  assert.throws(() => unmarked.h.call('billingInvoicePreview', old.id, no), /保留款/);
  await unchanged(unmarked, () => update(unmarked, no), /保留款/);
  await update(unmarked, yes, number);
  check(await reload(unmarked), 1000, 9500);
  const mismatch = entries(old);
  mismatch.a.amount -= 1;
  const inconsistent = {...old, h:await boot(mismatch.s, tested)};
  await unchanged(inconsistent, () => update(inconsistent, no), /不符/);
  await unchanged(inconsistent, () => update(inconsistent, yes, number), /不符/);
  const f = await create();
  const stale = f.h.call('billingDocumentState', f.id).snapshot;
  await update(f, yes, '', next);
  await unchanged(f, () => update(f, yes, number, date, stale), /更新|變更/);
  check(f, 1000, 9500);
  for (const kind of ['ordinary', 'retention', 'cheque']) await locked(kind);
  console.log('K81.2A PASS: invoice metadata, retention, tax changes, legacy evidence, locks, reload and banks');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
