'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict');
const ar='SYN-K30-BILL-C-AR', alt='SYN-ALT', baseline=process.argv.includes('--baseline');
const seed=()=>{
  const s=newSeed();
  for(const [key,id] of Object.entries({billings:'SYN-K30-BILL-C',receivables:ar,projects:'SYN-K30-PROJECT-C',banks:bank}))s[key]=s[key].filter(r=>r.id===id);
  for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])s[key]=[];
  s.meta={};
  s.banks.push({id:alt,name:'虛構乙銀行',openingBalance:5000,balance:5000,income:0,expense:0});
  s.employees=[{id:'E2',name:'合成乙',dailyRate:2000}];
  s.attendance.push({id:'SYN-DAY',employee:'E2',project:s.projects[0].id,date:'2026-11-30',days:1,dailyRate:2000,amount:2000});
  s.payroll.push({id:'P2',employee:'E2',month:'2026-11',baseSalary:2000,total:2000,commission:0,status:'未付款'});
  return s;
};
const original={date:'2026-11-30',amount:400,fee:15,feePayer:'company',bankId:bank,paymentMethod:'銀行轉帳'};
const hand='completeEmployeeCashHandover',cancel='cancelEmployeeCashHandover';
const preview=(h,method,id)=>h.call('reversalReview',method,id,h.state());
async function unchanged(h,method,id,option){
  const before=h.state(),count=h.commits.length;
  await assert.rejects(h.call(method,id,option),/已變更/);
  assert.equal(h.commits.length,count);
  assert.deepEqual(h.state(),before);
  assert.deepEqual(h.prohibited,[]);
}
async function check(kind,target){
  const h=await boot(seed()),options={...original,...target},undo='delete'+kind;
  const id=(await h.call('add'+kind,options)).id;
  const old=h.state(),previous=baseline?null:preview(h,undo,id);
  const [edit,remove]=await Promise.allSettled([
    h.call('update'+kind,id,{...options,amount:300,date:'2026-12-02',bankId:alt}),h.call(undo,id)
  ]);
  if(edit.status==='rejected')throw edit.reason;
  assert.equal(remove.status,baseline?'fulfilled':'rejected',kind);
  assert.equal(h.commits.length,baseline?3:2);
  assert.deepEqual(h.prohibited,[]);
  if(baseline)return;
  assert.match(remove.reason.message,/已變更/);
  assert.deepEqual(h.state(),record(h.commits.at(-1)));
  assert.throws(()=>h.call('reversalReview',undo,id,old),/已變更/);
  await unchanged(h,undo,id,{expectedReversalSnapshot:previous.snapshot});
  const review=preview(h,undo,id);
  for(const word of ['2026-12-02','300','虛構乙銀行','手續費','15',kind==='SalaryPayment'?'315':'285'])assert.ok(review.message.includes(word),review.message);
  const damaged=h.state();
  damaged.bankTransactions[0].amount++;
  assert.throws(()=>h.call('reversalReview',undo,id,damaged),/已變更/);
  const reloaded=await boot(h.state());
  await reloaded.call(undo,id,{expectedReversalSnapshot:review.snapshot});
  assert.equal(reloaded.state().bankTransactions.length,0);
  assert.equal(reloaded.state().banks.find(b=>b.id===alt).balance,5000);
  assert.deepEqual(reloaded.prohibited,[]);
}
(async()=>{
  await check('Receipt',{receivableId:ar});
  await check('RetentionReceipt',{receivableId:ar});
  // Source-based salary payments are immutable. Compare a stale view to
  // the current transfer, then check a fresh confirmation can reverse it.
  if(!baseline){
    const salary=await boot(seed()),op='deleteSalaryPayment';
    const id=(await salary.call('addSalaryPayment',{...original,payrollId:'P2'})).id;
    const shown=salary.state();
    shown.salaryPayments[0].amount++;
    assert.throws(()=>salary.call('reversalReview',op,id,shown),/已變更/);
    const fresh=preview(salary,op,id);
    assert.match(fresh.message,/415/);
    await unchanged(salary,op,id,{expectedReversalSnapshot:'outdated'});
    await salary.call(op,id,{expectedReversalSnapshot:fresh.snapshot});
    assert.equal(salary.state().salaryPayments.length,0);
    assert.deepEqual(salary.prohibited,[]);
  }
  if(!baseline){
    const s=seed(),project=s.projects[0].id,employee='E2',billingId=s.billings[0].id;
    s.commissions=[{id:'SYN-COM',employee,project,date:'2026-11-30',sourceType:'billing',billingId,
      untaxedAmount:20000,rate:3,commission:600,status:'已列入薪資'}];
    Object.assign(s.payroll[0],{total:2600,commission:600});
    const z=await boot(s);
    const r=await z.call('addReceipt',{...original,receivableId:ar,amount:18000});
    await z.call('addRetentionReceipt',{...original,receivableId:ar,amount:2000});
    const link=z.call('projectCommissionSettlementPreview',employee,project);
    assert.ok(link.allowed,JSON.stringify(link.blockers));
    await z.call('addProjectCommissionSettlement',{employeeId:employee,projectId:project,amount:600,
      selectionKeys:link.selectionKeys,bankId:bank,date:'2026-12-03'});
    const review=preview(z,'deleteReceipt',r.id);
    assert.match(review.message,/保留已付抽成/);
    const paid=z.state().commissionSettlements;
    await z.call('deleteReceipt',r.id,{expectedReversalSnapshot:review.snapshot});
    assert.deepEqual(z.state().commissionSettlements,paid);
    assert.deepEqual(z.prohibited,[]);
  }
  const h=await boot(seed());
  const r=await h.call('addReceipt',{date:original.date,amount:400,receivableId:ar,collectionType:'employee_cash',collectorEmployeeId:'E2'});
  const deposit={date:'2026-12-01',bankId:bank},pending=baseline?null:preview(h,hand,r.id);
  await h.call(hand,r.id,deposit);
  const first=baseline?null:preview(h,cancel,r.id);
  await h.call(cancel,r.id);
  if(!baseline)await unchanged(h,hand,r.id,{...deposit,expectedReversalSnapshot:pending.snapshot});
  await h.call(hand,r.id,{date:'2026-12-05',bankId:alt});
  if(baseline){
    await h.call(cancel,r.id);
    assert.equal(h.state().receipts[0].handoverStatus,'pending');
    console.log('BASELINE stale edits removed and replacement deposit reversed');return;
  }
  await unchanged(h,cancel,r.id,{expectedReversalSnapshot:first.snapshot});
  const current=preview(h,cancel,r.id);
  assert.match(current.message,/2026-12-05/);
  // A second valid posting on the same bank must not invalidate this review.
  await h.call('addReceipt',{...original,receivableId:ar,bankId:alt});
  await h.call(cancel,r.id,{expectedReversalSnapshot:current.snapshot});
  assert.equal(h.state().banks.find(b=>b.id===alt).balance,5385);
  assert.equal(h.state().receipts.find(x=>x.id===r.id).handoverStatus,'pending');
  assert.deepEqual(h.prohibited,[]);
  console.log('PASS queued edits, previously displayed drafts, reissued deposits, unrelated bank activity and fresh reviews');
})().catch(e=>{console.error(e);process.exitCode=1});
