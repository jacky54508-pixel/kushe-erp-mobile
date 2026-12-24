'use strict';
// Real Store, generated receipts and in-memory transport only. Run from the
// baseline checkout with --baseline to reproduce the duplicate postings.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {boot,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const spec=JSON.parse(execFileSync('python3',['.p41-k31-tests/fixture.py']));
const baseline=process.argv.includes('--baseline');
const A='SYN-K30-BILL-A', B='SYN-K30-BILL-B', ids=[A,B], date='2026-11-01';
const voucher=(id,ref='AD-017')=>({invoiceId:id+'-INVOICE',voucherReference:ref,voucherDate:date,verified:true});
const proposal=(i=0)=>({...record(spec.inputs[i]),date,reference:'APP-001'});
const undo=(event)=>({date:'2026-12-02',reverseOf:event.id,reason:'SYN-REV',reference:'SYN-REF-REV',
  idempotencyKey:'REV-'+event.id,confirmed:true,invoiceEvidence:event.invoiceEvidence.map(row=>
    ({...row,voucherDate:'2026-12-02',voucherReference:'REV-'+row.voucherReference}))});
let refused=0;
function snapshot(h){
  const s=h.state();
  return Object.fromEntries(['billings','receivables','invoices','receipts','retentionReceipts',
    'banks','bankTransactions','payroll','salaryPayments'].map(key=>[key,s[key]]));
}
async function post(h,x){
  const before=snapshot(h),p=h.call('billingAllowancePreview',x);
  assert.ok(p.allowed,JSON.stringify(p.blockers));
  const request={...x,expectedSnapshot:p.snapshot};
  const event=await (x.reverseOf?h.call('reverseBillingAllowance',x.reverseOf,request):h.call('postBillingAllowance',request));
  assert.deepEqual(snapshot(h),before);
  assert.deepEqual(h.prohibited,[]);
  return {event,request};
}
async function reject(h,x,code){
  const before=h.state(),n=h.commits.length;
  const p=h.call('billingAllowancePreview',x);
  assert.equal(p.allowed,false);
  assert.equal(p.blockers[0].code,code,JSON.stringify(p.blockers));
  await assert.rejects(h.call('postBillingAllowance',{...x,expectedSnapshot:p.snapshot}),e=>e.code===code);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
  refused++;
}
function amounts(h,keys){
  return keys.map(id=>{
    const f=h.call('billingFinancialState',id);
    assert.ok(f.valid,JSON.stringify(f.issues));
    return [f.effective.grossTotal,f.settlement.outstanding,f.settlement.retentionOutstanding];
  });
}
async function setup(group,issued){
  const h=await boot(spec.states.standard),x=proposal();
  const keys=group?ids:[A];
  if(issued){
    for(const id of keys){
      const fields={invoiceType:'output',sourceId:id,billingId:id,invoiceNumber:'ZZ00008171',
        status:'issued',invoiceDate:'2026-10-19'};
      const review=h.call('invoiceEntryReview',fields);
      if(id===B)assert.ok(review.confirmation);
      await h.call('saveInvoice',{...fields,confirmedInvoiceSplit:review.confirmation});
    }
    x.invoiceEvidence=keys.map(id=>voucher(id));
  }
  if(group){
    const ctx=h.call('externalBillingContext',ids);
    const doc=await h.call('saveExternalBillingDocument',{sourceIds:ids,targetBillingId:A,documentDate:'2026-10-20',
      status:'active',confirmed:true,detailMode:'unified',unified:{taxMode:'未稅',reason:'SYN-GROUP',
        lines:ctx.sources.flatMap(s=>s.document.originalLines.map(({house,item,unit,qty,price})=>({house,item,unit,qty,price})))},
      note:'SYN-GROUP',expectedSnapshot:ctx.snapshot,idempotencyKey:'SYN-GROUP-CREATE'});
    delete x.billingId;
    Object.assign(x,{scope:'external-document',externalDocumentId:doc.id,
      approvedGrossReduction:18900,allocations:[...x.allocations,...proposal(1).allocations]});
  }
  return {h,x,keys};
}
async function exercise(group,issued){
  const {h,x,keys}=await setup(group,issued);
  const {event,request}=await post(h,x);
  const once=[[94500,50000,4500],[75600,72000,2600]].slice(0,keys.length);
  assert.deepEqual(amounts(h,keys),once);
  const before=h.state(),n=h.commits.length;
  const replay=await h.call('postBillingAllowance',request);
  assert.equal(replay.id,event.id);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,n);
  const again={...record(x),idempotencyKey:'SYN-NEW'};
  if(baseline){
    await post(h,again);
    assert.deepEqual(amounts(h,keys),[[84000,40000,4000],[67200,64000,2200]].slice(0,keys.length));
    return;
  }
  const code=issued?'ALLOWANCE_DUPLICATE_VOUCHER':'ALLOWANCE_DUPLICATE_APPROVAL';
  await reject(h,again,code);
  const t=await boot(h.commits.at(-1));
  again.allocations.reverse();
  if(issued){
    again.date='2026-11-02';
    again.reference='SYN-NEW-REFERENCE';
    again.invoiceEvidence=keys.map(id=>voucher(id,'OTHER'));
    again.invoiceEvidence[0].voucherReference='ａＤ\u200d－ ０１７';
    again.invoiceEvidence[0].voucherDate=again.date;
    again.invoiceEvidence.reverse();
  }else again.reference='ＡｐＰ\u2060 — ００１';
  await reject(t,again,code);
  const empty=record(again);
  if(issued)empty.invoiceEvidence[0].voucherReference='\u2060';
  else empty.reference='\u2060';
  await reject(t,empty,issued?'ALLOWANCE_INVOICE_EVIDENCE_REQUIRED':'ALLOWANCE_INPUT_INVALID');
  const later={...record(x),idempotencyKey:'SYN-LATER'};
  if(issued)later.invoiceEvidence=keys.map(id=>voucher(id,'AD-018'));
  else later.reference='APP-002';
  const second=await post(t,later);
  assert.equal(t.state().meta.billingAllowances.length,2);
  assert.equal(t.call('invoiceAllowanceRows').reduce((n,r)=>n+r.taxAmount,0),issued?(group?-1800:-1000):0);
  await post(t,undo(second.event));
  assert.deepEqual(amounts(t,keys),once);
  await post(t,undo(event));
  assert.deepEqual(amounts(t,keys),[[105000,60000,5000],[84000,80000,3000]].slice(0,keys.length));
  assert.equal(t.call('invoiceAllowanceRows').reduce((n,r)=>n+r.grossAmount,0),0);
  assert.deepEqual(t.prohibited,[]);
}
async function otherAllocations(){
  const {h,x}=await setup(true,false);
  await post(h,x);
  const adjusted={...record(x),idempotencyKey:'SYN-ALLOCATION'};
  // The total and approval are unchanged but the retention split is different.
  adjusted.allocations[0].reductions.retention+=100;
  adjusted.allocations[0].reductions.receivable-=100;
  await post(h,adjusted);
  await post(h,{...x,date:'2026-11-03',idempotencyKey:'SYN-NEXT-DATE'});
  const c=await boot(spec.states.standard),none=proposal(2);
  await post(c,none);
  await reject(c,{...none,idempotencyKey:'SYN-AGAIN'},'ALLOWANCE_DUPLICATE_APPROVAL');
}
async function sourceConflicts(){
  for(const change of [{customerId:'SYN-C'}, {projectId:'SYN-P'}, {sourceNo:'SYN-X'},
      {invoiceDate:'2026-09-01'}, {invoiceDate:'2026-02-30'}]){
    const data=record(spec.states.issued);
    Object.assign(data.invoices.find(row=>row.billingId===A),change);
    const h=await boot(data),x={...proposal(),invoiceEvidence:[voucher(A)]};
    if(baseline)await post(h,x);
    else await reject(h,x,'ALLOWANCE_INVOICE_INVALID');
  }
}
(async()=>{
  for(const group of [false,true])for(const issued of [false,true])await exercise(group,issued);
  if(!baseline)await otherAllocations();
  await sourceConflicts();
  console.log(baseline?'REPRODUCED 4 duplicate allowance postings and 5 source conflicts':
    'PASS single and merged allowances, replay, simultaneous allocations, installments and reversals. Refusals checked: '+refused);
})().catch(e=>{console.error(e);process.exitCode=1});
