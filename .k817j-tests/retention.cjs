'use strict';
// Run from the selected Store root. Only synthetic receipts and an in-memory bank.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const script=new vm.Script(fs.readFileSync('assets/js/banks.js','utf8'));
const id='SYN-K30-BILL-C-AR',sourceNo='SYN-K30-NO-C';
const december={date:'2025-12-31',receivableId:id,amount:300,fee:10,bankId:bank,
  paymentMethod:'銀行轉帳',feePayer:'company',idempotencyKey:'SYN-RET-DEC'};
const next={...december,date:'2026-01-01',amount:400,feePayer:'counterparty',idempotencyKey:'SYN-RET-JAN'};
let checks=0,gaps=0;
function check(h,s,missing=false,existing=''){
  const prior=h.state(),before=record(s),commits=h.commits.length;
  const store={getState:()=>s};
  for(const name of ['num','businessDate','employeeCashCollectionDate','receiptSettlementAmount','receiptCashAmount'])
    store[name]=(...args)=>h.call(name,...args);
  const window={KuSheERPStore:store,KusheKpi:{register(){}},addEventListener(){}};
  script.runInNewContext({window,document:{addEventListener(){},querySelector(){return null},querySelectorAll(){return []}}},{timeout:4000});
  const review=window.KusheBanks.receiptReview(s);
  const issues=record(review.retentionIssues||[]);
  if(!baseline)assert.ok(Array.isArray(review.retentionIssues));
  if(existing)assert.ok(review.issues.some(i=>i.status===existing),JSON.stringify(review.issues));
  if(missing){
    gaps++;
    assert.equal(review.issues.length,0);
  }
  if(missing&&!baseline){
    assert.equal(issues.length,1);
    assert.deepEqual(Object.keys(issues[0]).sort(),['id','reason','sourceNo']);
    assert.equal(issues[0].id,id);
    assert.equal(issues[0].sourceNo,sourceNo);
    assert.match(issues[0].reason,/保留款收回月份待核對/);
    assert.doesNotMatch(issues[0].reason,/2025|2026/);
  }else assert.deepEqual(issues,[]);
  assert.deepEqual(s,before);
  assert.deepEqual(h.state(),prior);
  assert.equal(h.commits.length,commits);
  assert.deepEqual(h.prohibited,[]);
  checks++;
}
(async()=>{
  const seed=newSeed(),ar=s=>s.receivables.find(r=>r.id===id);
  for(const b of [ar(seed),seed.billings.find(r=>r.id===ar(seed).billingId)])b.date='2025-12-01';
  const h=await boot(seed);
  const first=await h.call('addRetentionReceipt',december);
  const second=await h.call('addRetentionReceipt',next);
  const full=h.state();
  assert.equal(ar(full).retentionReceived,700);
  assert.equal(ar(full).remainingRetention,1300);
  assert.equal(full.banks.find(b=>b.id===bank).balance,20690);
  check(h,full);
  function damaged(lost,side='both'){
    const s=record(full),ids=new Set(lost.map(r=>r.id));
    if(side!=='bank')s.retentionReceipts=s.retentionReceipts.filter(r=>!ids.has(r.id));
    if(side!=='receipt')s.bankTransactions=s.bankTransactions.filter(t=>!ids.has(t.sourceId));
    return s;
  }
  for(const rows of [[first],[second],[first,second]]){
    check(h,damaged(rows),true);
    check(h,damaged(rows,'bank'),false,'missing-bank');
    check(h,damaged(rows,'receipt'),false,'missing-source');
  }
  const legacy=damaged([first]);
  delete ar(legacy).legacyRetentionReceived;
  check(h,legacy);
  ar(legacy).legacyRetentionReceived='300.00';
  check(h,legacy);
  ar(legacy).legacyRetentionReceived='0.00';
  check(h,legacy,true);
  const carry=damaged([first,second]);
  ar(carry).legacyRetentionReceived=700;
  check(h,carry);
  delete ar(carry).legacyRetentionReceived;
  check(h,carry);
  // An unrelated ordinary deposit cannot fill in for missing retention.
  const ordinary=damaged([first]);
  ordinary.bankTransactions.push({id:'SYN-REGULAR',date:next.date,bankId:bank,
    sourceType:'manual',receivableId:id,sourceNo,amount:300,direction:'in'});
  check(h,ordinary,true);
  await h.call('deleteRetentionReceipt',first.id);
  check(h,h.state());
  await h.call('deleteRetentionReceipt',second.id);
  check(h,h.state());
  const snapshot=()=>h.call('receivableChequeSnapshot',id);
  const q=await h.call('saveReceivableCheque',id,{purpose:'retention',number:'00088',amount:500,
    receivedDate:december.date,dueDate:next.date,reminderDays:1,idempotencyKey:'SYN-C',expectedSnapshot:snapshot()},'');
  check(h,h.state());
  await h.call('clearReceivableCheque',id,q.id,{date:next.date,bankId:bank,fee:10,feePayer:'company',
    confirmed:true,idempotencyKey:'SYN-D',expectedSnapshot:snapshot()});
  check(h,h.state());
  const cleared=h.state();
  cleared.bankTransactions=cleared.bankTransactions.filter(t=>t.chequeId!==q.id);
  cleared.retentionReceipts=cleared.retentionReceipts.filter(r=>r.chequeId!==q.id);
  check(h,cleared,false,'missing-source');
  console.log(baseline?'BASELINE missing retention alerts':'PASS retention summary review', {checks,gaps});
})().catch(e=>{console.error(e);process.exitCode=1});
