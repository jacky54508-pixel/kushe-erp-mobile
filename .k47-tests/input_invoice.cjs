'use strict';
const assert = require('node:assert/strict');
const {boot, newSeed, record, vendor} = require('../.k46-tests/store_fixture.cjs');

const A = 'SYN-K47-A';
const B = 'SYN-K47-B';
const C = 'SYN-K47-C';
const mode = '未稅';
const number = 'ZZ00000047';
const date = '2026-12-04';
function payable(id, amount, sourceType = 'manual') {
  return {id, payableNo: 'AP-' + id, amount, outstanding: amount, paid: 0, date,
    sourceType, vendor, vendorName: '虛構測試廠商'};
}
function seed() {
  const data = newSeed();
  data.settings.defaultTax = 5;
  data.payables = [payable(A, 1000), payable(B, 3000), payable(C, 500),
    payable('SYN-SALARY', 500, 'payroll'), payable('SYN-OPEN', 300, 'material-monthly')];
  data.invoices = [];
  return data;
}
function entry(sourceId, amount, extra = {}) {
  return {invoiceType: 'input', sourceId, amount, taxMode: mode, status: 'issued',
    invoiceNumber: number, invoiceDate: date, ...extra};
}
function ids(c, invoiceId) {
  return record(c.call('inputInvoiceSourceIds', invoiceId));
}
async function rejectsUnchanged(c, values, invoiceId = '') {
  const before = c.state(), writes = c.commits.length;
  await assert.rejects(c.call('saveInvoice', values, invoiceId));
  assert.deepEqual(c.state(), before);
  assert.equal(c.commits.length, writes);
}
async function ordinaryInvoices() {
  const c = await boot(seed());
  const original = c.state();
  assert.deepEqual(ids(c, ''), [A, B, C]);
  // Two simultaneously opened Add forms can both have seen the source as free.
  const attempts = await Promise.allSettled([
    c.call('saveInvoice', entry(B, 3000)), c.call('saveInvoice', entry(B, 3000))
  ]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(c.commits.length, 1);
  const [issued] = c.state().invoices;
  assert.deepEqual([issued.payableId, issued.status, issued.invoiceNumber, issued.netAmount,
    issued.taxAmount, issued.grossAmount], [B, 'issued', number, 3000, 150, 3150]);
  assert.deepEqual(ids(c, ''), [A,C]);
  assert.deepEqual(ids(c, issued.id), [B]);
  await rejectsUnchanged(c, entry(B, 1000, {invoiceNumber: '', status: 'pending'}));
  await rejectsUnchanged(c, entry(B, 3000), 'SYN-ABSENT');
  await rejectsUnchanged(c, entry(A, 1000), issued.id);
  await rejectsUnchanged(c, entry(A, 1000, {payableId: B}));
  await rejectsUnchanged(c, entry('SYN-SALARY', 500));
  await rejectsUnchanged(c, entry('SYN-OPEN', 300));
  const edited = await c.call('saveInvoice', entry(B, 3000, {note: 'SYN-K47 EDIT'}), issued.id);
  assert.equal(edited.id, issued.id);
  assert.equal(edited.note, 'SYN-K47 EDIT');
  // Deliberately entered amounts remain editable against the same original AP.
  await rejectsUnchanged(c, entry(A, 801)); // A second AP cannot reuse B's number.
  const separate = {invoiceNumber: 'ZZ00000048'};
  const partial = await c.call('saveInvoice', entry(A, 801, separate));
  assert.deepEqual(ids(c, partial.id), [A]);
  const rows = record(c.call('invoiceRows'));
  assert(!rows.some(row => row.virtual && row.sourceId === A));
  await rejectsUnchanged(c, entry(A,1000, separate));
  await c.call('saveInvoice', entry(A,1000, separate), partial.id);
  assert.deepEqual(c.state().payables, original.payables);
  assert.deepEqual(c.state().bankTransactions, original.bankTransactions);
  assert.equal(c.prohibited.length, 0);
}
async function historicalInvoices() {
  const original = seed();
  original.invoices = [
    {invoiceId: 'SYN-HISTORY', type: '進項', party: '虛構測試廠商', sourceNo: 'AP-' + A,
      amount: 1000, tax: 50, total: 1050, number, date, status: '已開票'},
    {id: 'SYN-SALES', invoiceType: 'output', sourceType: 'billing', sourceId: C, number: 'SYN-SALE'}
  ];
  const c = await boot(original);
  const before = c.state();
  assert.deepEqual(ids(c, ''), [B,C]);
  assert.deepEqual(ids(c, 'SYN-HISTORY'), [A]);
  assert.deepEqual(ids(c, 'SYN-SALES'), []);
  await rejectsUnchanged(c, entry(A, 1000));
  await rejectsUnchanged(c, entry(C, 500), 'SYN-SALES');
  await rejectsUnchanged(c, entry(B, 3000), 'SYN-HISTORY');
  const edited = await c.call('saveInvoice', entry(A,1000, {note: 'SYN-LEGACY EDIT'}), 'SYN-HISTORY');
  assert.equal(edited.invoiceId, 'SYN-HISTORY');
  assert.deepEqual([edited.payableId, edited.sourceId, c.state().invoices.length], [A,A,2]);
  assert.deepEqual(c.state().invoices.find(row => row.id === 'SYN-SALES'), before.invoices.find(row => row.id === 'SYN-SALES'));
  const reloaded = await boot(c.state());
  await rejectsUnchanged(reloaded, entry(A,1000));
  assert.deepEqual(ids(reloaded, 'SYN-HISTORY'), [A]);
  assert.equal(c.prohibited.length + reloaded.prohibited.length, 0);
}
async function ambiguousSources() {
  const original = seed();
  original.invoices = [
    {id: 'SYN-CONFLICT', invoiceType: 'input', sourceType: 'payable', sourceId: A, payableId: B},
    {id: 'SYN-DUP-1', invoiceType: 'input', sourceType: 'payable', sourceId: C, payableId: C},
    {id: 'SYN-DUP-2', invoiceType: 'input', sourceType: 'payable', sourceId: C, payableId: C}
  ];
  const c = await boot(original);
  assert.deepEqual(ids(c, ''), []);
  assert.deepEqual(ids(c, 'SYN-CONFLICT'), []);
  assert.deepEqual(ids(c, 'SYN-DUP-1'), []);
  await rejectsUnchanged(c, entry(A,1000), 'SYN-CONFLICT');
  await rejectsUnchanged(c, entry(B,3000));
  await rejectsUnchanged(c, entry(C,500), 'SYN-DUP-2');
  assert.equal(c.prohibited.length, 0);
}
(async () => {
  await ordinaryInvoices();
  await historicalInvoices();
  await ambiguousSources();
  console.log('PASS: input invoice creation, duplicate protection, explicit edits, legacy identity, rollback and reload');
})().catch(error => { console.error(error); process.exitCode = 1; });
