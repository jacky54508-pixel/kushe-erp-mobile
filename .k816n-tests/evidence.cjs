'use strict';
// Damage copies of one synthetic ledger. Neither failed writer may queue a commit.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,bank}=require('../.k46-tests/store_fixture.cjs');
const {browserSeed}=require('./payroll.cjs');

async function run(){
  const original=await browserSeed(),start=await boot(original);
  const id=original.payroll[0].id, month=original.payroll[0].month;
  const view=h=>h.call('salaryPaymentPlan',id);
  const b=view(start).available.find(r=>r.house==='B').allocationKey;
  const preview=h=>h.call('projectCommissionSettlementPreview','E','P',[b]);
  const common={bankId:bank,date:'2026-12-07',fee:0,feePayer:'company'};
  const salary={...common,payrollId:id,amount:2000,idempotencyKey:'wage'};
  const project={...common,employeeId:'E',projectId:'P',selectionKeys:[b],idempotencyKey:'settleB'};
  async function reject(h,...args){
    const before=h.state(),count=h.commits.length;
    await assert.rejects(async()=>h.call(...args),e=>e.name==='Error' && /核對|付款|結算|來源|未付|銀行|尚未收清/.test(e.message));
    assert.equal(h.commits.length,count);
    assert.deepEqual(h.state(),before);
    assert.deepEqual(h.prohibited,[]);
  }
  assert.equal(view(start).currentPayable,2300);
  assert.equal(preview(start).allowed,true);
  const mutations={
    lostLedger:s=>s.bankTransactions=[],
    lostSettlement:s=>s.commissionSettlements=[],
    duplicateDebit:s=>s.bankTransactions.push({...s.bankTransactions[0],id:'OTHER'}),
    duplicateSettlement:s=>s.commissionSettlements.push({...s.commissionSettlements[0],id:'SECOND'}),
    shared:s=>s.payments.push({id:'OTHER',bankTransactionId:s.bankTransactions[0].id}),
    wrongParent:(s,t)=>t.sourceId='OTHER',
    wrongType:(s,t)=>t.sourceType='salary_payment',
    wrongAlias:(s,t)=>t.commissionSettlementId='OTHER',
    wrongDay:(s,t)=>t.date='2026-12-04',
    wrongSide:(s,t)=>t.direction='in',
    wrongBank:(s,t)=>t.bankAccountId='OTHER',
    wrongAmount:(s,t)=>t.amount=600,
    wrongPrincipal:(s,t)=>t.salaryAmount=615,
    wrongFee:(s,t)=>t.fee=0,
    wrongPayer:(s,t)=>t.feePayer='recipient',
    wrongWorker:(s,t)=>t.employee='OTHER',
    otherWorkerAlias:(s,t)=>t.employeeId='OTHER',
    wrongProject:(s,t)=>t.project='OTHER',
    otherProjectAlias:(s,t)=>t.projectId='OTHER',
    otherPayroll:(s,t)=>t.payrollId='OTHER',
    otherSource:(s,t,r)=>r.sourceCommissionIds=['OTHER'],
    otherKeys:(s,t,r)=>r.selectionKeys=[b],
    oldUnallocated:(s,t,r)=>delete r.allocationVersion,
    missingAllocation:(s,t,r)=>r.allocations=[],
    repeatedAllocation:(s,t,r)=>r.allocations.push({...r.allocations[0]}),
    wrongMonth:(s,t,r,a)=>a.month='2026-10',
    wrongShare:(s,t,r,a)=>a.amount=500,
    wrongHouse:(s,t,r,a)=>a.house='B',
    wrongKey:(s,t,r,a)=>a.allocationKey=b,
    wrongOwner:(s,t,r,a)=>s.commissions.find(c=>c.id===a.commissionId).employee='OTHER',
    copiedSource:(s,t,r,a)=>s.commissions.push({...s.commissions.find(c=>c.id===a.commissionId),id:'REPEAT'}),
    wrongLogOwner:(s,t,r,a)=>s.dailyLogs.find(l=>l.id===s.commissions.find(c=>c.id===a.commissionId).sourceId).employee='OTHER',
    wrongPayrollEmployee:s=>s.payroll[0].employeeId='OTHER',
    danglingMirror:s=>s.payroll[0].paymentTransactionId='MISSING'
  };
  for(const [label,mutate] of Object.entries(mutations)){
    const s=structuredClone(original),r=s.commissionSettlements[0];
    mutate(s,s.bankTransactions[0],r,r.allocations[0]);
    const h=await boot(s);
    assert.equal(view(h).currentPayable,0,label);
    assert.equal(view(h).allowed,false,label);
    assert.equal(preview(h).allowed,false,label);
    await reject(h,'addSalaryPayment',salary);
    await reject(h,'addProjectCommissionSettlement',project);
    if(/Worker|ProjectAlias|wrongProject|wrongParent/.test(label))await reject(h,'deleteProjectCommissionSettlement',r.id);
  }
  // Only the exact statement entry is a mirror. A different historical debit
  // of the same amount still has no trustworthy base/commission split.
  const hist=structuredClone(original);
  hist.bankTransactions.push({...common,id:'OLD',employee:'E',month,type:'支出',direction:'out',
    payrollId:id,sourceType:'payroll',sourceId:id,amount:600,salaryAmount:600,actualDebit:600});
  hist.banks[0].balance-=600;hist.banks[0].expense+=600;
  const old=await boot(hist);
  assert.equal(view(old).recordedPaid,1200);
  assert.equal(view(old).legacyPaymentCount,1);
  assert.ok(view(old).blockers.some(row=>row.code==='LEGACY_PAYMENT_BREAKDOWN'));
  assert.ok(preview(old).blockers.some(row=>row.code==='REGULAR_PAYROLL_ALREADY_PAID'));
  await reject(old,'addSalaryPayment',salary);
  await reject(old,'addProjectCommissionSettlement',project);

  // A second payment clears the single summary pointer. Removing the details
  // of the first settlement must not turn its already-paid share back on.
  await start.call('addSalaryPayment',salary);
  const partial=start.state(),r=partial.commissionSettlements[0],key=r.selectionKeys[0];
  assert.equal(partial.payroll[0].paymentTransactionId,'');
  r.allocations=[];
  for(const keepIds of [true,false]){
    if(!keepIds)r.sourceCommissionIds=[];
    const broken=await boot(partial);
    assert.equal(view(broken).allowed,false);
    await reject(broken,'addSalaryPayment',{...salary,amount:600,commissionSelectionKeys:[key],idempotencyKey:'repeatA'});
  }
  // Lose the older settlement while both bank debits and the paid summary remain.
  const two=await boot(original);
  await two.call('addProjectCommissionSettlement',project);
  const missing=two.state();
  assert.equal(missing.payroll[0].paidAmount,900);
  assert.equal(missing.payroll[0].paymentTransactionId,'');
  missing.commissionSettlements.pop();
  const orphan=await boot(missing);
  assert.equal(view(orphan).currentPayable,0);
  assert.equal(orphan.call('projectCommissionSettlementPreview','E','P',[key]).allowed,false);
  await reject(orphan,'addProjectCommissionSettlement',{...project,selectionKeys:[key],idempotencyKey:'repeatA'});
  await reject(orphan,'addSalaryPayment',{...salary,amount:2600,commissionSelectionKeys:[key]});

  // A receipt not yet collected must not release B together with the wages.
  const unpaid=structuredClone(original);
  unpaid.receivables.find(row=>row.id==='AR2').received=0;
  const locked=await boot(unpaid);
  assert.equal(view(locked).currentPayable,2000);
  assert.ok(preview(locked).blockers.some(row=>row.code==='RECEIPT_NOT_UNLOCKED'));
  await reject(locked,'addProjectCommissionSettlement',project);
  await locked.call('addSalaryPayment',salary);
  assert.equal(view(locked).currentPayable,0);
  assert.deepEqual(locked.prohibited,[]);
  console.log('PASS',Object.keys(mutations).length,'conflicting records, independent legacy debit, lost allocations and unreleased B');
}
run().catch(error=>{console.error(error);process.exitCode=1});
