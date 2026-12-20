'use strict';

// Synthetic snapshots only. Exercise the exact dashboard and project-history readers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const reality = require('../assets/js/payment-reality-k57.js');
const context = {window:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/project-history-k36.js'), 'utf8'), context);
const history = context.window.KusheProjectHistoryModel;

function fixture(status = 'cleared') {
  const date = '2026-09-01';
  const settled = status === 'cleared';
  const scope = {project:'P', customer:'C'};
  const ticket = {id:'Q', schema:'kushe-retention-cheque-v1', purpose:'retention', revision:1,
    number:'00042', receivedDate:date, dueDate:date, amount:400, status};
  const ar = {...scope, id:'A', billingId:'B', sourceNo:'SYN', amount:9500, received:0,
    retention:1000, retentionReceived:settled ? 400 : 0, receivableCheques:[ticket]};
  const record = {date, receivableId:ar.id, billingId:ar.billingId, retentionReceiptId:'R',
    chequeId:ticket.id, chequeNumber:ticket.number, fee:15, feePayer:'company', netAmount:385};
  if (settled) Object.assign(ticket, {clearedDate:date, receiptId:'R', retentionReceiptId:'R', bankTransactionId:'T'});
  return {projects:[{id:'P', customer:'C'}], customers:[{id:'C'}],
    billings:[{...scope, id:'B', receivableId:'A', date, number:'SYN', retentionAmount:1000}],
    receivables:[ar], receipts:[],
    retentionReceipts:settled ? [{...record, id:'R', amount:400, paymentMethod:'支票', bankTransactionId:'T'}] : [],
    bankTransactions:settled ? [{...record, id:'T', sourceId:'R', sourceType:'retention_receipt',
      direction:'in', amount:385, receiptAmount:400}] : []};
}

function inspect(snapshot) {
  const before = structuredClone(snapshot);
  const [row] = reality.project(snapshot);
  const model = history.build({snapshot, projectId:'P'});
  assert.deepEqual(snapshot, before);
  return {row, model, event:model.events.find(e => e.type === 'cheque')};
}

for (const status of ['pending', 'cancelled', 'cleared']) {
  const {row, model, event} = inspect(fixture(status));
  const settled = status === 'cleared';
  assert.deepEqual(row.issues, []);
  assert.equal(row.bankCredit, 0);
  assert.equal(row.outstanding, 9500);
  assert.equal(row.retentionCredit, settled ? 385 : 0);
  assert.equal(row.retentionDue, settled ? 600 : 1000);
  assert.equal(model.counts.cheque, 1);
  assert.equal(model.counts.retention_receipt, settled ? 1 : 0);
  assert.equal(model.counts.receipt, 0);
  assert.match(event.title, /保留款支票.*00042/);
  assert.equal(event.status.code, status);
  assert.equal(event.amount, 400);
}

// Each broken link must withhold credit. Invalid ticket links must also be flagged in history.
function broken(change, historyError = false) {
  const db = fixture();
  change(db.receivables[0].receivableCheques[0], db.retentionReceipts[0], db.bankTransactions[0], db);
  const {row, model} = inspect(db);
  assert.equal(row.retentionCredit, 0);
  assert.equal(row.status, '待核對');
  if (historyError) {
    assert.equal(model.counts.cheque, 0);
    assert.ok(model.notices.some(n => n.code.startsWith('CHEQUE_')));
  }
}
broken(q => {q.status = 'pending';});
broken(q => {q.purpose = 'other';}, true);
broken(q => {q.schema = 'kushe-receivable-cheque-v1';}, true);
broken(q => {q.amount++;}, true);
broken(q => {q.retentionReceiptId = 'WRONG';}, true);
broken(q => {q.receiptId = 'WRONG';}, true);
broken(q => {q.bankTransactionId = 'WRONG';}, true);
broken((q,r) => {r.chequeNumber = '00043';}, true);
broken((q,r) => {r.chequeId = 'WRONG';}, true);
broken((q,r,t) => {delete t.chequeId;});
broken((q,r,t) => {t.chequeNumber = '00043';});
broken((q,r,t) => {delete r.chequeId; delete t.chequeId;}, true);
broken((q,r,t,db) => {db.bankTransactions.push({...t, id:'T2'});});
broken((q,r,t,db) => {db.receivables.push({...db.receivables[0], id:'A2', billingId:'B2'});}, true);
broken((q,r,t,db) => {db.receivables[0].receivableCheques.push({...q});}, true);
broken((q,r,t,db) => {db.retentionReceipts.push({...r});}, true);

{
  // Old cheques already booked without a ticket must remain in the retention ledger.
  const db = fixture();
  delete db.receivables[0].receivableCheques;
  for (const row of [db.retentionReceipts[0], db.bankTransactions[0]]) {
    delete row.chequeId;
    delete row.chequeNumber;
  }
  const {row, model} = inspect(db);
  assert.equal(row.retentionCredit, 385);
  assert.equal(model.counts.cheque, 0);
  assert.equal(model.counts.retention_receipt, 1);
}

{
  // A current-period cheque still resolves against ordinary receipts only.
  const db = fixture('pending'), ar = db.receivables[0];
  ar.received = 300;
  ar.receivableCheques.push({id:'QC', schema:'kushe-receivable-cheque-v1', revision:2,
    amount:300, number:'00083', receivedDate:'2026-09-01', dueDate:'2026-09-01',
    status:'cleared', receiptId:'RC', bankTransactionId:'TC'});
  db.receipts.push({id:'RC', receivableId:'A', billingId:'B', amount:300, fee:0, netAmount:300,
    chequeId:'QC', bankTransactionId:'TC', date:'2026-09-01'});
  db.bankTransactions.push({id:'TC', receiptId:'RC', chequeId:'QC', amount:300, direction:'in',
    sourceType:'receipt', sourceId:'RC'});
  const {row, model} = inspect(db);
  assert.equal(row.bankCredit, 300);
  assert.equal(row.retentionCredit, 0);
  assert.equal(model.counts.cheque, 2);
  assert.equal(model.counts.receipt, 1);
  assert.equal(model.counts.retention_receipt, 0);
}
console.log('PASS K81.2B dashboard and project history, synthetic receipts only');
