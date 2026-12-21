'use strict';
// Synthetic company only. Dashboard reads a plain snapshot. Store writes go to the in-memory fixture.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {boot, newSeed, vendor, bank, record} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');

function dashboard() {
  const state = {
    banks: [], receivables: [], receipts: [], billings: [], retentionReceipts: [], bankTransactions: [],
    employees: [], vendors: [], projects: [], customers: [], dailyLogs: [], salaryPayments: [],
    payables: [
      {id:'supplier', sourceType:'material-monthly', date:'2026-11-01', amount:1050, paid:400, dueDate:'2001-01-05'},
      {id:'manual', sourceType:'manual-payable', date:'2026-12-02', amount:250, paid:0},
      {id:'closed', sourceType:'inventory-receipt', date:'2026-11-10', amount:20, paid:20},
      {id:'legacy1', sourceType:'legacy-PayRoll', date:'2026-11-01', amount:700, paid:0, dueDate:'2001-01-05'},
      {id:'legacy2', sourceType:'SALARY-legacy', date:'2026-12-01', amount:900, paid:0, dueDate:'2001-01-05'}
    ],
    payroll: [{id:'wages', month:'2026-12', total:1600, status:'未結算'}]
  };
  const before = record(state);
  const window = {KuSheERPStore:{getState:()=>state}, KusheKpi:{register(){}}};
  vm.runInNewContext(fs.readFileSync('assets/js/dashboard.js', 'utf8'), {window}, {timeout:2000});
  for (const month of ['2026-11','2026-12']) {
    const view = window.KusheDashboard.readSnapshot(month);
    assert.equal(view.outstandingAP, 900);
    assert.equal(view.deltas.ap.text, '2 筆未結清');
    const lines = view.attentions.filter(r => r.module === 'payables').map(r => [r.type,r.count,r.amount]);
    assert.deepEqual(record(lines), [['待付款',2,900],['逾期應付',1,650]]);
    assert.equal(view.payrollOpen, month === '2026-12' ? 1600 : 0);
  }
  assert.deepEqual(state, before);
}

async function fallback() {
  const date='2026-12-05', month='2026-12';
  const seed={...newSeed(), receivables:[], payments:[], receipts:[], bankTransactions:[],
    payables:[{id:'ap',sourceType:'payroll',sourceId:'pr',date,payDate:date,paid:800,amount:800}],
    payroll:[{id:'pr',employee:'e',month,total:800,base:800,status:'已付款',payDate:date,payableId:'ap'}],
    salaryPayments:[{id:'sp',employee:'e',payrollId:'pr',date,amount:800,month}]};
  async function cash(change, expected) {
    const input=record(seed);
    change(input);
    const h=await boot(input), before=h.state(), data=h.call('getState');
    const window={KuSheERPStore:{getState:()=>data,monthlyPayrollGroups:()=>h.call('monthlyPayrollGroups')},
      KusheKpi:{register(){}}};
    vm.runInNewContext(fs.readFileSync('assets/js/dashboard.js','utf8'),{window},{timeout:2000});
    assert.equal(window.KusheDashboard.readSnapshot(month).cash,expected);
    assert.deepEqual(h.state(),before);
    assert.deepEqual(h.prohibited,[]);
  }
  await cash(()=>{},-800);
  await cash(s=>{s.payables=[];},-800);
  await cash(s=>{s.salaryPayments=[];s.payroll=[];},-800);
  await cash(s=>{s.payables[0].sourceId='another';},-1600);
  await cash(s=>{s.payables[0].paid=300;},-1100);
  await cash(s=>s.bankTransactions.push({id:'tx',sourceType:'salary_payment',sourceId:'sp',date,amount:800,direction:'out'}),-800);
}

async function audit(h) {
  const before = h.state(), count = h.commits.length;
  const result = record(await h.call('financialIntegrityAudit'));
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, count);
  assert.deepEqual(h.prohibited, []);
  return result;
}

async function purchases() {
  const h = await boot(newSeed());
  const manual = await h.call('savePayable', {date:'2026-11-01', vendorId:vendor,
    category:'材料採購', item:'合成材料支出', amount:250});
  const manualAudit = await audit(h);
  assert.equal(manualAudit.payables.find(row => row.id === manual.id).materialLinkMismatch, false);
  assert.deepEqual(manualAudit.issues.filter(i => i.id === manual.id), []);

  const {payableId} = await h.call('addInventoryReceipt', {material:'material-' + vendor, quantity:4,
    unitPrice:250, date:'2026-11-02', settlementMode:'monthly-tax', idempotencyKey:'summary-stock'});
  const view = h.call('materialMonthlySettlementPreview', payableId);
  await h.call('closeMaterialMonthlySettlement', payableId, view.snapshot);
  const issued = await h.call('saveInvoice', {invoiceType:'input', sourceId:payableId, taxMode:'未稅',
    amount:1000, status:'issued', invoiceNumber:'ZZ00000816', invoiceDate:'2026-11-30'});
  assert.deepEqual([issued.netAmount,issued.taxAmount,issued.grossAmount], [1000,50,1050]);
  const payment = {payableId, bankId:bank, date:'2026-12-03', amount:400, fee:15,
    feePayer:'company', idempotencyKey:'summary-first'};
  await h.call('addPayablePayment', payment);
  const part = h.state();
  const paid = s => s.payables.find(row => row.id === payableId).paid;
  const balance = s => s.banks.find(row => row.id === bank).balance;
  assert.deepEqual([paid(part),balance(part)], [400,19585]);
  const final = {...payment, amount:650, fee:0, date:'2026-12-04', idempotencyKey:'summary-second'};
  await h.call('addPayablePayment', final);
  assert.deepEqual([paid(h.state()),balance(h.state())], [1050,18935]);
  assert.deepEqual((await audit(h)).issues.filter(i => i.id === payableId), []);

  // Same outstanding principal and invoice total. Only tax is corrupted before the second instalment.
  const damaged = record(part);
  const invoice = damaged.invoices.find(i => i.id === issued.id);
  invoice.taxAmount = invoice.tax = 51;
  const broken = await boot(damaged);
  const before = broken.state();
  const report = await audit(broken);
  assert(report.issues.some(i => i.id === payableId && i.code === 'PAYABLE_INVOICE_MISMATCH' && i.severity === 'BLOCKING'));
  await assert.rejects(async () => broken.call('addPayablePayment', final));
  assert.deepEqual(broken.state(), before);
  assert.equal(broken.commits.length, 0);
  assert.deepEqual(broken.prohibited, []);
}

(async () => {
  dashboard();
  await fallback();
  await purchases();
  console.log('PASS dashboard AP scope, manual purchase, invoiced instalments and inconsistent tax guard');
})().catch(e => {console.error(e); process.exitCode = 1;});
