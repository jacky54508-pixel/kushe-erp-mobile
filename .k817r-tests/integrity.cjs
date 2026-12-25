'use strict';
// Run from the repository root. --baseline uses the unmodified PR #222 checkout.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,bank,newSeed,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const bill='SYN-K30-BILL-C',receivableId=bill+'-AR',alt='SYN-ALT';
const hand='completeEmployeeCashHandover',undo='cancelEmployeeCashHandover',remove='deleteReceipt';
const original={receivableId,date:'2026-11-30',amount:400,collectionType:'employee_cash',
  collectorEmployeeId:'SYN-W',idempotencyKey:'SYN-1'};
const next='2026-12-02';
const stats={duplicate:0,stopped:0,residue:0,chronology:0,blockedWrites:0};
function seed(){
  const s=newSeed();
  for(const [k,id] of Object.entries({billings:bill,receivables:receivableId,projects:'SYN-K30-PROJECT-C',banks:bank}))
    s[k]=s[k].filter(x=>x.id===id);
  for(const k of ['invoices','receipts','retentionReceipts','bankTransactions','salaryPayments','payroll','attendance',
    'commissions','dailyLogs','payments','payables','materialUsages','commissionSettlements'])s[k]=[];
  s.meta={};s.employees=[{id:'SYN-W',name:'合成員工'}];
  s.banks.push({id:alt,name:'合成乙行',openingBalance:5000,balance:5000,income:0,expense:0});
  return s;
}
function inspect(h,received,a,b,tx){
  const s=h.state();
  assert.deepEqual([s.receivables[0].received,...s.banks.map(x=>x.balance),s.bankTransactions.length],[received,a,b,tx]);
  assert.equal(new Set(s.bankTransactions.map(t=>t.id)).size,tx);
  assert.deepEqual(h.prohibited,[]);
}
const preview=(h,op,id)=>h.call('reversalReview',op,id,h.state()).snapshot;
const submit=(h,op,id,values)=>h.call(op,id,{...values,expectedReversalSnapshot:preview(h,op,id)});
async function refused(h,id,op,values={}){
  const before=h.state(),count=h.commits.length;
  if(op!=='updateReceipt')assert.throws(()=>preview(h,op,id),/代收|繳回|核對|銀行|流水|請款/);
  // No client-side snapshot. The Store must independently reject the request.
  await assert.rejects(h.call(op,id,values),/代收|繳回|核對|銀行|流水|請款/);
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,count);assert.deepEqual(h.prohibited,[]);
  stats.blockedWrites++;
}
async function matrix(date){
  const h=await boot(seed()),{id}=await h.call('addReceipt',original);
  const pending=h.state(),deposit={date,bankId:bank};
  const fresh=preview(h,hand,id);
  await submit(h,hand,id,deposit);
  const paid=h.state(),tx=paid.bankTransactions[0];
  inspect(h,400,20400,5000,1);
  await assert.rejects(h.call(hand,id,deposit),/重複|已完成/);
  assert.deepEqual(h.state(),paid);
  // Same amount/date, distinct receipt IDs, both valid.
  const r2=await h.call('addReceipt',{...original,idempotencyKey:'SYN-2'});
  await submit(h,hand,r2.id,deposit);inspect(h,800,20800,5000,2);
  await submit(h,undo,r2.id);inspect(h,800,20400,5000,1);
  assert.deepEqual(h.state().bankTransactions,[tx]);
  for(const variant of ['receipt-only','source-only','both-missing','both-invalid','handover-id-only']){
    const d=record(paid);d.receipts=record(pending.receipts);
    const t=d.bankTransactions[0];
    if(variant!=='receipt-only')delete t.receiptId;
    if(variant!=='source-only')delete t.sourceId;
    if(variant==='both-invalid')t.receiptId=t.sourceId='SYN-ORPHAN';
    if(variant==='handover-id-only')d.receipts[0].handoverTransactionId=t.id;
    const z=await boot(d),before=z.state();
    if(baseline){
      const reproduced=variant.startsWith('both')||variant==='handover-id-only'&&date===original.date;
      let error;
      try{await submit(z,hand,id,deposit)}catch(e){error=e}
      assert.equal(!error,reproduced,variant);
      if(reproduced){inspect(await boot(z.state()),400,20800,5000,2);stats.duplicate++}
      else{assert.deepEqual(z.state(),before);stats.stopped++}
    }else{
      await refused(z,id,hand,deposit);
      await refused(z,id,remove);
      await refused(z,id,'updateReceipt',{amount:500,date:original.date});
      // Receipt untouched after opening, but a previously disconnected credit has appeared.
      await assert.rejects(z.call(hand,id,{bankId:alt,date,expectedReversalSnapshot:fresh}));
      assert.deepEqual(z.state(),before);assert.equal(z.commits.length,0);
      inspect(await boot(z.state()),400,20400,5000,1);stats.stopped++;
    }
    assert.deepEqual(z.prohibited,[]);
  }
  return {id,pending,paid};
}
async function boundaries({id,pending,paid}){
  const deposit={date:next,bankId:alt};
  for(const key of ['handedOverAt','handoverBankId','handoverTransactionId']){
    const s=record(pending);s.receipts[0][key]=paid.receipts[0][key];
    const z=await boot(s);
    if(baseline){await submit(z,hand,id,deposit);inspect(z,400,20000,5400,1)}
    else{
      await refused(z,id,hand,deposit);await refused(z,id,remove);
      await refused(z,id,'updateReceipt',{amount:500,date:original.date});
      const incomplete=record(paid);delete incomplete.receipts[0][key];
      await refused(await boot(incomplete),id,undo);
    }
    stats.residue++;
  }
  for(const early of [true,false]){
    const d=record(paid),r=d.receipts[0];
    if(early)r.handedOverAt=d.bankTransactions[0].date='2026-11-28';
    else r.collectedAt='2026-12-05';
    const z=await boot(d);
    if(baseline){await submit(z,undo,id);inspect(z,400,20000,5000,0)}
    else{await refused(z,id,undo);await refused(z,id,remove)}
    stats.chronology++;
  }
  if(baseline)return;
  for(const [initial,op] of [[pending,hand],[paid,undo]]){
    for(const missing of [true,false]){
      const s=record(initial);
      s.employees.push({id:'SYN-B',name:s.employees[0].name});
      if(missing)s.receipts[0].collectorEmployeeName='';
      else s.receipts[0].collectorEmployeeId='SYN-B';
      await refused(await boot(s),id,op,deposit);
    }
  }
  for(const name of ['合成員工','合成乙']){
    const s=record(pending);
    s.employees.push({id:'SYN-B',name});
    const edited=await boot(s);
    await edited.call('updateReceipt',id,{collectorEmployeeId:'SYN-B',expectedCollectorName:name});
    const row=edited.state().receipts[0];
    assert.equal(row.collectorEmployeeId,'SYN-B');
    assert.equal(JSON.parse(row.requestFingerprint).collectorEmployeeId,'SYN-B');
    const moved=await boot(edited.state());
    await submit(moved,hand,id,deposit);inspect(moved,400,20000,5400,1);
    const after=await boot(moved.state());
    await submit(after,undo,id);inspect(after,400,20000,5000,0);
    assert.equal(after.state().receipts[0].collectorEmployeeId,'SYN-B');
  }
  for(const key of ['receivableId','billingId','sourceNo','none']){
    const s=record(paid);s.receipts=record(pending.receipts);
    const tx=s.bankTransactions[0];delete tx.sourceId;delete tx.receiptId;delete tx.sourceType;
    for(const k of ['receivableId','billingId','sourceNo'])if(key!==k)tx[k]='SYN-OTHER';
    const z=await boot(s);
    if(key!=='none')await refused(z,id,hand,deposit);
    else{await submit(z,hand,id,deposit);inspect(z,400,20400,5400,2)}
  }
  const shared=record(paid),r=shared.receipts[0];
  shared.receipts.push({...pending.receipts[0],id:'SYN-OTHER',idempotencyKey:'SYN-OTHER',handoverTransactionId:r.handoverTransactionId});
  shared.receivables[0].received+=400;
  await refused(await boot(shared),id,undo);
  const legacy=record(pending);delete legacy.receipts[0].collectedAt;
  const z=await boot(legacy);
  await submit(z,hand,id,deposit);inspect(z,400,20000,5400,1);
  await submit(z,undo,id);inspect(z,400,20000,5000,0);
  await submit(z,remove,id);inspect(z,0,20000,5000,0);
  delete legacy.receipts[0].requestFingerprint;
  delete legacy.receipts[0].collectorEmployeeName;
  const old=await boot(legacy);
  await submit(old,hand,id,deposit);inspect(old,400,20000,5400,1);
  await submit(old,undo,id);inspect(old,400,20000,5000,0);
}
async function damagedEvidence({id,pending,paid}){
  const deposit={date:next,bankId:alt};
  // The old posting was on a different bank. A missing receipt link, damaged
  // transaction kind or incomplete AR does not make the old credit disappear.
  for(const variant of ['unknown','missing','padded-no','bill-no','bill-id']){
    const s=record(paid),tx=s.bankTransactions[0],ar=s.receivables[0];
    s.receipts=record(pending.receipts);
    delete tx.sourceId;delete tx.receiptId;
    if(variant==='unknown'||variant==='missing'){
      delete tx.category;delete tx.paymentMethod;delete tx.sourceType;
      if(variant==='unknown')tx.sourceType='SYN-UNKNOWN';
    }else{
      delete tx.receivableId;
      if(variant==='bill-id'){delete ar.billingId;delete tx.sourceNo}
      else{
        delete tx.billingId;
        if(variant==='bill-no')delete ar.sourceNo;
        else tx.sourceNo='  '+tx.sourceNo+'  ';
      }
    }
    const z=await boot(s);
    await refused(z,id,hand,deposit);
    await refused(z,id,remove);
    inspect(await boot(z.state()),400,20400,5000,1);
  }
  // Even when all balances and the two collection dates agree with each
  // other, the original recorded intent can contradict them.
  for(const variant of ['malformed','amount','date']){
    const s=record(pending),r=s.receipts[0];
    if(variant==='malformed'){
      r.requestFingerprint='{';
      s.employees.push({id:'SYN-B',name:r.collectorEmployeeName});
      r.collectorEmployeeId='SYN-B';
    }else if(variant==='amount'){
      r.cashAmount=r.amount=r.settlementAmount=s.receivables[0].received=550;
    }else r.collectedAt=r.date='2026-11-29';
    const z=await boot(s);
    await refused(z,id,hand,deposit);
    await refused(z,id,'updateReceipt',{note:'SYN'});
    await refused(z,id,remove);
  }
  // A same-day handover otherwise passes the ordinary transfer date check.
  for(const type of [undefined,'bank']){
    const s=record(paid);s.receipts[0].collectionType=type;
    const z=await boot(s);
    await refused(z,id,'updateReceipt',{amount:550});
    await refused(z,id,remove);
  }
  for(const [key,value] of [['category','應收收款'],['paymentMethod','銀行轉帳']]){
    const s=record(paid);s.bankTransactions[0][key]=value;
    const z=await boot(s);
    await refused(z,id,undo);
    await refused(z,id,remove);
  }
  const ordinary=await boot(seed());
  const row=await ordinary.call('addReceipt',{receivableId,amount:400,bankId:bank,
    date:original.date,idempotencyKey:'SYN-BANK'});
  for(const variant of ['status','ledger']){
    const s=ordinary.state();
    if(variant==='status')s.receipts[0].handoverStatus='completed';
    else Object.assign(s.bankTransactions[0],{category:'員工代收繳回',paymentMethod:'員工現金繳回'});
    const z=await boot(s);
    await refused(z,row.id,'updateReceipt',{amount:550});
    await refused(z,row.id,remove);
  }
  await ordinary.call('updateReceipt',row.id,{amount:550});inspect(ordinary,550,20550,5000,1);
  await submit(ordinary,remove,row.id);inspect(ordinary,0,20000,5000,0);
  const mixed=await boot(pending);
  await mixed.call('addReceipt',{receivableId,amount:400,bankId:bank,date:original.date,idempotencyKey:'SYN-BANK'});
  const conflict=mixed.state();
  conflict.bankTransactions[0].category='員工代收繳回';
  await refused(await boot(conflict),id,hand,deposit);
  await submit(mixed,hand,id,deposit);inspect(mixed,800,20400,5400,2);
}
async function independentCredits(){
  const s=seed(),otherBill=record(s.billings[0]),otherAR=record(s.receivables[0]);
  // A shared display number alone must not block two independently linked bills.
  otherBill.id=otherAR.billingId='SYN-OTHER';otherBill.receivableId=otherAR.id='SYN-OTHER-AR';
  otherBill.lines[0].id='SYN-OTHER-LINE';s.billings.push(otherBill);s.receivables.push(otherAR);
  assert.ok(otherAR.sourceNo&&otherAR.sourceNo===s.receivables[0].sourceNo);
  const h=await boot(s),one=await h.call('addReceipt',original);
  const two=await h.call('addReceipt',{...original,receivableId:otherAR.id,idempotencyKey:'SYN-OTHER'});
  await submit(h,hand,one.id,{bankId:bank,date:next});
  const first=h.state().bankTransactions[0],reloaded=await boot(h.state());
  await submit(reloaded,hand,two.id,{bankId:alt,date:next});inspect(reloaded,400,20400,5400,2);
  assert.equal(reloaded.state().receivables[1].received,400);
  await submit(reloaded,undo,two.id);inspect(reloaded,400,20400,5000,1);
  assert.deepEqual(reloaded.state().bankTransactions,[first]);
  // Retention on this same bill, date, bank and amount remains independent.
  const mixed=await boot(seed()),cash=await mixed.call('addReceipt',original);
  await mixed.call('addRetentionReceipt',{receivableId,date:next,bankId:bank,amount:400,idempotencyKey:'SYN-RET'});
  const before=mixed.state();
  await submit(mixed,hand,cash.id,{bankId:bank,date:next});inspect(mixed,400,20800,5000,2);
  await submit(mixed,undo,cash.id);inspect(mixed,400,20400,5000,1);
  assert.deepEqual(mixed.state().bankTransactions,before.bankTransactions);
  assert.deepEqual(mixed.state().retentionReceipts,before.retentionReceipts);
  assert.equal(mixed.state().receivables[0].retentionReceived,400);
}
(async()=>{
  const sameDay=await matrix(original.date);await boundaries(await matrix(next));
  if(!baseline){await damagedEvidence(sameDay);await independentCredits()}
  assert.deepEqual([stats.duplicate,stats.stopped,stats.residue,stats.chronology],baseline?[5,5,3,2]:[0,10,3,2]);
  console.log(baseline?'BASELINE duplicate handovers reproduced':'PASS employee handover integrity',stats);
})().catch(e=>{console.error(e);process.exitCode=1});
