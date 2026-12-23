'use strict';
// Exercise the production bank, dashboard and reports readers with in-memory transactions only.
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require('../.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const baseline=process.argv.includes('--baseline');
const bill='SYN-K30-BILL-C',receivableId=bill+'-AR',date='2026-10-20',next='2026-11-03';
const money=s=>Number(s.replace(/[^0-9-]/g,''));
function seed(){
  const s=newSeed();
  for(const [key,id] of Object.entries({billings:bill,receivables:receivableId,projects:'SYN-K30-PROJECT-C',banks:bank}))s[key]=s[key].filter(r=>r.id===id);
  for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])s[key]=[];
  s.meta={};
  return s;
}
async function readers(h,state=h.state()){
  const original=record(state),providers={},month={},events={};
  const report={querySelector:sel=>sel==='#reportsMonth'?month:null};
  const ledger={addEventListener:(k,cb)=>{events[k]=cb}};
  const KuSheERPStore={getState:()=>state,load:async()=>{}};
  for(const k of ['num','payrollTransferIssue','monthlyPayrollGroups','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','customerDisplayName','unbilledWork','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','billingFinancialState','receivableFinancialState'])KuSheERPStore[k]=(...args)=>h.call(k,...args);
  const KusheKpi={attrs:()=>'',register:(k,v)=>{providers[k]=v},model:(name,opt)=>{const [k,a]=name.split('.');return providers[k].read(a,opt)}};
  const window={KuSheERPStore,KusheKpi,addEventListener(){}};
  const document={querySelector:sel=>({'#reportsApp':report,'#banksApp':ledger})[sel]||null,addEventListener(){}};
  const ctx=vm.createContext({window,document,console});
  for(const name of ['dashboard','reports','banks']){
    const file=__dirname+'/../assets/js/'+name+'.js';
    vm.runInContext(fs.readFileSync(file,'utf8'),ctx,{filename:file});
  }
  await window.KusheBanks.activate();
  await window.KusheReports.activate();
  function select(value){
    events.change({target:{value,matches:s=>s==='[data-bank-month-input]'}});
    month.onchange({target:{value}});
    const dash=window.KusheDashboard.readSnapshot(value);
    const principal=money(report.innerHTML.match(/data-kpi="reports\.received"[^>]*><span>[^<]*<\/span><strong>([^<]+)/)[1]);
    assert.equal(dash.collected,principal);
    assert.equal(providers.reports.read('received').rows.reduce((n,r)=>n+money(r.cells[5]),0),principal);
    const balances=providers.banks.read('closing').rows.map(r=>r.cells.slice(1).map(money));
    assert.equal(balances.length,1);
    const [opening,income,expense,closing]=balances[0];
    assert.equal(income+opening-expense,closing);
    for(const [kind,expected] of [['income',income],['expense',expense]]){
      const rows=providers.banks.read(kind).rows;
      assert.equal(rows.reduce((sum,r)=>sum+money(r.cells[6]),0),expected);
      const displayed=[...ledger.innerHTML.matchAll(new RegExp('class="(?:num )?bank-'+kind+'-amount">([^<]+)<','g'))].map(m=>money(m[1]));
      assert.equal(displayed.reduce((a,b)=>a+b,0),2*expected); // table + mobile cards
    }
    assert.deepEqual(state,original);
    return {cash:dash.cash,bank:dash.bank,principal,opening,income,expense,closing};
  }
  const count=key=>providers.reconciliation.read(key).rows.length;
  function reconciliation(){
    events.click({target:{closest:q=>q==='[data-bank-view]'?{dataset:{bankView:'reconciliation'}}:null}});
    assert.deepEqual(state,original);
    return ledger.innerHTML;
  }
  return {select,count,reconciliation};
}
async function main(){
  const h=await boot(seed()),collectorEmployeeId=h.state().employees[0].id;
  const cash=await h.call('addReceipt',{date,receivableId,amount:400,collectionType:'employee_cash',collectorEmployeeId,idempotencyKey:'SYN-CASH'});
  const pending=await readers(h);
  assert.equal(pending.count('employee-cash-pending'),1);
  assert.equal(pending.select('2026-10').income,0);
  const observed={pending:pending.select('2026-10').cash};
  observed.pendingRows=(pending.reconciliation().match(/data-reconciliation-status="employee-cash-pending"/g)||[]).length;
  await h.call('completeEmployeeCashHandover',cash.id,{date:next,bankId:bank});
  const paid=await readers(h);
  observed.prior=paid.select('2026-10').cash;
  assert.deepEqual(paid.select('2026-11'),{cash:400,bank:20400,principal:400,opening:20000,income:400,expense:0,closing:20400});
  assert.equal(paid.count('normal-group'),1);
  await h.call('cancelEmployeeCashHandover',cash.id);
  const reversed=await readers(h);
  observed.reversed=reversed.select('2026-10').cash;
  assert.equal(reversed.select('2026-11').cash,0);
  await h.call('deleteReceipt',cash.id);
  const deduct=await h.call('addReceipt',{receivableId,date,amount:0,deductions:[{category:'清潔費',amount:100}],idempotencyKey:'SYN-DEDUCT'});
  const deduction=await readers(h);
  observed.deductionIssues=deduction.count('issues');
  assert.equal(deduction.select('2026-10').cash,0);
  assert.equal(h.state().bankTransactions.length,0);
  await h.call('deleteReceipt',deduct.id);
  await h.call('addReceipt',{receivableId,date,amount:500,fee:15,feePayer:'company',bankId:bank,idempotencyKey:'SYN-AR'});
  const fee=await readers(h);
  assert.deepEqual(fee.select('2026-10'),{cash:485,bank:20485,principal:500,opening:20000,income:485,expense:0,closing:20485});
  assert.equal(fee.count('normal-group'),1);
  const original=h.state();
  const duplicate=record(original);
  duplicate.bankTransactions.push(record(duplicate.bankTransactions[0]));
  observed.duplicate=(await readers(h,duplicate)).count('duplicate');
  const malformed=record(original);
  malformed.bankTransactions=[];
  assert.equal((await readers(h,malformed)).count('missing-bank'),1);
  for(const [kind,patch] of Object.entries({
    direction:{direction:'out',type:'支出'},account:{bankId:'SYN-X',bankAccountId:'SYN-X'},aliases:{bankId:'SYN-X'}
  })){
    const broken=record(original);
    Object.assign(broken.bankTransactions[0],patch);
    const conflict=await readers(h,broken);
    observed[kind]=conflict.count('issues');
  }
  if(!baseline){
    for(const patch of [{type:'支出'},{bankAccountId:'',bankId:''},{sourceId:'SYN-OTHER'},
      {date:next},{fee:50},{feePayer:'counterparty'}]){
      const wrong=record(original);
      Object.assign(wrong.bankTransactions[0],patch);
      assert.equal((await readers(h,wrong)).count('issues'),1,JSON.stringify(patch));
    }
  }
  assert.deepEqual(original,h.state());
  await h.call('addRetentionReceipt',{receivableId,date:next,amount:200,fee:10,feePayer:'counterparty',bankId:bank,idempotencyKey:'SYN-RET'});
  const retention=await readers(h);
  assert.deepEqual(retention.select('2026-11'),{cash:200,bank:20685,principal:200,opening:20485,income:200,expense:0,closing:20685});
  assert.equal(retention.count('normal-group'),2);
  assert.deepEqual(h.prohibited,[]);
  const sample=seed();
  const employeeId=sample.employees[0].id,projectId=sample.projects[0].id;
  sample.payroll.push({id:'SYN-PAYROLL',employee:employeeId,month:'2026-10',total:600,commission:600,status:'未付款'});
  sample.billings.push({id:'SYN-PAID',number:'SYN-PAID',project:projectId,total:6000,receivableId:'SYN-PAID-AR'});
  sample.receivables.push({id:'SYN-PAID-AR',billingId:'SYN-PAID',amount:6000,received:6000});
  sample.commissions.push({id:'SYN-COM',employee:employeeId,project:projectId,date,untaxedAmount:6000,rate:10,
    commission:600,sourceType:'billing',billingId:'SYN-PAID',status:'已列入薪資'});
  const commissions=await boot(sample);
  await commissions.call('addProjectCommissionSettlement',{employeeId,projectId,date,selectionKeys:['SYN-COM'],
    bankId:bank,fee:15,feePayer:'company',idempotencyKey:'SYN-SETTLEMENT'});
  const settlement=await readers(commissions);
  assert.deepEqual(settlement.select('2026-10'),{cash:-615,bank:19385,principal:0,opening:20000,income:0,expense:615,closing:19385});
  observed.commission=settlement.count('normal-group');
  assert.deepEqual(commissions.prohibited,[]);
  console.log('Synthetic bank views',JSON.stringify(observed));
  assert.deepEqual(observed,baseline
    ? {pending:400,pendingRows:0,prior:400,reversed:400,deductionIssues:1,duplicate:0,direction:0,account:0,aliases:0,commission:0}
    : {pending:0,pendingRows:2,prior:0,reversed:0,deductionIssues:0,duplicate:1,direction:1,account:1,aliases:1,commission:1});
}
main().catch(e=>{console.error(e);process.exitCode=1});
