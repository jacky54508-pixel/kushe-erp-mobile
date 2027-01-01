'use strict';
// Tests stale replay dates and detached cheque evidence on private copies only.
const {assert,baseline,boot,seed,bank,ar,tickets,ticket,deposit,save,clear,unchanged,summary}=
  require(process.cwd()+'/.k817t-tests/fixture.cjs');
const fs=require('node:fs'),vm=require('node:vm');
async function missingCredit(){
  const h=await boot(seed());
  const terms={receivableId:ar,amount:500,bankId:bank,date:'2026-11-30',fee:5,
    feePayer:'company',paymentMethod:'銀行轉帳',idempotencyKey:'SYN-retry'};
  await h.call('addReceipt',terms);
  for(const defect of ['clean','padded','linked']){
    const s=h.state();
    s.bankTransactions=[];
    s.banks=seed().banks;
    if(defect==='padded')s.receipts[0].date=' '+terms.date;
    if(defect==='linked')s.receipts[0].chequeId='SYN-detached';
    const copy=await boot(s),retry=()=>copy.call('addReceipt',terms);
    if(!baseline&&defect!=='clean'){
      await unchanged(copy,retry,/日期|核對|支票/);
      assert.deepEqual(copy.state(),s);
      continue;
    }
    await retry();
    assert.equal(copy.state().bankTransactions[0].date,s.receipts[0].date);
    assert.deepEqual(summary(copy.state()),[500,0,20495,5000,1]);
    assert.equal(copy.commits.length,1);
    if(defect==='clean')await unchanged(copy,retry);
    assert.deepEqual(copy.prohibited,[]);
  }
}
function review(h){
  const data=h.state(),store={getState:()=>data};
  for(const m of ['num','businessDate','receivableChequeRows','receivableChequeIssue',
    'receiptCashAmount','receiptSettlementAmount','employeeCashCollectionDate','employeeCashRecordIssue'])
    store[m]=(...args)=>h.call(m,...args);
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register(){}}};
  vm.runInNewContext(fs.readFileSync('assets/js/banks.js','utf8'),
    {window,document:{addEventListener(){}},console},{timeout:3000});
  const result=window.KusheBanks.receiptReview(data);
  assert.deepEqual(data,h.state());
  return result.chequeIssues.length;
}
async function detached(purpose){
  const h=await boot(seed()),q=await save(h,ticket(h,purpose,'first'));
  const pending=h.state(),request=deposit(h,'credit');
  await clear(h,q.id,request);
  for(const padded of [true,false]){
    const s=h.state(),tx=s.bankTransactions[0],method=padded?'　支票 ':'支票';
    const r=(purpose==='current'?s.receipts:s.retentionReceipts)[0];
    for(const item of [tx,r]){
      for(const key of ['chequeId','chequeNumber','chequeDueDate','chequeReceivedDate'])delete item[key];
      item.paymentMethod=method;
    }
    delete s.receivables[0].receivableCheques;
    // A clearance key is evidence of a ticket. Historical method alone is not.
    const check=baseline&&padded?0:1;
    assert.equal(review(await boot(s)),check);
    for(const item of [tx,r]){delete item.idempotencyKey;delete item.requestFingerprint}
    assert.equal(review(await boot(s)),0);
    delete tx.sourceType;
    s.receipts=[];s.retentionReceipts=[];
    s.receivables=pending.receivables;
    const z=await boot(s);
    assert.equal(review(z),check);
    const issue=z.call('receivableChequeIssue',ar,tickets(s)[0].id);
    assert.equal(Boolean(issue),Boolean(check));
    if(check)await unchanged(z,()=>clear(z,q.id,deposit(z,'second')),/支票|核對/);
    assert.equal(z.commits.length,0);
    assert.deepEqual(z.prohibited,[]);
  }
}
(async()=>{
  await missingCredit();
  for(const purpose of ['current','retention'])await detached(purpose);
  console.log(baseline?'BASELINE padded date copied, detached ticket missed':'PASS validated recovery, replay, detached credits and historical controls');
})().catch(e=>{console.error(e);process.exitCode=1});
