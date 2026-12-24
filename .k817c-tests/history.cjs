'use strict';
// Replay the public synthetic K28 payroll examples in memory. No user snapshots.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {boot}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const conflicts=['cross-employee-unpaid-key','cross-month-unpaid-key','cross-paid-key','duplicate-selection'];
const controls=['unpaid','partial','full','mixed-employees','legacy-payment','legacy-bank','partial-summary'];
const fixture=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',
  "import json,sys;sys.path.insert(0,'.p41-k28-tests');from k28_fixture import fixture;"+
  "print(json.dumps({key:fixture(key) for key in sys.argv[1:]}))",...conflicts,...controls],{encoding:'utf8'}));
const month='2026-04',employee='SYN-K28-EMP-A',add='addSalaryPayment',undo='deleteSalaryPayment';
const group=(h,worker=employee,period=month)=>h.call('monthlyPayrollGroups',period)
  .find(g=>g.employeeId===worker&&g.month===period);
const plan=(h,g)=>h.call('salaryPaymentPlan',g.key,[]);
const payB=(h,key)=>({payrollId:group(h).primaryPayrollId,bankId:h.state().banks[0].id,amount:2400,
  date:'2026-05-05',fee:0,feePayer:'company',commissionSelectionKeys:[key],idempotencyKey:'SYN-B'});
let rejected=0;
async function blocked(h,method,value){
  const saved=h.state(),count=h.commits.length;
  await assert.rejects(async()=>h.call(method,value),/核對/);
  assert.deepEqual(h.state(),saved);assert.equal(h.commits.length,count);
  assert.deepEqual(h.prohibited,[]);rejected++;
}
function healthy(h,paid,offer,eligible=true){
  const g=group(h),p=plan(h,g);
  assert.ok(!g.paymentEvidenceIssue&&!g.paymentReview);
  assert.deepEqual([g.paid,g.outstanding,p.allowed,p.currentPayable],[paid,6000-paid,eligible,offer]);
  assert.deepEqual(h.prohibited,[]);
  return p;
}
async function historical(){
  let key;
  for(const name of controls){
    const h=await boot(fixture[name]),before=h.state();
    const legacy=name.startsWith('legacy-'),paid=name==='unpaid'?0:name==='full'?6000:3600;
    const p=healthy(h,paid,legacy?0:6000-paid,!legacy);
    if(name==='partial'){
      assert.deepEqual(Array.from(p.available,r=>r.house),['SYN-K28-HOUSE-B']);
      key=p.available[0].allocationKey;
    }
    if(name==='mixed-employees')assert.equal(plan(h,group(h,'SYN-K28-EMP-B')).currentPayable,800);
    if(legacy)assert.ok(p.blockers.some(b=>b.code==='LEGACY_PAYMENT_BREAKDOWN'));
    assert.deepEqual(h.state(),before);assert.equal(h.commits.length,0);
  }
  assert.ok(key);return key;
}
async function conflictingClaims(key){
  for(const name of conflicts){
    const h=await boot(fixture[name]),before=h.state();
    // Include the owner whose *unpaid* share was claimed by another group.
    for(const payment of before.salaryPayments){
      const g=group(h,payment.employee,payment.month),p=plan(h,g);
      assert.ok(g.paymentEvidenceIssue&&g.paymentReview,name+' '+g.key);
      assert.deepEqual([g.paid,g.outstanding,p.allowed,p.currentPayable],[null,null,false,0],name);
      await blocked(h,undo,payment.id);
    }
    await blocked(h,add,payB(h,key));
    assert.deepEqual(h.state(),before);assert.equal(h.commits.length,0);
  }
}
async function siblings(key){
  const original=fixture['partial-summary'],h=await boot(original),first=original.salaryPayments[0];
  // A previously paid month has an additional open payroll record. A May
  // payment on that record finishes April without rewriting the earlier one.
  const p=healthy(h,3600,2400);
  assert.notEqual(p.payrollId,first.payrollId);
  const second=await h.call(add,payB(h,key)),complete=h.state();
  assert.equal(h.commits.length,1);assert.deepEqual(h.prohibited,[]);
  assert.equal(complete.banks[0].balance,94063);
  const previous=s=>s.payroll.find(row=>row.id===first.payrollId);
  assert.deepEqual(previous(complete),previous(original));
  const x=await boot(complete);
  healthy(x,6000,0);
  await blocked(x,undo,first.id); // Would strand the other summary at 6,000.
  await x.call(undo,second.id);
  assert.equal(x.commits.length,1);healthy(x,3600,2400);
  const restored=x.state();
  assert.equal(restored.banks[0].balance,96463);
  assert.deepEqual(restored.salaryPayments,original.salaryPayments);
  assert.deepEqual(restored.bankTransactions,original.bankTransactions);
  assert.deepEqual(previous(restored),previous(original));
  const sibling=restored.payroll.find(r=>r.id===p.payrollId);
  assert.equal(sibling.paymentTransactionId,first.bankTransactionId);
  const fresh=await boot(restored);
  await blocked(fresh,undo,first.id); // Would leave a pointer to the removed debit.
  healthy(fresh,3600,2400);
}
(async()=>{
  const key=await historical();
  await conflictingClaims(key);
  await siblings(key);
  console.log('PASS',controls.length,'historical payroll controls,',conflicts.length,
    'conflicting claims, safe cross-month reversal,',rejected,'rejections without changes');
})().catch(error=>{console.error(error.stack);process.exitCode=1});
