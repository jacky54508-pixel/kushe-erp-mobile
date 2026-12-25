'use strict';
// Real Store and in-memory commits only. Run with the original checkout as
// cwd and --baseline to verify the original posting and invoicing behavior.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {boot,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const spec=JSON.parse(execFileSync('python3',['.p41-k31-tests/fixture.py']));
const baseline=process.argv.includes('--baseline');
const A='SYN-K30-BILL-A', B='SYN-K30-BILL-B', oct='2026-10-19',nov='2026-11-01',dec='2026-12-01';
const draft=(day,key)=>({...record(spec.inputs[0]),date:day,idempotencyKey:key,reference:'APP-'+key});
const proof=(id,day,ref='AD-017')=>({invoiceId:id+'-INVOICE',voucherDate:day,voucherReference:ref,verified:true});
const undo=(event,day,invoiceEvidence=[])=>({date:day,reverseOf:event.id,reason:'SYN-REV',reference:'SYN-REF',
  idempotencyKey:'REV-'+event.id,confirmed:true,invoiceEvidence});
let refused=0,reproduced=0;
function noChange(h,state,n){
  assert.deepEqual(h.state(),state);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
}
async function post(h,x,problem='',alwaysBlocked=false){
  const before=h.state(),n=h.commits.length,p=h.call('billingAllowancePreview',x);
  const request={...x,expectedSnapshot:p.snapshot||'SYN-OLD'};
  const save=()=>x.reverseOf?h.call('reverseBillingAllowance',x.reverseOf,request):h.call('postBillingAllowance',request);
  if(problem&&(!baseline||alwaysBlocked)){
    assert.equal(p.allowed,false);
    assert.equal(p.blockers[0].code,'ALLOWANCE_DATE_INVALID',JSON.stringify(p.blockers));
    assert.match(p.blockers[0].message,problem);
    await assert.rejects(save(),error=>error.code==='ALLOWANCE_DATE_INVALID'&&problem.test(error.message));
    noChange(h,before,n);
    refused++;
    return;
  }
  assert.ok(p.allowed,JSON.stringify(p.blockers));
  const event=await save();
  if(problem)reproduced++;
  for(const key of ['billings','receivables','invoices','banks','bankTransactions','receipts','retentionReceipts'])
    assert.deepEqual(h.state()[key],before[key]);
  assert.deepEqual(h.prohibited,[]);
  return event;
}
async function issue(h,mode,day,gross,conflict='',id=A,number='ZZ00008171'){
  const request={invoiceType:'output',sourceId:id,billingId:id,invoiceNumber:number,status:'issued',
    invoiceDate:day,expectedFinancialSnapshot:h.call('billingFinancialState',id).snapshot};
  const before=h.state(),n=h.commits.length,review=h.call('invoiceEntryReview',request);
  const save=()=>mode==='save'?h.call('saveInvoice',{...request,confirmedInvoiceSplit:review.confirmation},id+'-INVOICE')
    :h.call('updateBillingInvoice',id,{invoiceChoice:'invoice_required',invoiceNo:number,invoiceDate:day,
        expectedFinancialSnapshot:request.expectedFinancialSnapshot});
  if(conflict&&!baseline){
    assert.equal(review.blocked,true);
    for(const text of [day,conflict,'10,500'])assert.ok(review.message.includes(text),review.message);
    await assert.rejects(save(),e=>e.message===review.message);
    noChange(h,before,n);
    refused++;
    return;
  }
  assert.equal(review.blocked,false,review.message);
  await save();
  if(conflict)reproduced++;
  const row=h.call('invoiceRows').find(row=>row.sourceId===id);
  assert.deepEqual([row.invoiceDate,row.grossAmount,row.taxAmount],[day,gross,gross/21]);
  for(const key of ['banks','bankTransactions','receipts','retentionReceipts'])assert.deepEqual(h.state()[key],before[key]);
  assert.deepEqual(h.prohibited,[]);
}
async function invoiceCases(){
  const h=await boot(spec.states.standard);
  const first=await post(h,draft(nov,'FIRST')),once=h.state();
  await post(h,draft(dec,'SECOND'));
  const twice=h.state();
  const rev=await boot(once);
  await post(rev,undo(first,dec));
  for(const mode of ['save','update']){
    await issue(await boot(once),mode,'2026-10-18',94500,nov);
    await issue(await boot(twice),mode,'2026-11-10',84000,dec);
    await issue(await boot(rev.state()),mode,'2026-11-10',105000,dec);
    await issue(await boot(once),mode,nov,94500);
    await issue(await boot(twice),mode,dec,84000);
    await issue(await boot(rev.state()),mode,dec,105000);
    // In order, the second discount belongs to December and does not reduce November's invoice.
    const ordered=await boot(once);
    await issue(ordered,mode,'2026-11-10',94500);
    await post(ordered,{...draft(dec,'SECOND'),invoiceEvidence:[proof(A,'2026-11-30')]});
    const read=await boot(ordered.commits.at(-1));
    const row=read.call('invoiceRows').find(r=>r.sourceId===A),adjust=read.call('invoiceAllowanceRows');
    assert.deepEqual([row.invoiceDate,row.grossAmount,row.taxAmount],['2026-11-10',94500,4500]);
    assert.deepEqual(record(adjust.map(r=>[r.date,r.grossAmount,r.taxAmount])),[[dec,-10500,-500]]);
  }
  await post(await boot(twice),draft('2026-11-15','THIRD'),/折讓核定日期/);
  await post(await boot(rev.state()),draft('2026-11-15','THIRD'),/折讓撤銷/);
  await post(await boot(once),draft(nov,'SAME-DAY'));
  await issue(await boot(twice),'save',oct,84000,'',B);
}
async function evidenceCases(){
  const h=await boot(spec.states.standard);
  await issue(h,'save',oct,105000);
  const issued=h.state();
  const x={...draft(nov,'POST'),invoiceEvidence:[proof(A,'2026-10-28')]};
  await post(await boot(issued),{...x,invoiceEvidence:[proof(A,'2026-09-30')]},/原發票日期/);
  await post(await boot(issued),{...x,invoiceEvidence:[proof(A,dec)]},/核對憑證日期/,true);
  await post(await boot(issued),{...x,invoiceEvidence:[proof(A,oct)]});
  const first=await post(h,x);
  await post(await boot(h.state()),undo(first,dec,[proof(A,'2026-10-17','REV')]),/原發票日期/);
  await post(await boot(h.state()),undo(first,dec,[proof(A,'2026-10-27','REV')]),/原折讓憑證日期/);
  await post(await boot(h.state()),undo(first,dec,[proof(A,'2026-12-02','REV')]),/核對憑證日期/,true);
  await post(h,undo(first,dec,[proof(A,'2026-11-30','REV')]));
  assert.deepEqual(record(h.call('invoiceAllowanceRows').map(r=>[r.date,r.taxAmount])),[[nov,-500],[dec,500]]);
}
async function group(issued){
  const h=await boot(spec.states.standard),ids=[A,B];
  if(issued){
    await issue(h,'save',oct,105000);
    await issue(h,'save',oct,84000,'',B);
  }
  const ctx=h.call('externalBillingContext',ids);
  const doc=await h.call('saveExternalBillingDocument',{sourceIds:ids,targetBillingId:A,documentDate:'2026-10-20',
    status:'active',confirmed:true,detailMode:'unified',unified:{taxMode:'未稅',reason:'SYN-GROUP',
      lines:ctx.sources.flatMap(s=>s.document.originalLines.map(({house,item,unit,qty,price})=>({house,item,unit,qty,price})))},
    note:'SYN-GROUP',expectedSnapshot:ctx.snapshot,idempotencyKey:'SYN-GROUP-CREATE'});
  const x=draft(nov,'GROUP');
  delete x.billingId;
  x.scope='external-document';x.externalDocumentId=doc.id;
  x.allocations.push(record(spec.inputs[1].allocations[0]));
  if(!issued){
    for(const k of Object.keys(x.allocations[1].reductions))x.allocations[1].reductions[k]=0;
    await post(h,x);
    await issue(h,'save','2026-10-31',84000,'',B);
    return;
  }
  x.approvedGrossReduction=18900;
  const p=proof(A,'2026-10-25'),q=proof(B,nov,'ａｄ－０１７');
  await post(await boot(h.state()),{...x,invoiceEvidence:[q,p]},/同一張憑證/);
  await post(await boot(h.state()),{...x,invoiceEvidence:[p,proof(B,nov,'AD-018')]});
  const grouped=await post(h,{...x,invoiceEvidence:[{...q,voucherDate:p.voucherDate},p]});
  const a=proof(A,nov,'REV-17'),b=proof(B,dec,'REV17');
  await post(await boot(h.state()),undo(grouped,dec,[b,a]),/同一張憑證/);
  await post(h,undo(grouped,dec,[{...b,voucherDate:nov},a]));
}
(async()=>{
  await invoiceCases();
  await evidenceCases();
  await group(true);
  await group(false);
  console.log('PASS issuance through both writers, approvals, voucher dates, split sources and reversals',
    {baseline,reproduced,refused});
})().catch(error=>{console.error(error);process.exitCode=1});
