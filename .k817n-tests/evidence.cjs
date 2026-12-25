'use strict';
// Only synthetic snapshots and the isolated public Store. A retry may acknowledge
// a completed posting but must neither repair conflicting evidence nor post again.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {newSeed,boot,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const counts={valid:0,reproduced:0,rejected:0};
async function retry(snapshot,method,input,id,label,valid=false,reproduces=true){
  const h=await boot(snapshot),before=h.state();
  h.fail(true); // even a no-op must never depend on storage
  if(valid || baseline&&reproduces){
    const ack=await h.call(method,input);
    assert.equal(ack.id,id,label);
    counts[valid?'valid':'reproduced']++;
  }else{
    await assert.rejects(h.call(method,input),/請款|案場|保留款|收款|核對|付款|抽成|沖回|收回|銀行|已停止/,label);
    counts.rejected++;
  }
  assert.deepEqual(h.state(),before,label);
  assert.equal(h.commits.length,0,label);
  assert.deepEqual(h.prohibited,[],label);
}
async function retention(){
  const bill='SYN-K30-BILL-C',ar=bill+'-AR',add='addRetentionReceipt';
  const h=await boot(newSeed());
  const request={receivableId:ar,bankId:bank,amount:500,date:'2026-11-30',fee:15,feePayer:'company',
    paymentMethod:'銀行轉帳',idempotencyKey:'SYN-RET',expectedSnapshot:h.call('receivableChequeSnapshot',ar)};
  const item=await h.call(add,request),paid=h.state();
  assert.equal(paid.banks.find(b=>b.id===bank).balance,20485);
  assert.notEqual(request.expectedSnapshot,h.call('receivableChequeSnapshot',ar));
  await retry(paid,add,request,item.id,'original snapshot after successful commit',true);
  const summary=(r,n)=>Object.assign(r,{retentionReceived:n,remainingRetention:2000-n});
  const defects={
    under:(a,b)=>{summary(a,100);summary(b,100)},
    over:(a,b)=>{summary(a,900);summary(b,900)},
    singleAR:a=>summary(a,100),
    singleBill:(a,b)=>summary(b,100),
    orphan:(a,b,s)=>s.billings=s.billings.filter(t=>t!==b),
    lostProject:(a,b,s)=>s.projects=s.projects.filter(p=>p.id!=='SYN-K30-PROJECT-C')
  };
  for(const [name,change] of Object.entries(defects)){
    const s=record(paid);
    change(s.receivables.find(r=>r.id===ar),s.billings.find(b=>b.id===bill),s);
    await retry(s,add,request,item.id,name);
  }
  const mismatch=record(paid);
  mismatch.bankTransactions.find(r=>r.id===item.bankTransactionId).fee++;
  await retry(mismatch,add,request,item.id,'wrong credit fee',false,false);
  await retry(paid,add,{...request,amount:501},item.id,'changed request',false,false);
  const next={...request,idempotencyKey:'SYN-RET-2',date:'2026-12-03',amount:1500,
    expectedSnapshot:h.call('receivableChequeSnapshot',ar)};
  const second=await h.call(add,next);
  await retry(h.state(),add,request,item.id,'first installment retried after full payment',true);
  await retry(h.state(),add,next,second.id,'second installment retried after full payment',true);
  assert.equal(h.commits.length,2);
  await h.call('deleteRetentionReceipt',item.id);
  await retry(h.state(),add,request,item.id,'reversed installment',false,false);
  assert.deepEqual(h.prohibited,[]);
}
function wages(){
  const s=newSeed();
  for(const k in s)if(Array.isArray(s[k])&&k!=='banks')s[k]=[];
  s.meta={};s.banks=s.banks.filter(b=>b.id===bank);
  const employee='SYN-E',project='SYN-P';
  s.employees=[{id:employee,name:'合成員工'}];s.projects=[{id:project,name:'合成案場'}];
  for(const [month,baseSalary,commission] of [['2026-10',2000,600],['2026-11',1800,300]]){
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
async function commission(){
  const h=await boot(wages()),add='addProjectCommissionSettlement';
  const employeeId='SYN-E',projectId='SYN-P';
  const {selectionKeys}=h.call('projectCommissionSettlementPreview',employeeId,projectId);
  const request={employeeId,projectId,selectionKeys,amount:900,bankId:bank,date:'2026-11-30',
    fee:15,feePayer:'company',idempotencyKey:'SYN-PROJ'};
  const item=await h.call(add,request),paid=h.state();
  assert.equal(paid.banks[0].balance,19085);
  assert.deepEqual(paid.payroll.map(p=>p.paidAmount),[600,300]);
  await retry(paid,add,request,item.id,'valid cross-month payment',true);
  const noSummary=record(paid);noSummary.payroll=[];
  await retry(noSummary,add,request,item.id,'valid allocation without payroll summaries',true);
  const lose=c=>c.allocations.pop();
  const defects={
    missing:lose,empty:c=>c.allocations=[],wrongMonth:c=>c.allocations[1].month='2026-09',
    withoutLink:(c,s)=>{lose(c);s.payroll[1].paidAmount=0;delete s.payroll[1].paymentTransactionId},
    missingBoth:c=>{lose(c);c.selectionKeys.pop();c.sourceCommissionIds.pop()},
    noSummaryMissing:(c,s)=>{lose(c);s.payroll.pop()},
    foreignSource:c=>c.sourceCommissionIds[1]='OTHER'
  };
  for(const [name,change] of Object.entries(defects)){
    const s=record(paid),c=s.commissionSettlements[0];change(c,s);
    const test=await boot(s);
    assert.ok(test.call('payrollTransferIssue',c,s.bankTransactions[0],'commission'),name);
    assert.deepEqual(test.prohibited,[]);
    await retry(s,add,request,item.id,name);
  }
  const mismatch=record(paid);mismatch.bankTransactions[0].amount++;
  await retry(mismatch,add,request,item.id,'wrong debit',false,false);
  await retry(paid,add,{...request,fee:20},item.id,'changed commission fee',false,false);
  await h.call('deleteProjectCommissionSettlement',item.id);
  await retry(h.state(),add,request,item.id,'reversed transfer',false,false);
  assert.deepEqual(h.prohibited,[]);
}
(async()=>{
  await retention();
  await commission();
  console.log(baseline?'BASELINE replay discrepancies':'PASS retention and commission replay evidence',counts);
})().catch(e=>{console.error(e);process.exitCode=1});
