'use strict';
/* K48.3 — no network, no real company data, real K47 Store on isolated synthetic memory. */
const assert=require('node:assert/strict');
const {boot,newSeed,record,bank}=require('../.k46-tests/store_fixture.cjs');
const A='SYN-K30-BILL-A',B='SYN-K30-BILL-B';
const AR_A=A+'-AR',AR_B=B+'-AR';
const EMP='SYN-K30-EMPLOYEE';
const get=(s,k,id)=>s[k].find(x=>x.id===id);
const debitBalance=(s)=>get(s,'banks',bank).balance;
function receipt(ar,amount,key,fee=0){
  return {receivableId:ar,date:'2026-10-20',cashAmount:amount,fee,feePayer:'company',
    bankId:bank,paymentMethod:'銀行轉帳',idempotencyKey:key};
}
function retention(ar,amount,key,fee=0){
  return {receivableId:ar,date:'2026-10-20',amount,fee,feePayer:'company',bankId:bank,
    paymentMethod:'銀行轉帳',idempotencyKey:key};
}
async function guardedReject(c,method,arg,description){
 const before=c.state(),count=c.commits.length;
 await assert.rejects(c.call(method,arg),description);
 assert.deepEqual(c.state(),before,description+' must not change accounting');
 assert.equal(c.commits.length,count,'failed write must not commit');
}
async function commissionUnlockAndPay(){
 const seed=newSeed();
 seed.settings.defaultTax=5;
 seed.commissions.push({id:'SYN-K48-3-COM',date:'2026-10-12',employee:EMP,employeeName:EMP,
   project:'SYN-K30-PROJECT-A',sourceType:'billing',sourceId:A,billingId:A,
   untaxedAmount:14000,rate:50,commission:7000,status:'已列入薪資'});
 seed.attendance.push({id:'SYN-K48-3-WORK',date:'2026-10-12',employee:EMP,employeeName:EMP,
   project:'SYN-K30-PROJECT-A',workMode:'daily',days:1,dailyRate:2000,amount:2000});
 seed.payroll.push({id:'SYN-K48-3-PAYROLL',employee:EMP,employeeName:EMP,month:'2026-10',
   baseSalary:2000,commission:7000,total:9000,status:'未付款'});
 const c=await boot(seed),start=c.state();
 const originalBank=debitBalance(start);
 const pool=()=>record(c.call('commissionReleasePool')).filter(row=>row.commissionId==='SYN-K48-3-COM');
 assert.equal(pool().length,1);
 assert.equal(pool()[0].amount,7000,'undisputed 14000 x 50% equals 7000');
 assert.equal(pool()[0].unlocked,false,'40k partial collection must not release commission');
 const allocationKey=pool()[0].allocationKey;
 let plan=record(c.call('salaryPaymentPlan','SYN-K48-3-PAYROLL',[allocationKey]));
 assert.equal(plan.selectedCommission,0,'locked amount never selectable');
 assert.equal(plan.allowed,false,'locked selection must fail closed');
 assert.deepEqual(c.state(),start,'initial reports are read-only');
 await guardedReject(c,'addSalaryPayment',{payrollId:'SYN-K48-3-PAYROLL',date:'2026-10-20',
   bankId:bank,amount:9000,fee:0,feePayer:'company',
   commissionSelectionKeys:[allocationKey],idempotencyKey:'SYN-K48-3-PREMATURE'},'premature commission');
 const collect=receipt(AR_A,60000,'SYN-K48-3-FULL-COLLECT',10);
 const money=await c.call('addReceipt',collect);
 assert.equal(money.cashAmount,60000);
 assert.equal(debitBalance(c.state())-originalBank,59990,'bank receives cash less fee');
 assert.equal(pool()[0].unlocked,true,'full collection unlocks commission');
 plan=record(c.call('salaryPaymentPlan','SYN-K48-3-PAYROLL',[allocationKey]));
 assert.equal(plan.allowed,true,'unlocked commission selection is now eligible');
 assert.equal(plan.selectedCommission,7000);
 assert.equal(plan.baseOutstanding,2000);
 assert.equal(plan.selectedPayable,9000);
 const salaryArg={payrollId:'SYN-K48-3-PAYROLL',date:'2026-10-20',bankId:bank,
   amount:9000,fee:15,feePayer:'company',
   commissionSelectionKeys:[allocationKey],idempotencyKey:'SYN-K48-3-SALARY'};
 const salary=await c.call('addSalaryPayment',salaryArg);
 assert.equal(salary.baseAmount,2000);
 assert.equal(salary.commissionAmount,7000);
 assert.equal(salary.actualDebit,9015);
 assert.equal(debitBalance(c.state())-originalBank,59990-9015,'salary debit includes fee');
 assert.equal(pool()[0].settled,true,'commission is marked paid exactly once');
 const settled=c.state(), count=c.commits.length;
 const again=await c.call('addSalaryPayment',salaryArg);
 assert.equal(again.id,salary.id);
 assert.equal(c.commits.length,count);
 assert.deepEqual(c.state(),settled,'salary retry cannot duplicate banking');
 const againReceipt=await c.call('addReceipt',collect);
 assert.equal(againReceipt.id,money.id);
 assert.deepEqual(c.state(),settled,'receipt retry cannot duplicate banking');
 await guardedReject(c,'addSalaryPayment',{...salaryArg,idempotencyKey:'SYN-K48-3-DOUBLE'},'double commission');
 await guardedReject(c,'addReceipt',receipt(AR_A,1,'SYN-K48-3-OVER'), 'overcollection');
 assert.equal(c.state().bankTransactions.filter(x=>x.sourceId===salary.id).length,1);
 assert.equal(c.state().bankTransactions.filter(x=>x.sourceId===money.id).length,1);
 const reload=await boot(c.state());
 assert.deepEqual(reload.state(),c.state());
 assert.deepEqual([...c.prohibited,...reload.prohibited],[]);
 return {commission:7000,priorCollected:40000,collectionToUnlock:60000,salaryBase:2000,
   salaryDebit:9015,bankNetChange:59990-9015};
}
async function allowanceCollectionsAndRetention(){
 const seed=newSeed();seed.settings.defaultTax=5;
 const c=await boot(seed);
 const ids=[A,B],context=c.call('externalBillingContext',ids);
 const input={sourceIds:ids,targetBillingId:A,documentDate:'2026-10-20',status:'active',
   confirmed:true,detailMode:'unified',unified:{taxMode:'未稅',
     reason:'synthetic K48.3 adjusted billing',
     lines:context.sources.flatMap(x=>x.document.originalLines.map(l=>({
       house:l.house,item:l.item,unit:l.unit,qty:l.qty,price:l.price})))},
   note:'SYN-K48.3 customer-facing',expectedSnapshot:context.snapshot,
   idempotencyKey:'SYN-K48-3-MERGED'};
 const document=await c.call('saveExternalBillingDocument',input);
 const request={scope:'external-document',externalDocumentId:document.id,date:'2026-10-20',
   reason:'SYN-K48.3 negotiated price',reference:'SYN-K48.3 signed approval',
   allocations:[
    {billingId:A,reductions:{untaxed:10000,tax:500,grossTotal:10500,retention:500,receivable:10000}},
    {billingId:B,reductions:{untaxed:8000,tax:400,grossTotal:8400,retention:400,receivable:8000}}],
   approvedGrossReduction:18900,invoiceEvidence:[],confirmed:true,
   idempotencyKey:'SYN-K48-3-ALLOWANCE'};
 const preview=record(c.call('billingAllowancePreview',request));
 assert.equal(preview.allowed,true,'verified 5% original can post');
 const allowance=await c.call('postBillingAllowance',{...request,expectedSnapshot:preview.snapshot});
 const amountA=record(c.call('receivableFinancialState',AR_A));
 const amountB=record(c.call('receivableFinancialState',AR_B));
 assert.equal(amountA.effective.receivable,90000);
 assert.equal(amountB.effective.receivable,72000);
 assert.equal(amountA.effective.retention,4500);
 assert.equal(amountB.effective.retention,3600);
 const startBank=debitBalance(c.state());
 // Billing A already has 40,000 received. B has 1,000 retention recorded separately.
 const collected=receipt(AR_A,50000,'SYN-K48-3-AR-A',10);
 await c.call('addReceipt',collected);
 assert.equal(debitBalance(c.state())-startBank,49990);
 await guardedReject(c,'addReceipt',receipt(AR_A,1,'SYN-K48-3-AR-OVER'),'adjusted AR cannot overcollect');
 const rA=retention(AR_A,4500,'SYN-K48-3-RET-A');
 await c.call('addRetentionReceipt',rA);
 const rB=retention(AR_B,2600,'SYN-K48-3-RET-B');
 await c.call('addRetentionReceipt',rB);
 assert.equal(debitBalance(c.state())-startBank,49990+4500+2600);
 await guardedReject(c,'addRetentionReceipt',retention(AR_A,1,'SYN-K48-3-RET-A-OVER'),'adjusted retention cap');
 await guardedReject(c,'addRetentionReceipt',retention(AR_B,1,'SYN-K48-3-RET-B-OVER'),'existing old retention plus new payment capped');
 const beforeRetry=c.state();
 const rep1=await c.call('addReceipt',collected),rep2=await c.call('addRetentionReceipt',rA);
 assert(rep1.id&&rep2.id);
 assert.deepEqual(c.state(),beforeRetry,'all retries must retain identical balances');
 assert.deepEqual(c.state().billings.filter(x=>[A,B].includes(x.id)).map(x=>[x.id,x.preTaxAmount]),
   [[A,100000],[B,80000]],'original source billing stays unmodified');
 const reloaded=await boot(c.state());
 assert.deepEqual(reloaded.state(),c.state(),'post-allowance payment records persist');
 assert.deepEqual([...c.prohibited,...reloaded.prohibited],[]);
 return {adjustedReceivable:[90000,72000],adjustedRetention:[4500,3600],
   newlyReceived:50000,newRetention:[4500,2600],bankNetChange:57090,
   originalBillingUnchanged:true};
}
(async()=>{
 const commission=await commissionUnlockAndPay();
 const allowance=await allowanceCollectionsAndRetention();
 console.log(JSON.stringify({result:'PASS',commission,allowance,productionWrites:0}));
})().catch(error=>{console.error(error);process.exitCode=1;});
