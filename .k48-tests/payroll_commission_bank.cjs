'use strict';
/* K48.2 payroll and commission lock: synthetic offline-only Store. */
const assert=require('node:assert/strict');
const {boot,newSeed,record,bank}=require('../.k46-tests/store_fixture.cjs');
const get=(s,k,id)=>s[k].find(x=>x.id===id);
async function run(){
  const seed=newSeed(),employee=seed.employees.find(x=>x.status!=='停用'),month='2026-12',date='2026-12-05';
  assert(employee,'synthetic employee required');
  const emp=employee.id;
  seed.attendance.push({id:'SYN-K48-ATTEND',date,employee:emp,employeeName:employee.name,
    project:'SYN-K30-PROJECT-A',days:1,dailyRate:2000,workMode:'daily',amount:2000});
  seed.commissions.push({id:'SYN-K48-COMMISSION',date,employee:emp,employeeName:employee.name,
    project:'SYN-K30-PROJECT-A',sourceType:'billing',sourceId:'SYN-K30-BILL-A',billingId:'SYN-K30-BILL-A',
    untaxedAmount:14000,rate:50,commission:7000,status:'已列入薪資'});
  seed.payroll.push({id:'SYN-K48-PAYROLL',month,employee:emp,employeeName:employee.name,
    total:9000,baseSalary:2000,commission:7000,status:'未付款'});
  const c=await boot(seed),opening=c.state(),bankBefore=get(opening,'banks',bank).balance;
  const pool=record(c.call('commissionReleasePool')).filter(x=>x.commissionId==='SYN-K48-COMMISSION');
  assert.equal(pool.reduce((sum,x)=>sum+x.amount,0),7000,'50% of 14000 is exactly 7000');
  assert(pool.every(x=>!x.settled),'commission starts unsettled');
  const key=pool[0]?.allocationKey;
  const payrollGroups=record(c.call('monthlyPayrollGroups'));
  const group=payrollGroups.find(x=>x.employeeId===emp&&x.month===month);
  assert(group,'monthly payroll group exists');
  const proposal=record(c.call('salaryPaymentPlan','SYN-K48-PAYROLL',[]));
  const selected=record(c.call('salaryPaymentPlan','SYN-K48-PAYROLL',key?[key]:[]));
  assert.equal(proposal.nonCommissionTotal,2000,'one day wages are 2000');
  assert.equal(proposal.allowed,true,'synthetic source evidence is consistent');
  assert.equal(proposal.baseOutstanding,2000,'base wages can be paid without commission');
  // No commission payout before documented receipt unlock.
  if(pool.some(x=>!x.unlocked)) {
    assert.equal(selected.selectedCommission,0,'locked commission cannot be paid by selection');
    assert.equal(selected.allowed,false,'locked commission selection must fail closed');
  }
  assert.deepEqual(c.state(),opening,'all previews are read-only');
  const paymentArg={payrollId:'SYN-K48-PAYROLL',bankId:bank,date,amount:2000,fee:15,feePayer:'company',
    commissionSelectionKeys:[],idempotencyKey:'SYN-K48-SALARY-PAY'};
  const payment=await c.call('addSalaryPayment',paymentArg);
  const after=c.state();
  assert.equal(payment.baseAmount,2000);
  assert.equal(payment.commissionAmount,0);
  assert.equal(get(after,'banks',bank).balance,bankBefore-2015,'bank debits wage plus fee');
  assert(after.bankTransactions.some(x=>x.sourceId===payment.id),'salary has linked bank transaction');
  const retry=await c.call('addSalaryPayment',paymentArg);
  assert.equal(retry.id,payment.id,'salary replay uses same ID');
  assert.deepEqual(c.state(),after,'salary retry never duplicates bank charge');
  const lockedAfter=record(c.call('salaryPaymentPlan','SYN-K48-PAYROLL',[]));
  assert.equal(lockedAfter.baseOutstanding,0,'paid daily salary cannot be repaid');
  for(const key of ['billings','receivables','invoices','receipts','retentionReceipts','payments','materials','inventoryReceipts']){
    assert.deepEqual(after[key],opening[key],key+' unchanged by salary banking');
  }
  const reloaded=await boot(after);
  assert.deepEqual(reloaded.state(),after,'salary bank ledger retains its snapshot');
  assert.deepEqual([...c.prohibited,...reloaded.prohibited],[],'no external writer used');
  console.log(JSON.stringify({result:'PASS',wage:2000,commission:7000,bankDebit:2015,
    commissionUnlocked:pool.every(x=>x.unlocked),commissionPaid:0,actualProductionWrites:0}));
}
run().catch(e=>{console.error(e);process.exitCode=1;});
