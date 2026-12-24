'use strict';
// Run from the selected version's root. The fixture disallows network and persistent writes.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const bill='SYN-K30-BILL-C',ar=bill+'-AR',date='2026-11-20';
const common={date,receivableId:ar,bankId:bank,feePayer:'company',paymentMethod:'銀行轉帳'};
const current={...common,amount:500,fee:15,idempotencyKey:'SYN-AR'};
const retained={...common,amount:300,fee:10,idempotencyKey:'SYN-RET'};
const account=s=>s.banks.find(b=>b.id===bank);
const ledger=s=>s.receivables.find(a=>a.id===ar);
const entries=s=>s.bankTransactions.filter(t=>t.bankId===bank);
const summary=s=>[account(s).balance,ledger(s).received,ledger(s).retentionReceived,entries(s).length];
const totals={blocked:0,reproduced:0};
async function refused(h,action){
  const before=h.state(),n=h.commits.length;
  await assert.rejects(action,/銀行|流水|收款|原單|入帳|保留款|請款|核對/);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
  totals.blocked++;
}
async function posted(kind,input){
  const h=await boot(newSeed());
  const row=await h.call('add'+kind,input);
  assert.deepEqual(h.prohibited,[]);
  return {original:h.state(),row};
}
async function missing(){
  const {original,row}=await posted('Receipt',current);
  assert.deepEqual(summary(original),[20485,500,0,1]);
  for(const damage of ['both','noSource','noPointer','onlyId','onlySource']){
    const copy=record(original),[tx]=entries(copy);
    if(damage==='noPointer')delete copy.receipts.find(r=>r.id===row.id).bankTransactionId;
    else if(damage!=='onlySource')tx.id='SYN-OTHER-TX';
    if(damage==='noSource')delete tx.sourceId;
    else if(damage!=='onlyId')tx.sourceId='SYN-OTHER-ROW';
    const h=await boot(copy),retry=()=>h.call('addReceipt',current);
    if(baseline&&!damage.startsWith('only')){
      await retry();
      assert.deepEqual(summary(h.state()),[20970,500,0,2]);
      assert.equal(h.state().receipts.filter(r=>r.receivableId===ar).length,1);
      totals.reproduced++;
    }else await refused(h,retry);
  }
  if(baseline)return;
  const copy=record(original);
  copy.bankTransactions=copy.bankTransactions.filter(t=>t.id!==row.bankTransactionId);
  const stale=await boot(copy);
  await refused(stale,()=>stale.call('addReceipt',current));
  // The linked credit really is absent, and income and balance do not yet include it.
  Object.assign(account(copy),{income:0,balance:20000});
  const h=await boot(copy);
  for(let i=0;i<2;i++)assert.equal((await h.call('addReceipt',current)).id,row.id);
  assert.deepEqual(summary(h.state()),[20485,500,0,1]);
  assert.equal(h.commits.length,1);
  assert.deepEqual(h.prohibited,[]);
}
async function verify(kind,input){
  const {original,row}=await posted(kind,input);
  const retention=kind==='RetentionReceipt',field=retention?'retentionReceipts':'receipts';
  const next={...input,date:'2026-12-07',amount:retention?400:650,feePayer:'counterparty',idempotencyKey:'SYN-NEXT'};
  for(const key of ['project','customer','sourceNo','amount','billingId','duplicate','sourceId']){
    const copy=record(original),[tx]=entries(copy),balance=account(copy);
    if(key==='duplicate'){
      copy.bankTransactions.push({...tx,id:'SYN-DUP'});
      balance.income+=tx.amount;balance.balance+=tx.amount;
    }else if(key==='amount'){
      tx.amount--;tx.actualCredit--;tx.netAmount--;balance.balance--;balance.income--;
    }else tx[key]='SYN-OTHER';
    const overwritten=key==='project'||key==='customer'||retention&&key==='sourceNo';
    for(const [verb,args] of [['add',[next]],['update',[row.id,{...input,amount:input.amount+100}]],
      ['delete',[row.id]],['update',[row.id,{...input,note:'合成備註'}]]]){
      const h=await boot(copy),action=()=>h.call(verb+kind,...args);
      if(!baseline||verb!=='add'&&!overwritten){await refused(h,action);continue}
      await action();
      assert.equal(h.commits.length,1);
      const s=h.state();
      if(verb==='update')assert.equal(entries(s)[0][key],entries(original)[0][key]);
      if(verb==='delete')assert.deepEqual(summary(s),[20000,0,0,0]);
      if(verb==='add')assert.equal(entries(s).length,entries(copy).length+1);
      totals.reproduced++;
    }
  }
  if(baseline)return;
  // Optional aliases may be missing, but must not contradict the original AR.
  for(const key of ['projectId','customerId','receivableId',retention?'receiptId':'retentionReceiptId']){
    const copy=record(original);
    entries(copy)[0][key]='SYN-OTHER';
    const h=await boot(copy);
    await refused(h,()=>h.call('add'+kind,next));
    await refused(h,()=>h.call('update'+kind,row.id,{...input,note:'合成備註'}));
    await refused(h,()=>h.call('delete'+kind,row.id));
  }
  // Protect the otherwise valid owner when another receipt also claims its entry.
  const shared=record(original);
  const other=retention?shared.receipts[0]:shared.retentionReceipts[0];
  other.bankTransactionId=row.bankTransactionId;
  const ambiguous=await boot(shared);
  await refused(ambiguous,()=>ambiguous.call('add'+kind,next));
  await refused(ambiguous,()=>ambiguous.call('update'+kind,row.id,{...input,note:'只改備註'}));
  await refused(ambiguous,()=>ambiguous.call('delete'+kind,row.id));
  const damaged=record(original);
  entries(damaged)[0].project='SYN-OTHER';
  const independent=await boot(damaged);
  await independent.call('add'+kind,{...next,receivableId:'SYN-K30-BILL-B-AR'});
  assert.equal(entries(independent.state()).length,2);
  assert.deepEqual(independent.prohibited,[]);
  const legacy=record(original);
  delete legacy[field].find(r=>r.id===row.id).requestFingerprint;
  for(const key of ['project','customer','sourceNo'])delete entries(legacy)[0][key];
  const h=await boot(legacy);
  const same={...input,idempotencyKey:'SYN-SECOND'};
  const second=await h.call('add'+kind,same);
  assert.notEqual(second.id,row.id);
  const before=h.state();
  assert.equal((await h.call('add'+kind,same)).id,second.id);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,1);
  assert.equal(account(before).balance,20000+2*(input.amount-input.fee));
  await h.call('delete'+kind,row.id);
  assert.deepEqual(summary(h.state()),summary(original));
  await h.call('delete'+kind,second.id);
  assert.deepEqual(summary(h.state()),[20000,0,0,0]);
  assert.deepEqual(h.prohibited,[]);
}
(async()=>{
  await missing();
  await verify('Receipt',current);
  await verify('RetentionReceipt',retained);
  assert.equal(totals.reproduced,baseline?32:0);
  console.log('PASS K81.7H synthetic receipts',totals);
})().catch(e=>{console.error(e);process.exitCode=1});
