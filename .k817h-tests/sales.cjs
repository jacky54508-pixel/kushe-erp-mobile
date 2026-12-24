'use strict';
// Only the in-memory synthetic fixture is used. --baseline runs against the old Store in cwd.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {boot,newSeed,record,vendor}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const A='SYN-K30-BILL-A',B='SYN-K30-BILL-B',N='ZZ00007101',M='ZZ00007102';
const out=(id,n=N)=>({invoiceType:'output',sourceId:id,billingId:id,status:'issued',invoiceDate:'2026-11-04',invoiceNumber:n});
const invoice=(s,id)=>s.invoices.find(i=>i.id===id+'-INVOICE');
const rows=h=>record(h.call('invoiceRows')).filter(i=>i.invoiceType==='output'&&[A,B].includes(i.sourceId));
const edit=(h,id,n=N,extra={})=>h.call('saveInvoice',{...out(id,n),note:'SYN-NOTE',...extra},id+'-INVOICE');
let rejects=0;
async function blocked(h,action,reason){
  const s=h.state(),n=h.commits.length;
  await assert.rejects(action,reason);
  assert.deepEqual(h.state(),s);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
  rejects++;
}
async function numbers(original){
  const h=await boot(original);
  for(const c of ['\u200C','\u200D','\u2060','\u00AD','\u200E','\u034F','\u202E','\uFE0F','\u0001']){
    const n='ZZ'+c+'00007101';
    const review=h.call('invoiceEntryReview',out(B,n));
    assert.equal(review.blocked,false);
    assert.ok(review.confirmation&&review.message.includes('189,000'));
    await blocked(h,()=>edit(h,B,n),/銷項發票號碼/);
    await blocked(h,()=>edit(h,B,c),/發票號碼/);
  }
  const n='ＺＺ\u200D－００００７１０１';
  await edit(h,B,n,{confirmedInvoiceSplit:h.call('invoiceEntryReview',out(B,n)).confirmation});
  const issued=rows(await boot(h.state()));
  assert.equal(issued.length,2);
  assert.equal(issued.filter(i=>i.salesIssue).length,0);
  assert.equal(issued.reduce((sum,i)=>sum+i.grossAmount,0),189000);
  const b=await boot(h.state());
  await blocked(b,()=>edit(b,B,N,{invoiceDate:'2026-11-05'}),/開票日期/);
  const conflict=h.state();
  invoice(conflict,B).invoiceDate=invoice(conflict,B).date=conflict.billings.find(i=>i.id===B).invoiceDate='2026-11-05';
  assert.equal(rows(await boot(conflict)).filter(i=>i.salesIssue).length,2);
}
async function badRows(dual){
  for(const change of [
    {billingId:B},{sourceId:B},{sourceNo:'SYN-K30-NO-B'},{customerId:'SYN-OTHER'},
    {projectId:'SYN-OTHER'},{customer:'SYN-OTHER'},{project:'SYN-OTHER'},
    {taxAmount:5001,tax:5001},{tax:5001},{netAmount:99999,amount:99999,tax:5001,taxAmount:5001},
    {total:104999},{grossAmount:' '},{sourceType:'payable'},{number:M},{invoiceNo:M},
    {invoiceDate:'2026-11-05'},{invoiceNumber:'\u200D',number:'\u200D'}
  ]){
    const s=record(dual);
    Object.assign(invoice(s,A),change);
    const h=await boot(s),before=h.state();
    const issue=rows(h).find(i=>i.id===A+'-INVOICE')?.salesIssue;
    assert.ok(issue,JSON.stringify(change));
    assert.ok(h.call('invoiceEntryReview',out(A)).blocked);
    assert.deepEqual(h.state(),before);
    await blocked(h,()=>edit(h,A),/核對/);
    await blocked(h,()=>edit(h,A,N,{status:'void'}),/核對/);
    await blocked(h,()=>h.call('updateBillingInvoice',A,{invoiceChoice:'invoice_required',invoiceNo:N,invoiceDate:out(A).invoiceDate}),/核對/);
  }
  const s=record(dual);
  s.invoices.unshift({...invoice(s,A),id:'SYN-DUP',invoiceId:'SYN-DUP'});
  const h=await boot(s);
  assert.equal(rows(h).filter(i=>/重複/.test(i.salesIssue)).length,2);
  assert.equal(rows(h).reduce((sum,i)=>sum+i.grossAmount,0),294000);
  await blocked(h,()=>edit(h,A),/重複/);
  s.invoices[0].status='void';
  const v=await boot(s);
  assert.equal(rows(v).filter(i=>i.salesIssue).length,0);
  const saved=v.state().invoices[0];
  await edit(v,A);
  assert.deepEqual(v.state().invoices[0],saved);
  assert.equal(invoice(v.state(),A).note,'SYN-NOTE');
  const conflicting=record(dual);
  invoice(conflicting,A).invoiceDate=invoice(conflicting,A).date=
    conflicting.billings.find(i=>i.id===A).invoiceDate='2026-11-31';
  const badDate=await boot(conflicting);
  assert.match(rows(badDate).find(i=>i.sourceId===A).salesIssue,/日期/);
  await blocked(badDate,()=>edit(badDate,A),/核對/);
  const unresolved=record(dual);
  delete invoice(unresolved,A).billingId;
  delete invoice(unresolved,A).sourceType;
  const ambiguous=await boot(unresolved);
  assert.ok(rows(ambiguous).find(i=>i.id===A+'-INVOICE').salesIssue);
  await blocked(ambiguous,()=>ambiguous.call('saveInvoice',out(A)),/核對/);
  const legacy=record(dual);
  delete invoice(legacy,A).sourceType;
  const old=await boot(legacy);
  assert.equal(rows(old).filter(i=>i.salesIssue).length,0);
  await edit(old,A);
}
async function legacyRecords(dual){
  const plain=record(dual),alias=invoice(plain,A);
  alias.invoiceNo=N;
  delete alias.number;
  delete alias.invoiceNumber;
  const aliases=await boot(plain);
  const before=aliases.state();
  assert.equal(rows(aliases).find(i=>i.sourceId===A).invoiceNumber,N);
  assert.deepEqual(aliases.state(),before);
  assert.equal(aliases.commits.length,0);
  for(const note of ['原請款單','']){
    const data=record(dual),row=invoice(data,A);
    delete row.sourceId;
    delete row.billingId;
    delete row.sourceType;
    row.note=note;
    const h=await boot(data),snapshot=h.state();
    const projected=h.call('invoiceRows').filter(i=>i.invoiceType==='output'&&i.sourceNo===row.sourceNo);
    assert.equal(projected.length,2);
    assert.equal(projected.reduce((sum,i)=>sum+i.grossAmount,0),210000);
    assert.ok(projected.every(i=>/重複/.test(i.salesIssue)));
    assert.deepEqual(h.state(),snapshot);
    await blocked(h,()=>h.call('saveInvoice',out(A)),/核對/);
  }
  const h=await boot(dual);
  await edit(h,A,N,{status:'void'});
  const normal=h.state();
  const valid=await boot(normal);
  await edit(valid,A);
  assert.equal(invoice(valid.state(),A).status,'issued');
  for(const change of [{sourceNo:'SYN-K30-NO-B'},{taxAmount:9200,tax:9200,total:109200,grossAmount:109200}]){
    const copy=record(normal);
    Object.assign(invoice(copy,A),change);
    const old=await boot(copy);
    assert.ok(rows(old).find(i=>i.sourceId===A).salesIssue);
    await blocked(old,()=>edit(old,A,N,{status:'void'}),/核對/);
    await blocked(old,()=>edit(old,A),/核對/);
  }
}
async function allowances(seed){
  const spec=JSON.parse(execFileSync('python3',['.p41-k31-tests/fixture.py']));
  const proposal={...spec.inputs[0],date:'2026-11-01'};
  const h=await boot(seed);
  const p=h.call('billingAllowancePreview',proposal);
  assert.ok(p.allowed,JSON.stringify(p.blockers));
  await h.call('postBillingAllowance',{...proposal,expectedSnapshot:p.snapshot});
  await edit(h,B);
  const review=h.call('invoiceEntryReview',out(A));
  assert.ok(review.blocked&&!review.confirmation&&/折讓/.test(review.message));
  const fields=()=>({expectedFinancialSnapshot:h.call('billingFinancialState',A).snapshot});
  await blocked(h,()=>edit(h,A,N,fields()),/發票號碼/);
  await edit(h,B,N,{status:'void'});
  await h.call('saveInvoice',{invoiceType:'input',sourceId:'SYN-AP',amount:500,taxMode:'未稅',
    invoiceNumber:N,status:'issued',invoiceDate:out(A).invoiceDate});
  assert.ok(!h.call('invoiceEntryReview',out(A)).blocked);
  await edit(h,A,N,fields());
  const r=rows(await boot(h.state())).find(i=>i.sourceId===A);
  assert.equal(r.grossAmount,94500);
  assert.ok(!r.salesIssue);
  assert.deepEqual(h.prohibited,[]);
}
(async()=>{
  const seed=newSeed();
  seed.settings.defaultTax=5;
  seed.payables.push({id:'SYN-AP',payableNo:'AP-SYN',amount:2000,outstanding:2000,paid:0,
    date:'2026-10-08',sourceType:'manual',vendor,vendorName:'合成廠商'});
  const h=await boot(seed);
  await edit(h,A);
  if(baseline){
    for(const n of ['ZZ\u200D00007101','\u200D']){
      const old=await boot(h.state());
      await edit(old,B,n);
      assert.equal(old.commits.length,1);
    }
    const wrong=h.state();
    invoice(wrong,A).tax=invoice(wrong,A).taxAmount=5001;
    const old=await boot(wrong);
    await edit(old,A);
    assert.equal(invoice(old.state(),A).taxAmount,5000);
    const copied=h.state();
    copied.invoices.push({...invoice(copied,A),id:'SYN-DUP',invoiceId:'SYN-DUP'});
    assert.equal(rows(await boot(copied)).filter(i=>i.salesIssue).length,0);
    return console.log('BASELINE reproduced invisible sales keys, overwritten tax and unflagged duplicates');
  }
  const legacy=h.state();
  invoice(legacy,A).invoiceNo=N;
  legacy.billings.find(b=>b.id===A).invoiceNumber=N;
  const renumber=await boot(legacy);
  await edit(renumber,A,M);
  const saved=renumber.state();
  assert.equal(invoice(saved,A).invoiceNo,M);
  assert.equal(saved.billings.find(b=>b.id===A).invoiceNumber,M);
  assert.ok(!rows(await boot(saved)).find(i=>i.sourceId===A).salesIssue);
  await numbers(h.state());
  await edit(h,B,M);
  await badRows(h.state());
  await legacyRecords(h.state());
  await allowances(seed);
  console.log('PASS sales invoice identity, preserved totals, split confirmation, void, allowances and input independence. Unchanged rejections:',rejects);
})().catch(e=>{console.error(e);process.exitCode=1});
