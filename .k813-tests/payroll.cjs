'use strict';
// Exercise the public Store against a fabricated payroll, attendance and settled bill.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,newSeed,bank,source}=require('../.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
if (baseline) assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),
  'f995cf770a1bf99e13e626bfd964826f36b5902c4159a41787a1ad230f25dfd6');
const employee='SYN-WORKER',project='SYN-SITE',payrollId='SYN-WAGE',date='2026-09-21',month=date.slice(0,7);
function seed() {
  const s=newSeed();
  s.employees.push({id:employee,name:'合成員工'});
  s.projects.push({id:project,name:'合成案場'});
  s.attendance.push({id:'SYN-DAY',employee,project,date,days:1,dailyRate:2000,amount:2000});
  s.payroll.push({id:payrollId,employee,month,baseSalary:2000,total:2600,commission:600,status:'未付款'});
  s.billings.push({id:'SYN-INV',number:'SYN-001',project,total:6000,receivableId:'SYN-AR'});
  s.receivables.push({id:'SYN-AR',billingId:'SYN-INV',amount:6000,received:6000});
  s.commissions.push({id:'SYN-COM',employee,project,date,untaxedAmount:6000,rate:10,commission:600,
    sourceType:'billing',billingId:'SYN-INV',status:'已列入薪資'});
  return s;
}
const balance=h=>h.state().banks.find(r=>r.id===bank).balance;
const inputs=[
  ['addSalaryPayment','deleteSalaryPayment','salaryPayments',{payrollId,amount:600}],
  ['addProjectCommissionSettlement','deleteProjectCommissionSettlement','commissionSettlements',
    {employeeId:employee,projectId:project,selectionKeys:['SYN-COM']}]
];
const args={date,bankId:bank,fee:15,feePayer:'company',idempotencyKey:'SYN-DEBIT'};
async function blocked(h, method, ...values) {
  const before=h.state(), commits=h.commits.length;
  await assert.rejects(async()=>h.call(method,...values), e=>!!e.message&&!['TypeError','ReferenceError','SyntaxError'].includes(e.name),method);
  assert.equal(h.commits.length,commits);
  assert.deepEqual(h.state(),before);
  assert.deepEqual(h.prohibited,[]);
}
function evidence(h, payment, expense, net) {
  const s=h.state(), b=s.banks.find(r=>r.id===bank);
  assert.equal(b.expense,expense);
  assert.equal(b.balance,20000-expense);
  const tx=s.bankTransactions.filter(t=>t.bankId===bank);
  assert.equal(tx.length,payment?1:0);
  if(payment) {
    assert.equal(payment.bankTransactionId,tx[0].id);
    assert.equal(payment.id,tx[0].sourceId);
    assert.equal(tx[0].employeeNetAmount,net);
    assert.equal(tx[0].amount,expense);
    assert.equal(tx[0].actualDebit,expense);
    assert.equal(payment.actualDebit,expense);
  }
  assert.deepEqual(h.prohibited,[]);
}
async function legacyEdits(snapshot, made) {
  for(const mode of ['missing','wrong','valid']){
    const s=structuredClone(snapshot), p=s.salaryPayments.find(r=>r.id===made.id);
    for(const key of ['paymentAllocationVersion','baseAmount','commissionAmount','commissionSelectionKeys','requestFingerprint'])delete p[key];
    const tx=s.bankTransactions.find(t=>t.id===made.bankTransactionId);
    if(mode==='missing')s.bankTransactions=s.bankTransactions.filter(t=>t!==tx);
    if(mode==='wrong')tx.sourceType='receipt';
    const h=await boot(s), edit=['updateSalaryPayment',p.id,{amount:500,bankId:bank}];
    if(mode==='valid'){
      const changed=await h.call(...edit);
      evidence(h,changed,515,500);
      await h.call('deleteSalaryPayment',p.id);
      evidence(h,null,0);
    }else if(baseline){
      await h.call(...edit);
      assert.equal(balance(h),mode==='missing'?18870:19485);
      if(mode==='wrong')assert.equal(h.state().bankTransactions.find(t=>t.id===tx.id).sourceType,'salary_payment');
    }else await blocked(h,...edit);
  }
}
async function check(add,del,rows,extra) {
  const salary=rows==='salaryPayments', data={...args,...extra};
  let h=await boot(seed());
  const [made,retry]=await Promise.all([h.call(add,data),h.call(add,data)]);
  assert.equal(made.id,retry.id);
  assert.equal(h.commits.length,1);
  evidence(h,made,615,600);
  const snapshot=h.commits[0];
  if(salary){
    await blocked(h,'updateSalaryPayment',made.id,{bankId:bank,amount:500});
    await legacyEdits(snapshot,made);
  }
  if(!baseline&&salary){
    for(const patch of [{employee:'SYN-OTHER'},{employeeId:'SYN-OTHER'},{month:'2027-01'}]){
      const s=structuredClone(snapshot);
      Object.assign(s.bankTransactions.find(t=>t.id===made.bankTransactionId),patch);
      await blocked(await boot(s),del,made.id);
    }
  }
  if(baseline&&!salary)assert.equal((await h.call(add,{...data,fee:99})).id,made.id);
  else await blocked(h,add,{...data,fee:99});
  for(const [key,value] of Object.entries({sourceId:'SYN-WRONG',sourceType:'receipt',direction:'in',type:'收入',fee:99,actualDebit:645})){
    const s=structuredClone(snapshot);
    s.bankTransactions.find(t=>t.id===made.bankTransactionId)[key]=value;
    const dirty=await boot(s);
    if(baseline&&!(salary&&['sourceType','actualDebit'].includes(key))){
      await dirty.call(del,made.id);
      assert.equal(balance(dirty),20000);
    }else await blocked(dirty,del,made.id);
  }
  h.fail(true);
  await blocked(h,del,made.id);
  h.fail(false);
  await h.call(del,made.id);
  evidence(h,null,0);
  h=await boot(h.commits.at(-1));
  await blocked(h,del,made.id);
  if(baseline){
    const stale=await h.call(add,data);
    assert.notEqual(stale.id,made.id);
    evidence(h,stale,615,600);
    console.log('K81.2D reproduced',rows,'reversal retry 20000 -> 19385');
    return;
  }
  await blocked(h,add,data);
  const fresh=await h.call(add,{...data,idempotencyKey:'SYN-FRESH',feePayer:'recipient'});
  evidence(h,fresh,600,585);
  await h.call(del,fresh.id);
  evidence(h,null,0);
  console.log('PASS',rows,'retries, fees, conflicting bank evidence, rollback, reversal and fresh debit');
}
(async()=>{for(const input of inputs)await check(...input)})().catch(error=>{console.error(error);process.exitCode=1});
