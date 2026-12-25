'use strict';
// Match K81.7S using the actual transaction coordinator and isolated synthetic copies.
// --baseline reproduces specific failures on K81.7R, never counts them as successes.
const {assert,baseline,boot,seed,record,bank,alt,ar,later,snapshot,tickets,ticket,deposit,save,
  clear,cancel,summary,unchanged,reload}=require('./fixture.cjs');
const row=s=>tickets(s)[0];
const problem=/支票|票據|票號|核對|關聯|入帳|銀行|收款|流水|重複|沖銷|原單|變動|收回/;
const ledger=purpose=>purpose==='retention'?'retentionReceipts':'receipts';
const start=[0,0,20000,5000,0];
const stats={};
async function snapshots(purpose){
  const h=await boot(seed()),input=ticket(h,purpose,'first');
  const [one,two]=await Promise.all([save(h,input),save(h,input)]);
  assert.equal(one.id,two.id);assert.equal(h.commits.length,1);
  const {id}=one,pending=h.state(),request=deposit(h,'first');
  const [a,b]=await Promise.all([clear(h,id,request),clear(h,id,request)]);
  assert.equal(a.bankTransactionId,b.bankTransactionId);assert.equal(h.commits.length,2);
  const z=await reload(h),paid=z.state();
  assert.deepEqual(summary(paid),purpose==='current'?[400,0,20400,5000,1]:[0,400,20400,5000,1]);
  await unchanged(z,()=>clear(z,id,request));
  await unchanged(z,()=>clear(z,id,{...request,idempotencyKey:'SYN-OTHER'}),problem);
  await unchanged(z,()=>clear(z,id,{...request,bankId:alt}),problem);
  return {id,purpose,pending,request,paid};
}
function bankOnly({pending,paid}){
  const s=record(pending);s.banks=record(paid.banks);s.bankTransactions=record(paid.bankTransactions);
  return s;
}
async function orphaned(source,result){
  const {purpose,id,request}=source,ret=purpose==='retention';
  const weak=tx=>{for(const k of ['sourceId','receiptId','retentionReceiptId','billingId',
    'receivableId','sourceNo'])delete tx[k]};
  // Each entry lists which parent behavior to reproduce, then isolates the missing links.
  const variants=[
    ['intact transaction',false,()=>{}],
    ['no source type',!ret,tx=>delete tx.sourceType],
    ['number and AR',true,tx=>{
      for(const k of ['sourceType','sourceId','receiptId','retentionReceiptId','chequeId'])delete tx[k];
    }],
    ['cheque ID only',!ret,tx=>{weak(tx);delete tx.chequeNumber}],
    ['number only',true,tx=>{weak(tx);delete tx.chequeId}],
    ['wrong source type',true,tx=>{tx.sourceType=ret?'receivable_receipt':'retention_receipt';delete tx.chequeId}]
  ];
  for(const [name,vulnerable,change] of variants){
    const s=bankOnly(source);change(s.bankTransactions[0]);
    const h=await boot(s),input=deposit(h,'second',{bankId:alt,date:later});
    assert.deepEqual(summary(h.state()),[0,0,20400,5000,1]);
    if(baseline)assert.equal(input.expectedSnapshot,request.expectedSnapshot,name);
    else await unchanged(h,()=>clear(h,id,{...input,expectedSnapshot:request.expectedSnapshot}),problem);
    // A fresh form on the already damaged snapshot must also refuse the credit.
    if(baseline&&vulnerable){
      await clear(h,id,input);
      const after=(await reload(h)).state();
      assert.deepEqual(summary(after),ret?[0,400,20400,5400,2]:[400,0,20400,5400,2],name);
      assert.equal(h.commits.length,1);result.doubleCredits++;
    }else{
      await unchanged(h,()=>clear(h,id,input),problem);
      assert.deepEqual((await reload(h)).state(),s);result.orphanStops++;
    }
  }
}
async function pendingLinks(source,result){
  const {id,pending,paid,purpose}=source,ret=purpose==='retention';
  const status=record(paid);row(status).status='pending';
  const linked=record(paid);linked.receivables[0].receivableCheques=record(tickets(pending));
  const legacy=record(linked);delete legacy[ledger(purpose)][0].idempotencyKey;
  const missing=bankOnly(source);delete missing.bankTransactions[0].sourceType;delete missing.bankTransactions[0].chequeId;
  const residual=record(pending);row(residual).bankTransactionId=row(paid).bankTransactionId;
  const variants={status,linked,legacy,bank:bankOnly(source),missing,residual};
  for(const [name,s] of Object.entries(variants)){
    for(const action of ['edit','cancel','clear']){
      const h=await boot(s);
      const submit={
        edit:()=>save(h,ticket(h,purpose,'edit',{amount:550}),id),
        cancel:()=>cancel(h,id),
        clear:()=>clear(h,id,deposit(h,'second',{date:later,bankId:alt}))
      }[action];
      const allowedOnParent=action!=='clear'||name==='missing'||(!ret&&['legacy','residual'].includes(name));
      if(!baseline||!allowedOnParent){
        await unchanged(h,submit,problem);result.pendingStops++;
        assert.deepEqual((await reload(h)).state(),s);
        continue;
      }
      await submit();
      const z=await reload(h),after=z.state();assert.equal(h.commits.length,1);
      if(action==='clear'){
        const prior=summary(s);prior[ret?1:0]+=400;prior[3]+=400;prior[4]++;
        assert.deepEqual(summary(after),prior);assert.equal(row(after).status,'cleared');
      }else{
        assert.equal(row(after).status,action==='edit'?'pending':'cancelled');
        assert.equal(z.call('receivableChequeCapacity',ar,purpose).reserved,action==='edit'?550:0);
        for(const field of ['banks','bankTransactions','receipts','retentionReceipts'])
          assert.deepEqual(after[field],s[field]);
      }
    }
  }
}
async function residualEvidence(source){
  const {id,purpose,paid,pending}=source,ret=purpose==='retention';
  const orphan=bankOnly(source),tx=orphan.bankTransactions[0];
  for(const k of ['chequeId','chequeNumber','sourceType','chequeDueDate'])delete tx[k];
  assert.equal(tx.paymentMethod,'支票');assert.equal(tx.receivableId,ar);
  const variants=[orphan];
  for(const patch of [{fee:15},{feePayer:'company'},{clearNote:'SYN-prior-clearance'}]){
    const s=record(pending);Object.assign(row(s),patch);variants.push(s);
  }
  for(const s of variants){
    for(const action of ['edit','cancel','clear']){
      const h=await boot(s);
      const work={edit:()=>save(h,ticket(h,purpose,'edit',{amount:550}),id),
        cancel:()=>cancel(h,id),clear:()=>clear(h,id,deposit(h,'retry',{bankId:alt,date:later}))}[action];
      if(baseline){
        await work();assert.equal(h.commits.length,1);
        const after=(await reload(h)).state();
        const expected=summary(s);
        if(action==='clear'){expected[ret?1:0]+=400;expected[3]+=400;expected[4]++}
        assert.deepEqual(summary(after),expected);
      }else{
        assert.ok(h.call('receivableChequeIssue',ar,id));
        await unchanged(h,work,problem);
      }
    }
  }
  // An old cheque receipt and its credit still match one another without
  // modern ticket metadata. Neither belongs to the pending ticket.
  const old=record(paid);
  old.receivables[0].receivableCheques=record(tickets(pending));
  const receipt=old[ledger(purpose)][0];
  receipt.idempotencyKey='SYN-older-receipt';
  for(const item of [receipt,old.bankTransactions[0]])
    for(const k of ['chequeId','chequeNumber','chequeDueDate','chequeReceivedDate'])delete item[k];
  const other=record(orphan);
  Object.assign(other.bankTransactions[0],{receivableId:'SYN-OTHER-AR',billingId:'SYN-OTHER',sourceNo:'SYN-OTHER-NO'});
  const transfer=await boot(pending);
  await transfer.call(ret?'addRetentionReceipt':'addReceipt',{receivableId:ar,date:later,amount:400,
    paymentMethod:'銀行轉帳',bankId:bank,idempotencyKey:'SYN-transfer'});
  for(const s of [old,other,(await reload(transfer)).state()]){
    const h=await boot(s);
    if(!baseline)assert.ok(!h.call('receivableChequeIssue',ar,id));
    await clear(h,id,deposit(h,'independent',{bankId:alt,date:later}));
    const after=(await reload(h)).state(),expected=summary(s);
    expected[ret?1:0]+=400;expected[3]+=400;expected[4]++;
    assert.deepEqual(summary(after),expected);
    assert.deepEqual(after.bankTransactions.find(t=>t.id===s.bankTransactions[0].id),s.bankTransactions[0]);
  }
}
async function duplicatePending({id,pending,purpose}){
  // These rows predate the guard. No new registration should be required for it to work.
  for(const wide of [false,true]){
    const s=record(pending),other=await boot(seed()),number=wide?'ＡＢ００１２３':row(s).number;
    // Create each ticket separately so even its original registration intent is consistent.
    const {id:second}=await save(other,ticket(other,purpose,'other',{number}));
    assert.notEqual(id,second);assert.deepEqual(other.prohibited,[]);
    tickets(s).push(row(other.state()));
    let h=await boot(s);
    const accepted=baseline&&(purpose==='current'||wide);
    for(const key of [id,second]){
      const submit=()=>clear(h,key,deposit(h,key,{bankId:alt}));
      if(accepted)await submit();else await unchanged(h,submit,problem);
      h=await reload(h);
    }
    assert.deepEqual(summary(h.state()),accepted?
      (purpose==='current'?[800,0,20000,5800,2]:[0,800,20000,5800,2]):start);
  }
}
async function replay({purpose,id,paid,request},result){
  // Direct retries only. A previously cleared cheque does not offer another UI clearance.
  const key=ledger(purpose),ret=purpose==='retention';
  const changes={
    tx:q=>q.bankTransactionId='SYN-BAD',bank:q=>q.bankId=alt,fee:q=>q.fee=2,
    posted:q=>q.clearedDate=later,amount:q=>q.amount=q.reservedAmount=500,
    number:q=>q.number='SYN-BAD',due:q=>q.dueDate=later,received:q=>q.receivedDate=later,
    txCheque:(q,r,t)=>delete t.chequeId,txNumber:(q,r,t)=>delete t.chequeNumber,
    txDue:(q,r,t)=>t.chequeDueDate=later,txMethod:(q,r,t)=>t.paymentMethod='匯款',
    receiptDue:(q,r)=>r.chequeDueDate=later,receiptMethod:(q,r)=>r.paymentMethod='匯款',
    noReceipt:(q,r,t,s)=>s[key]=[],noTransaction:(q,r,t,s)=>s.bankTransactions=[]
  };
  for(const [name,change] of Object.entries(changes)){
    const s=record(paid);change(row(s),s[key][0],s.bankTransactions[0],s);
    const h=await boot(s);
    const accepted=baseline&&(ret?['due','received','txDue','txMethod','receiptDue'].includes(name):
      !['noReceipt','noTransaction'].includes(name));
    await unchanged(h,()=>clear(h,id,request),accepted?null:problem);
    if(accepted)result.replayAccepted++;else result.replayStops++;
  }
}
async function recovery(purpose){
  for(const action of ['register','edit','clear','cancel']){
    const h=await boot(seed());
    const id=action==='register'?'':(await save(h,ticket(h,purpose,'initial'))).id;
    const input=ticket(h,purpose,'retry',{amount:action==='edit'?550:400});
    const payment=deposit(h,'retry'),before=snapshot(h),count=h.commits.length;
    const work={register:()=>save(h,input),edit:()=>save(h,input,id),
      clear:()=>clear(h,id,payment),cancel:()=>cancel(h,id,before)}[action];
    h.fail(true);await unchanged(h,work,/Simulated storage failure/);h.fail(false);
    await work();assert.equal(h.commits.length,count+1);
    const s=(await reload(h)).state();
    assert.equal(tickets(s).length,1);assert.equal(row(s).amount,input.amount);
    assert.equal(row(s).status,({clear:'cleared',cancel:'cancelled'})[action]||'pending');
    assert.deepEqual(summary(s),action==='clear'?
      (purpose==='current'?[400,0,20400,5000,1]:[0,400,20400,5000,1]):start);
  }
  const h=await boot(seed()),{id}=await save(h,ticket(h,purpose,'editable'));
  const stale=deposit(h,'prior');
  await save(h,ticket(h,purpose,'edit',{amount:550,number:'AB00124'}),id);
  await unchanged(h,()=>clear(h,id,stale),problem);
  const request=deposit(h,'edited',{bankId:alt,date:later,fee:15});
  await clear(h,id,request);
  const z=await reload(h);await unchanged(z,()=>clear(z,id,request));
  assert.deepEqual(summary(z.state()),purpose==='current'?[550,0,20000,5535,1]:[0,550,20000,5535,1]);
}
(async()=>{
  for(const purpose of ['current','retention']){
    const result=stats[purpose]={doubleCredits:0,orphanStops:0,pendingStops:0,replayAccepted:0,replayStops:0};
    const source=await snapshots(purpose);
    await orphaned(source,result);
    await pendingLinks(source,result);
    await residualEvidence(source);
    await duplicatePending(source);
    await replay(source,result);
    await recovery(purpose);
    const ret=purpose==='retention';
    assert.deepEqual(result,baseline?
      {doubleCredits:ret?3:5,orphanStops:ret?3:1,pendingStops:ret?5:3,replayAccepted:ret?5:14,replayStops:ret?11:2}:
      {doubleCredits:0,orphanStops:6,pendingStops:18,replayAccepted:0,replayStops:16});
  }
  console.log(baseline?'BASELINE cheque link gaps reproduced':'PASS cheque linkage, retries and recovery',stats);
})().catch(e=>{console.error(e);process.exitCode=1});
