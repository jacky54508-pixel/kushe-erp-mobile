'use strict';
// Use public Store calls only. The ledger is clean in every identity scenario.
const {assert,baseline,boot,seed,bank,alt,tickets,ticket,deposit,save,clear,cancel,
  summary,unchanged,reload}=require('./fixture.cjs');
const tally={duplicatesBlocked:0,widthAccepted:0,legalPairs:0,warnings:0};
const refused=/票號|支票|重複|核對/;
const opposite=purpose=>purpose==='current'?'retention':'current';
async function first(purpose,status='pending',changes={}){
  const h=await boot(seed()),input=ticket(h,purpose,'first',changes),q=await save(h,input);
  assert.equal(q.number,input.number);
  assert.equal(q.issuerBank,input.issuerBank);
  if(status==='cleared')await clear(h,q.id,deposit(h,'first'));
  if(status==='cancelled')await cancel(h,q.id);
  return {h:await reload(h),q};
}
async function pair(h,q,r){
  const [a,b]=tickets(h.state());
  assert.notEqual(a.id,b.id);
  assert.equal(q.id,a.id);assert.equal(r.id,b.id);
  if(a.status==='pending')await clear(h,a.id,deposit(h,'first'));
  const request=deposit(h,'second',{bankId:alt});
  await clear(h,b.id,request);
  const z=await reload(h),s=z.state();
  const credited=tickets(s).filter(row=>row.status==='cleared');
  const count=purpose=>credited.filter(t=>(t.purpose||'current')===purpose).length;
  const n=a.status==='cancelled'?0:1;
  assert.deepEqual(summary(s),[count('current')*400,count('retention')*400,20000+n*400,5400,n+1]);
  assert.equal(credited.length,n+1);
  for(const row of credited){
    const matches=s.bankTransactions.filter(t=>t.chequeId===row.id);
    assert.equal(matches.length,1);
    assert.equal(matches[0].bankId,row.id===a.id?bank:alt);
    assert.equal(matches[0].chequeNumber,row.number);
    assert.equal(matches[0].sourceId,row.receiptId);
  }
  await unchanged(z,()=>clear(z,b.id,request));
}
async function duplicate(purpose,changes,{status='pending',cross=false,edit=false,width=false,prior={}}={}){
  const {h,q}=await first(purpose,status,prior),target=cross?opposite(purpose):purpose;
  const other=edit?await save(h,ticket(h,target,'other',{number:'ZZ00900'})):null;
  const input=ticket(h,target,'second',changes);
  const submit=()=>save(h,input,other?.id);
  if(baseline&&width){
    await pair(h,q,await submit());
    tally.widthAccepted++;
  }else{
    await unchanged(h,submit,refused);
    const after=tickets((await reload(h)).state());
    assert.equal(after.length,edit?2:1);
    assert.equal(after[0].status,status);
    if(edit)assert.equal(after[1].number,'ZZ00900');
    tally.duplicatesBlocked++;
  }
}
async function legal(purpose,changes,{cross=false,warning=false,prior={},status='pending'}={}){
  const {h,q}=await first(purpose,status,prior);
  const request=ticket(h,cross?opposite(purpose):purpose,'second',changes);
  if(!baseline&&warning){
    const before=h.state();
    const hint=h.call('receivableChequeHint',{number:request.number,issuerBank:request.issuerBank},'');
    assert.match(hint,/票號|支票|核對/);
    assert.ok(!h.call('receivableChequeHint',request,q.id),'A ticket cannot warn about itself');
    assert.deepEqual(h.state(),before);assert.equal(h.commits.length,0);tally.warnings++;
  }
  await pair(h,q,await save(h,request));
  tally.legalPairs++;
}
async function run(purpose){
  for(const variant of [{},{number:' a b 0 0123 '},{issuerBank:''},{issuerBank:'合成 a 行'}])
    await duplicate(purpose,variant);
  await duplicate(purpose,{}, {prior:{issuerBank:''}});
  for(const status of ['pending','cleared','cancelled']){
    for(const cross of [false,true]){
      await duplicate(purpose,{number:'AB００１２３'},{width:true,status,cross});
      await duplicate(purpose,{number:'ａ Ｂ0０1２3'},{width:true,status,cross,edit:true});
    }
  }
  await duplicate(purpose,{number:'ＡＢ００１２３'},{width:true});
  await duplicate(purpose,{issuerBank:'合成Ａ行'},{width:true});
  await duplicate(purpose,{}, {prior:{number:'ＡＢ００１２３'},width:true});
  await duplicate(purpose,{}, {cross:true,status:'cleared'});
  await duplicate(purpose,{}, {status:'cancelled'});
  await legal(purpose,{number:'AB123'});
  await legal(purpose,{number:'AB00124'});
  await legal(purpose,{issuerBank:'合成B行'});
  await legal(purpose,{issuerBank:'合成B行'},{cross:true,status:'cleared'});
  await legal(purpose,{issuerBank:'合成銀行002分行'},{prior:{issuerBank:'合成銀行001分行'}});
  await legal(purpose,{issuerBank:'甲銀行中區分行'},{prior:{issuerBank:'甲銀行'},warning:true});
  await legal(purpose,{number:'AB-00123'},{warning:true});
  // A valid edit is still available after another issuer has cleared this number.
  const {h,q}=await first(purpose,'cleared');
  const other=await save(h,ticket(h,purpose,'other',{number:'ZZ00900'}));
  const edit=ticket(h,purpose,'edit',{issuerBank:'合成B行'});
  await pair(h,q,await save(h,edit,other.id));tally.legalPairs++;
}
(async()=>{
  for(const purpose of ['current','retention'])await run(purpose);
  assert.deepEqual(tally,{duplicatesBlocked:baseline?14:44,widthAccepted:baseline?30:0,
    legalPairs:16,warnings:baseline?0:4});
  console.log(baseline?'BASELINE width aliases reproduced':'PASS cheque identity and independent issuers',tally);
})().catch(e=>{console.error(e);process.exitCode=1});
