'use strict';
// Only the in-memory, synthetic Store harness is allowed. For --baseline, run
// this file from an extracted copy of the reviewed parent tree.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {boot,newSeed,bank,record,source} = require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const date='2026-10-10', month=date.slice(0,7), employee='E1', project='A';
const args={date,bankId:bank,idempotencyKey:'SYN-PAY'};
const form=(rate,extra={})=>({date,employee,project,billing:'b1',rate,status:'已列入薪資',commissionAmountMode:'billing',...extra});
function seed(){
  const s=newSeed();
  for(const name of ['payables','receivables','billings','receipts','retentionReceipts','invoices','salaryPayments','commissionSettlements','payments','bankTransactions','attendance','commissions','dailyLogs','payroll','inventoryReceipts','materialUsages','projectCosts','quotations'])s[name]=[];
  s.meta={};
  const customer=s.customers[0].id;
  s.employees=['E1','E2'].map(id=>({id,name:'測試員工'+id}));
  s.projects=[{id:project,name:'合成案場',customer,startDate:'2026-10-01',status:'進行中'}];
  for(const n of [1,2]){
    s.billings.push({id:'b'+n,number:'NO'+n,date,customer,project,projectName:s.projects[0].name,amount:10000,
      tax:500,grossTotal:10500,retention:500,total:10000,receivableId:'ar'+n,invoiceStatus:'invoice_pending'});
    s.receivables.push({id:'ar'+n,billingId:'b'+n,sourceNo:'NO'+n,customer,project,amount:10000,retention:500,received:0,date});
  }
  return s;
}
async function receive(h,n=1){
  await h.call('addReceipt',{date:'2026-10-20',receivableId:'ar'+n,bankId:bank,amount:10000,idempotencyKey:'rcp'+n});
}
async function unchanged(h,action,reason){
  const before=h.state(), count=h.commits.length;
  await assert.rejects(async()=>action(),reason);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,count);
  assert.deepEqual(h.prohibited,[]);
}
const group=h=>h.call('monthlyPayrollGroups').find(row=>row.employeeId===employee&&row.month===month);
const plan=(h,keys=[])=>h.call('salaryPaymentPlan',group(h).key,keys);
const preview=(h,keys=[])=>h.call('projectCommissionSettlementPreview',employee,project,keys);
const saveBlocked=(h,fields,id)=>unchanged(h,()=>h.call('saveCommission',fields,id),/同一張請款單/);
const cases=[[15,20],[20,15],[20,20]];
async function reproduce(){
  assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),
    '276f6f60c0419c92e74a686386b8e79f71793f9a7bb387da4176365d20d9eb15');
  for(const rates of cases){
    const h=await boot(seed());
    for(const rate of rates)await h.call('saveCommission',form(rate));
    await receive(h);
    const booked=(rates[0]+rates[1])*100;
    assert.equal(h.state().payroll[0].total,booked);
    assert.equal(preview(h).total,booked);
    assert.equal(plan(h).availableCommission,booked);
    assert.equal(plan(h).currentPayable,rates[1]*100);
    assert.equal(group(h).total,rates[1]*100);
    assert.deepEqual(h.prohibited,[]);
    console.log('Reproduced K81.5A',rates,'recorded',booked,'offered',plan(h).currentPayable);
  }
}
async function newEntries(){
  const h=await boot(seed());
  const first=await h.call('saveCommission',form(15));
  await saveBlocked(h,form(20));
  await saveBlocked(h,form(15,{date:'2026-11-02'}));
  await h.call('saveCommission',form(20),first.id);
  await h.call('saveCommission',form(10,{employee:'E2'}));
  const other=await h.call('saveCommission',form(5,{billing:'b2'}));
  await saveBlocked(h,form(5),other.id);
  const pending=await h.call('saveCommission',form(10,{status:'未列入薪資'}));
  await saveBlocked(h,form(10),pending.id);
  for(let i=0;i<2;i++)await h.call('saveCommission',form(10,{billing:'',commissionAmountMode:'manual',untaxedAmount:1000,sourceNo:'NO1'}));
  assert.equal(group(h).commission,2700);
  assert.equal(h.call('commissionSourceReviews').length,0);
  await receive(h);await receive(h,2);
  assert.equal(plan(h).availableCommission,2500);
  assert.equal(preview(h).total,2500);
  assert.equal(h.call('projectCommissionSettlementPreview','E2',project,[]).total,1000);
  assert.deepEqual(h.prohibited,[]);
  console.log('PASS duplicate create, cross-month, edit, promotion, separate employees, separate bills and unlinked records');
}
async function historical(rates,extra={}){
  const h=await boot(seed());
  await h.call('saveCommission',form(rates[0]));
  await receive(h);
  const s=h.state();
  s.commissions.unshift({...s.commissions[0],id:'SYN-SECOND',rate:rates[1],commission:100*rates[1],...extra});
  s.payroll[0].total=s.payroll[0].commission=100*(rates[0]+rates[1]);
  return s;
}
async function conflict(s){
  const h=await boot(s),before=h.state(),g=group(h);
  assert.equal(h.call('commissionSourceReviews').length,2);
  assert.equal(g.commissionReviews.length,2);
  assert.equal(g.sources.filter(row=>row.sourceConflict).length,2);
  assert.equal(g.total,s.payroll[0].total);
  assert.equal(g.commission,s.payroll[0].commission);
  const pool=h.call('commissionReleasePool');
  assert.equal(pool.length,2);
  assert(pool.every(row=>row.sourceConflict&&!row.unlocked&&row.releaseStatus.includes('待核對')));
  assert.equal(plan(h).currentPayable,0);
  assert.equal(plan(h).availableCommission,0);
  assert.equal(plan(h).allowed,false);
  assert.equal(preview(h).allowed,false);
  assert.equal(preview(h).total,0);
  for(const row of pool){
    const keys=[row.allocationKey];
    assert.equal(plan(h,keys).allowed,false);
    await unchanged(h,()=>h.call('addSalaryPayment',{...args,payrollId:g.primaryPayrollId,amount:row.amount,commissionSelectionKeys:keys}),/待核對/);
    for(const token of [row.commissionId,row.allocationKey]){
      assert(preview(h,[token]).blockers.some(b=>b.code==='COMMISSION_SOURCE_CONFLICT'));
      await unchanged(h,()=>h.call('addProjectCommissionSettlement',{...args,employeeId:employee,projectId:project,selectionKeys:[token]}),/待核對/);
    }
  }
  const window={KuSheERPStore:{commissionSourceReviews:()=>h.call('commissionSourceReviews')}};
  vm.runInNewContext(fs.readFileSync('assets/js/payroll-print.js','utf8'),{window});
  assert.equal(window.KushePayrollPrint.buildView(g),null);
  assert.equal(window.KushePayrollPrint.buildView({employeeId:employee,month}),null);
  assert(window.KushePayrollPrint.buildView({employeeId:'E2',month,sources:[],total:2000}));
  assert.deepEqual(before,h.state());
  assert.equal(h.commits.length,0);
  assert.deepEqual(h.prohibited,[]);
}
async function mixed(){
  const s=await historical([15,20]);
  s.attendance.push({id:'DAY',date,employee,project,days:1,dailyRate:2000,amount:2000});
  s.payroll[0].baseSalary=2000;s.payroll[0].total+=2000;
  const h=await boot(s);
  const ok=await h.call('saveCommission',form(5,{billing:'b2'}));
  await receive(h,2);
  const p=plan(h);
  assert.equal(p.baseOutstanding,2000);
  assert.equal(p.currentPayable,2500);
  assert.equal(p.available.length,1);
  assert.equal(p.available[0].commissionId,ok.id);
  assert.equal(preview(h).total,500);
  assert.equal(preview(h).allowed,true);
  const keys=[p.available[0].allocationKey,p.locked[0].allocationKey];
  assert.equal(plan(h,keys).allowed,false);
  assert.equal(preview(h,keys).allowed,false);
  const payrollId=group(h).primaryPayrollId;
  await unchanged(h,()=>h.call('addSalaryPayment',{...args,payrollId,amount:3500}),/不可超過/);
  const salary={...args,payrollId,amount:2500,commissionSelectionKeys:[p.available[0].allocationKey]};
  const payment=await h.call('addSalaryPayment',salary);
  assert.equal(payment.baseAmount,2000);
  assert.equal(payment.commissionAmount,500);
  assert.equal((await h.call('addSalaryPayment',salary)).id,payment.id);
  assert.equal(plan(h).currentPayable,0);
  assert.deepEqual(h.prohibited,[]);
  console.log('PASS mixed base, valid commission, invalid mixed selections and retry');
}
async function paidHistory(){
  for(const route of ['salary','project']){
    const h=await boot(seed());
    const row=await h.call('saveCommission',form(15));
    await receive(h);
    const key=plan(h).available[0].allocationKey;
    if(route==='salary')await h.call('addSalaryPayment',{...args,payrollId:group(h).primaryPayrollId,amount:1500,commissionSelectionKeys:[key]});
    else await h.call('addProjectCommissionSettlement',{...args,employeeId:employee,projectId:project,selectionKeys:[key]});
    assert.equal(group(h).history.length,1);
    assert.equal(plan(h).recordedPaid,1500);
    const snapshot=h.state();
    snapshot.commissions.push({...record(row),id:'SYN-HISTORICAL-DUP',commission:2000,rate:20});
    const review=await boot(snapshot),before=review.state();
    for(const field of ['payroll','salaryPayments','commissionSettlements','banks','bankTransactions','commissions'])assert.deepEqual(before[field],snapshot[field]);
    assert.equal(group(review).paid,1500);
    assert.equal(plan(review).currentPayable,0);
    assert.equal(plan(review).settled.length,1);
    assert.equal(preview(review).allowed,false);
    assert.deepEqual(review.state(),before);
    assert.equal(review.commits.length,0);
    assert.deepEqual(review.prohibited,[]);
  }
  console.log('PASS historical salary and project settlement evidence, bank balances and original rows unchanged');
}
async function run(){
  if(baseline)return reproduce();
  await newEntries();
  for(const rates of cases)await conflict(await historical(rates));
  await conflict(await historical([15,20],{billingId:'',sourceType:'legacy-billing'}));
  await conflict(await historical([15,20],{billingId:'',sourceType:'',sourceId:'',note:'由請款單自動建立'}));
  const cross=await historical([15,20],{date:'2026-11-10'});
  const h=await boot(cross);
  assert.equal(group(h).commissionReviews.length,1);
  assert.equal(plan(h).currentPayable,0);
  assert.equal(preview(h).total,0);
  assert.deepEqual(h.prohibited,[]);
  console.log('PASS equal/different rates, both orders, legacy links, cross-month, both payment paths, PDF guard');
  await mixed();
  await paidHistory();
}
run().catch(error=>{console.error(error);process.exitCode=1});
