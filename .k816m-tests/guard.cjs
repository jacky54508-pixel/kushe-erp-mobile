'use strict';
// Run from the checkout under test. All snapshots and commits live in the fixture's memory.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'), {createHash}=require('node:crypto');
const {newSeed,boot,bank,vendor,otherVendor,source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const seed=newSeed(), date='2026-11-30', dec='2026-12-03', number='ZZ00000201', other='ZZ00000202';
for(const k in seed) if(Array.isArray(seed[k])&&!['banks','vendors','projects','materials'].includes(k))seed[k]=[];
seed.meta={};seed.settings.defaultTax=5;seed.banks=seed.banks.filter(b=>b.id===bank);
const save='saveInvoice',add='addPayablePayment',edit='updatePayablePayment',reverse='deletePayablePayment';
const manual=(h,extra={})=>h.call('savePayable',{date,vendorId:vendor,projectId:seed.projects[0].id,
  category:'材料採購',amount:1050,item:'合成材料',...extra});
const issue=(sourceId,extra={})=>({sourceId,invoiceType:'input',invoiceNumber:number,invoiceDate:date,
  taxMode:'含稅',amount:1050,status:'issued',...extra});
const pay=(payableId,amount=1050,when=date,fee=0,feePayer='company')=>({payableId,bankId:bank,amount,
  date:when,fee,feePayer,paymentMethod:'銀行轉帳',idempotencyKey:'SYN-'+payableId+when});
async function monthly(h,n=1){
  const ids=new Set();
  for(let i=0;i<n;i++)ids.add((await h.call('addInventoryReceipt',{date:'2026-11-0'+(5+i),material:'material-'+vendor,
    quantity:4/n,unitPrice:250,settlementMode:'monthly-tax',idempotencyKey:'SYN-M'+i})).payableId);
  assert.equal(ids.size,1);
  const [payableId]=ids;
  const view=h.call('materialMonthlySettlementPreview',payableId);
  await h.call('closeMaterialMonthlySettlement',payableId,view.snapshot);
  await h.call(save,issue(payableId,{taxMode:'未稅',amount:1000}));
  return payableId;
}
function ledger(h,count,principal,debit){
  const s=h.state(),tx=s.bankTransactions;
  assert.deepEqual([s.payments.length,tx.length,s.banks[0].balance,s.banks[0].expense],[count,count,20000-debit,debit]);
  assert.equal(s.payables.reduce((n,p)=>n+p.paid,0),principal);
  for(const p of s.payments)assert.deepEqual(tx.filter(t=>t.sourceId===p.id&&t.id===p.bankTransactionId&&t.payableId===p.payableId).map(t=>t.amount),[p.actualDebit]);
  assert.deepEqual(h.prohibited,[]);
}
const duplicate=/(?=.*進項發票)(?=.*重複)(?=.*已付)/s;
function review(h,request,conflict=''){
  const before=h.state(),commits=h.commits.length;
  for(const args of [[request],[request,before]]){
    const result=h.call('inputInvoiceReview',...args);
    assert.equal(result.blocked,Boolean(conflict));
    assert.equal(typeof result.message,'string');
    if(conflict){
      assert.match(result.message,duplicate);
      assert.ok(result.message.includes(before.payables.find(p=>p.id===conflict).payableNo),result.message);
    }
  }
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,commits);assert.deepEqual(h.prohibited,[]);
}
async function blocked(h,args,pattern=duplicate){
  const before=h.state(),commits=h.commits.length;
  await assert.rejects(async()=>h.call(...args),pattern,args[0]);
  assert.deepEqual(h.state(),before,args[0]);
  assert.equal(h.commits.length,commits,args[0]);
  assert.deepEqual(h.prohibited,[]);
}
async function original(baseline){
  const h=await boot(seed),a=await monthly(h),request=pay(a),p=await h.call(add,request);
  const commits=h.commits.length;
  assert.equal((await h.call(add,request)).id,p.id);
  assert.equal(h.commits.length,commits);
  ledger(h,1,1050,1050);
  const {id:b}=await manual(h);
  assert.ok(h.call('inputInvoiceSourceIds').includes(b));
  if(baseline){
    await h.call(save,issue(b));
    await h.call(add,pay(b,1050,dec));
    ledger(h,2,2100,2100);
    const rows=h.state().invoices.filter(r=>r.invoiceNumber===number&&r.status==='issued');
    assert.deepEqual(rows.map(i=>[i.netAmount,i.taxAmount,i.grossAmount]),[[1000,50,1050],[1000,50,1050]]);
    assert.equal(new Set(rows.map(i=>i.payableId)).size,2);
    return console.log('K81.6K reproduced: two APs, tax 100, debits 1050 + 1050, balance 17900. Single retry did not debit twice.');
  }
  const requestB={kind:'invoice',sourceId:b,status:'issued',invoiceNumber:number};
  review(h,requestB,a);
  for(const invoiceNumber of [number,'zz00000201',' ＺＺ－０００００２０１ ','z Z-0000 0201'])
    await blocked(h,[save,issue(b,{invoiceNumber})]);
  const entry=await h.call(save,issue(b,{invoiceNumber:other}));
  review(h,{...requestB,editId:entry.id},a);
  review(h,{...requestB,editId:entry.id,invoiceNumber:other});
  await blocked(h,[save,issue(b),entry.id]);
  await h.call(save,issue(b,{invoiceNumber:other,note:'合成備註'}),entry.id);
  await h.call(add,pay(b,1050,dec));
  ledger(h,2,2100,2100);
}
async function installments(){
  const h=await boot(seed),a=await monthly(h,2);
  review(h,{kind:'payment',payableId:a});
  const p=await h.call(add,pay(a,350,date,15));
  await h.call(edit,p.id,{amount:400,fee:15,bankId:bank,date});
  ledger(h,1,400,415);
  const q=await h.call(add,pay(a,650,dec,15,'recipient'));
  ledger(h,2,1050,1065);
  await h.call(reverse,q.id);await h.call(reverse,p.id);
  ledger(h,0,0,0);
  assert.equal(h.state().payables[0].amount,1050);
}
async function existing(){
  const fresh=await boot(seed),a=await monthly(fresh),{id:b}=await manual(fresh);
  const row=await fresh.call(save,issue(b,{invoiceNumber:other}));
  const requests=[pay(a,400,date,15),pay(b,400,date,15)];
  for(const request of requests)await fresh.call(add,request);
  const s=fresh.state(),copy=s.invoices.find(i=>i.id===row.id);
  copy.invoiceNumber=copy.number=number; // Reopen an old duplicate without creating it via the new writer.
  const h=await boot(s);
  const preview={kind:'payment',payableId:a};
  assert.equal(fresh.call('inputInvoiceReview',preview,s).blocked,true);
  assert.equal(h.call('inputInvoiceReview',preview,fresh.state()).blocked,false);
  ledger(h,2,800,830);
  for(const request of requests){
    const id=request.payableId,prior=s.payments.find(p=>p.payableId===id);
    review(h,{kind:'payment',payableId:id},id===a?b:a);
    await blocked(h,[add,pay(id,650,dec)]);
    await blocked(h,[edit,prior.id,{amount:500,fee:10,bankId:bank,date}]);
    const before=h.state();
    assert.equal((await h.call(add,request)).id,prior.id);
    assert.deepEqual(h.state(),before);assert.equal(h.commits.length,0);
  }
  const voided=await boot(s);
  await voided.call(save,issue(b,{status:'void'}),row.id);
  await voided.call(add,pay(a,650,dec));
  ledger(voided,3,1450,1480);
  // Existing debits may be reversed only with their own original statement.
  const prior=s.payments.find(p=>p.payableId===a),bad=structuredClone(s);
  bad.bankTransactions=bad.bankTransactions.filter(t=>t.id!==prior.bankTransactionId);
  await blocked(await boot(bad),[reverse,prior.id],/銀行流水/);
  await h.call(reverse,prior.id);
  ledger(h,1,400,415);
  await blocked(h,[add,requests[0]],/沖回/);
  assert.deepEqual(h.state().invoices,s.invoices);
  await h.call(save,issue(b,{invoiceNumber:other}),row.id);
  await h.call(add,pay(b,650,dec));
  ledger(h,2,1050,1065);
}
async function queued(){
  for(const editing of [false,true]){
    const h=await boot(seed),a=await manual(h),b=await manual(h);
    const prior=editing?await h.call(save,issue(b.id,{invoiceNumber:other})):null;
    const commits=h.commits.length;
    const [first,second]=await Promise.allSettled([h.call(save,issue(a.id)),h.call(save,issue(b.id),prior?.id||'')]);
    assert.equal(first.status,'fulfilled');assert.equal(second.status,'rejected');
    assert.match(second.reason.message,duplicate);
    assert.equal(h.commits.length,commits+1);
    assert.equal(h.state().invoices.filter(i=>i.invoiceNumber===number).length,1);
    if(prior)assert.equal(h.state().invoices.find(i=>i.id===prior.id).invoiceNumber,other);
    ledger(h,0,0,0);
  }
}
async function identities(){
  const h=await boot(seed),a=await monthly(h);
  const otherParty=await manual(h,{vendorId:otherVendor});
  assert.equal(otherParty.vendorName,h.state().payables.find(p=>p.id===a).vendorName);
  await h.call(save,issue(otherParty.id)); // Same name, independent vendor IDs.
  await h.call(add,pay(otherParty.id));
  const different=await manual(h,{amount:3000});
  await blocked(h,[save,issue(different.id,{amount:3000,taxMode:'未稅',invoiceDate:dec})]);
  const pending=await manual(h);
  const draft=await h.call(save,issue(pending.id,{status:'pending',invoiceNumber:''}));
  await blocked(h,[save,issue(pending.id),draft.id]);
  await h.call(save,issue(pending.id,{status:'void'}),draft.id);
  await h.call(add,pay(a));
  ledger(h,2,2100,2100);
}
async function history(){
  const h=await boot(seed),a=await manual(h,{amount:1000}),b=await manual(h);
  const s=h.state();
  s.invoices=[{invoiceId:'SYN-OLD',type:'進項',party:a.vendorName,sourceNo:a.payableNo,
    amount:1000,tax:50,total:1050,number,date,status:'已開票'}];
  const old=await boot(s);
  assert.equal(old.call('invoiceRows').find(i=>i.invoiceId==='SYN-OLD').sourceId,a.id);
  await blocked(old,[save,issue(b.id)]);
  const good=await old.call(save,issue(b.id,{invoiceNumber:other}));
  const bad=old.state(),copy=bad.invoices.find(r=>r.id===good.id);
  copy.invoiceNumber=copy.number=number;
  const reopened=await boot(bad);
  for(const p of [a,b])await blocked(reopened,[add,pay(p.id,p.amount)]);
  const header=structuredClone(s);
  header.invoices=[];
  header.payables.find(p=>p.id===a.id).invoiceNo='ｚｚ-00000201';
  const own=await boot(header);
  await blocked(own,[save,issue(b.id)]);
  review(own,{kind:'payment',payableId:a.id});
  await own.call(add,pay(a.id,1000));
  ledger(own,1,1000,1000);
  header.payables.find(p=>p.id===b.id).invoiceNo=number;
  const two=await boot(header);
  for(const p of [a,b]){
    review(two,{kind:'payment',payableId:p.id},p.id===a.id?b.id:a.id);
    await blocked(two,[add,pay(p.id,p.amount)]);
  }
  for(const extra of [{status:'作廢'},{status:'取消'},{status:'待開票',number:''},{type:'銷項',invoiceType:'output'}]){
    const clone=structuredClone(s);Object.assign(clone.invoices[0],extra);
    const clean=await boot(clone);
    await clean.call(save,issue(b.id));await clean.call(add,pay(b.id));
    ledger(clean,1,1050,1050);
  }
}
async function aliases(){
  const base=await boot(seed),a=await manual(base),b=await manual(base);
  const row=await base.call(save,issue(a.id));
  await base.call(add,pay(a.id,400));
  const snapshot=base.state(),header=snapshot.payables.find(p=>p.id===a.id);
  header.invoiceNo='ＺＺ-00000201';
  const same=await boot(snapshot);
  review(same,{kind:'payment',payableId:a.id});
  await same.call(add,pay(a.id,650,dec));
  ledger(same,2,1050,1050);
  const legacy=base.state(),old=legacy.invoices[0];
  old.invoiceNo=number;delete old.invoiceNumber;delete old.number;
  const corrected=await boot(legacy);
  await blocked(corrected,[save,issue(b.id)]);
  const edited=await corrected.call(save,issue(a.id,{invoiceNumber:other}),row.id);
  assert.deepEqual([edited.invoiceNo,edited.invoiceNumber,edited.number],[other,other,other]);
  await corrected.call(save,issue(b.id));
  await corrected.call(add,pay(a.id,650,dec));
  ledger(corrected,2,1050,1050);
  for(const changes of [{invoiceNo:other},{number:other},{vendorId:otherVendor},{sourceNo:b.payableNo},
      {sourceId:b.id},{payableId:b.id}]){
    const s=base.state();
    Object.assign(s.invoices[0],changes);
    const h=await boot(s),reason=/進項發票.*核對/;
    await blocked(h,[add,pay(a.id,650,dec)],reason);
    await blocked(h,[edit,s.payments[0].id,{bankId:bank,date,amount:450}],reason);
    if(changes.sourceId||changes.payableId)await blocked(h,[add,pay(b.id)],reason);
  }
  header.invoiceNo=other;
  await blocked(await boot(snapshot),[add,pay(a.id,650,dec)],/進項發票.*核對/);
}
async function oldSources(){
  const h=await boot(seed),a=await manual(h),b=await manual(h);
  const bare={sourceType:'payable',payableId:a.id,invoiceNo:number};
  const s=h.state();
  s.invoices=[bare];
  await blocked(await boot(s),[save,issue(b.id)]);
  await h.call(save,issue(b.id));
  const pair=h.state();
  pair.invoices.push(bare);
  const dup=await boot(pair);
  for(const sales of [{type:'銷項'},{invoiceType:'output'}]){
    const nonsource=structuredClone(pair);
    Object.assign(nonsource.invoices.at(-1),sales);
    const clean=await boot(nonsource);
    await clean.call(add,pay(b.id));
    ledger(clean,1,1050,1050);
  }
  for(const p of [a,b]){
    review(dup,{kind:'payment',payableId:p.id},p===a?b.id:a.id);
    await blocked(dup,[add,pay(p.id)]);
  }
  // The old unique party + AP number + amount matcher resolves B, but the stored ID names A.
  s.invoices=[{id:'SYN-SPLIT',type:'進項',sourceId:a.id,party:b.vendorName,sourceNo:b.payableNo,
    amount:b.amount,number,date,status:'已開票'}];
  const split=await boot(s);
  assert.equal(split.call('invoiceRows').find(i=>i.id==='SYN-SPLIT').sourceId,b.id);
  for(const p of [a,b])await blocked(split,[add,pay(p.id)],/進項發票/);
}
async function run(){
  if(process.argv.includes('--baseline')){
    assert.equal(createHash('sha256').update(source).digest('hex'),'ea6fc3de7b93427c746cf58c1e7bd82a8db32854f9a8ee8e7f1bde4633a54787');
    return original(true);
  }
  await original(false);await installments();await existing();await queued();
  await identities();await history();await aliases();await oldSources();
  console.log('PASS duplicate input invoice checks, payment protection, queue, replay, reversals and legacy controls');
}
run().catch(e=>{console.error(e);process.exitCode=1});
