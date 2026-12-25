'use strict';
// Two source months, one project transfer in December. No persistent storage.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {newSeed,boot,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const employee='SYN-E',project='SYN-P',rows=[['2026-10',2000,600],['2026-11',1800,300]];
function seed(){
  const s=newSeed();
  for(const k in s)if(Array.isArray(s[k])&&k!=='banks')s[k]=[];
  s.meta={};s.banks=s.banks.filter(b=>b.id===bank);
  s.employees=[{id:employee,name:'合成員工'}];s.projects=[{id:project,name:'合成案場'}];
  for(const [month,baseSalary,commission] of rows){
    const date=month+'-15',amount=commission*10,billingId='INV-'+month,receivableId='AR-'+month;
    s.attendance.push({id:'D-'+month,employee,project,date,days:1,dailyRate:baseSalary,amount:baseSalary});
    s.payroll.push({id:'W-'+month,employee,month,baseSalary,commission,total:baseSalary+commission,status:'未付款'});
    s.billings.push({id:billingId,number:billingId,date,project,amount,total:amount,receivableId});
    s.receivables.push({id:receivableId,billingId,project,amount,received:amount});
    s.commissions.push({id:'C-'+month,employee,project,date,sourceType:'billing',billingId,untaxedAmount:amount,
      rate:10,commission,status:'已列入薪資'});
  }
  return s;
}
const undo='deleteProjectCommissionSettlement';
function whole(c){
  c.allocationVersion=1;
  delete c.selectionKeys;
  delete c.requestedSelectionKeys;
  for(const a of c.allocations)delete a.allocationKey;
}
async function run(){
  const base=await boot(seed()),preview=base.call('projectCommissionSettlementPreview',employee,project);
  const request={employeeId:employee,projectId:project,selectionKeys:preview.selectionKeys,amount:900,
    bankId:bank,date:'2026-12-03',fee:15,feePayer:'recipient',idempotencyKey:'SYN-ALL'};
  const {id}=await base.call('addProjectCommissionSettlement',request);
  const paid=base.commits.at(-1);
  assert.deepEqual(paid.payroll.map(x=>x.paidAmount),[600,300]);
  assert.equal(paid.banks[0].balance,19100);
  assert.deepEqual(base.prohibited,[]);
  const lost=c=>{c.allocations=c.allocations.filter(a=>a.month!=='2026-11')};
  if(process.argv.includes('--baseline')){
    const s=record(paid);lost(s.commissionSettlements[0]);
    const h=await boot(s);await h.call(undo,id);
    const reloaded=await boot(h.commits.at(-1)),after=reloaded.state();
    assert.deepEqual([after.banks[0].balance,after.bankTransactions.length,...after.payroll.map(p=>p.paidAmount)],[20000,0,0,300]);
    assert.deepEqual(h.prohibited.concat(reloaded.prohibited),[]);
    console.log('REPRODUCED missing November allocation refunded 900, leaving 300 paid on November payroll');
    return;
  }
  const defects={
    lost, empty:c=>c.allocations=[], absent:c=>delete c.allocations,
    wrongMonth:c=>c.allocations[0].month='2026-09',
    changedSource:c=>c.allocations[0].commissionId=c.allocations[1].commissionId,
    redistributed:c=>{c.allocations[0].amount--;c.allocations[1].amount++},
    duplicate:c=>c.allocations[1]={...c.allocations[0]},
    selection:c=>c.selectionKeys.pop(), sourceList:c=>c.sourceCommissionIds.pop(),
    foreignMonth:(c,t,s)=>s.payroll.push({...s.payroll[0],id:'W-OTHER',month:'2026-09',paymentTransactionId:t.id}),
    foreignEmployee:(c,t,s)=>s.payroll.push({...s.payroll[0],id:'W-OTHER',employee:'OTHER',paymentTransactionId:t.id}),
    alias:(c,t,s)=>s.payroll[0].employeeId='OTHER',
    secondSummary:(c,t,s)=>s.payroll.push({...s.payroll[0],id:'W-COPY',paymentTransactionId:t.id}),
    noWagesLost:(c,t,s)=>{s.payroll=[];lost(c)},
    noWagesFee:(c,t,s)=>{s.payroll=[];delete t.fee},
    missingFee:(c,t)=>delete t.fee, wrongFee:(c,t)=>t.fee++,
    missingPrincipal:(c,t)=>delete t.salaryAmount, wrongNet:(c,t)=>t.employeeNetAmount--,
    wrongDebit:(c,t)=>t.amount++, duplicateDebit:(c,t,s)=>s.bankTransactions.push({...t}),
    oldForeign:(c,t)=>{whole(c);t.payrollId='OTHER'},
    oldFraction:c=>{whole(c);c.allocations[0].amount+=0.25},
    oldLost:c=>{whole(c);lost(c)},oldMonth:c=>{whole(c);c.allocations[0].month='2026-09'}
  };
  for(const [name,change] of Object.entries(defects)){
    const s=record(paid);change(s.commissionSettlements[0],s.bankTransactions[0],s);
    const h=await boot(s),before=h.state();
    await assert.rejects(h.call(undo,id),/核對|不符|不一致|不唯一/,name);
    assert.deepEqual(h.state(),before,name);
    assert.equal(h.commits.length,0,name);
    assert.deepEqual(h.prohibited,[],name);
  }
  for(const mode of ['complete','whole','without-payroll']){
    const s=record(paid);
    if(mode==='whole')whole(s.commissionSettlements[0]);
    if(mode==='without-payroll')s.payroll=[];
    const h=await boot(s),before=h.state();
    h.fail(true);
    await assert.rejects(h.call(undo,id),/Simulated storage failure/);
    assert.deepEqual(h.state(),before);assert.equal(h.commits.length,0);
    h.fail(false);await h.call(undo,id);
    assert.equal(h.commits.length,1);
    const reloaded=await boot(h.commits[0]),after=reloaded.state();
    assert.deepEqual([after.banks[0].balance,after.banks[0].expense,after.bankTransactions.length,after.commissionSettlements.length],[20000,0,0,0]);
    assert.deepEqual(after.payroll.map(p=>p.paidAmount),mode==='without-payroll'?[]:[0,0]);
    assert.ok(after.payroll.every(p=>!p.paymentTransactionId));
    assert.deepEqual(h.prohibited.concat(reloaded.prohibited),[]);
  }
  console.log('PASS '+Object.keys(defects).length+' commission conflicts with zero commits, three valid reversals, rollback and reload');
}
run().catch(e=>{console.error(e);process.exitCode=1});
