'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict');
const bill='SYN-K30-BILL-C',ar=bill+'-AR',project='SYN-K30-PROJECT-C';
const alt='SYN-ACCOUNT-B';
function seed(){
 const s=newSeed();
 for(const [k,who] of Object.entries({billings:bill,receivables:ar,projects:project,banks:bank}))s[k]=s[k].filter(r=>r.id===who);
 for(const k of ['invoices','receipts','retentionReceipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])s[k]=[];
 s.banks.push({id:alt,name:'虛構乙銀行',openingBalance:5000,balance:5000,income:0,expense:0});
 s.meta={};return s;
}

// Exercise the real receipt form handler without network or persistent storage.
const baseline=process.argv.includes('--baseline'),date2='2026-12-02';
const first={date:'2026-11-30',receivableId:ar,bankId:bank,feePayer:'company',paymentMethod:'銀行轉帳',
  amount:500,fee:15,note:'合成測試',idempotencyKey:'SYN-ONE',deductions:[{category:'清潔費',amount:100}]};
const fs=require('node:fs'),vm=require('node:vm');
const billing=fs.readFileSync('assets/js/billing.js','utf8').replace('window.KusheBilling={','window.KusheBilling={openReceipt,');
function view(h,date,loseResponse=false){
 const messages=[],calls=[];
 const store={getState:()=>h.call('getState'),load:async()=>{}};
 for(const name of ['num','receiptCashAmount','receiptDeductions','receiptSettlementAmount','receiptDeductionAmount','businessDate','customerDisplayName','receivableFinancialState','retentionClaimRows','receivableChequeRows','receivableChequeSnapshot'])store[name]=(...args)=>h.call(name,...args);
 store.addReceipt=async v=>{
   calls.push(v);
   const posted=await h.call('addReceipt',v);
   if(loseResponse&&calls.length===1)throw new Error('SYN-RESPONSE-LOST');
   return posted;
 };

 const controls={...first,date:date||first.date,collectionType:'bank',cashAmount:first.amount,deductionCategory:'清潔費',deductionAmount:100,deductionNote:'',collectorEmployeeId:''};
 const elements=Object.fromEntries(Object.entries(controls).map(([key,val])=>[key,{value:String(val)}]));
 const submitter={disabled:false};
 const stub={style:{},remove(){},addEventListener(){},insertAdjacentHTML(){},querySelector(q){const name=q.match(/^\[name="([^"]+)"\]/)?.[1];if(name)return elements[name];if(q==='#receiptEditorForm')return form;if(q==='button[type="submit"]')return submitter;return stub},querySelectorAll(q){return q==='.customer-deduction-row'?[{...stub,dataset:{}}]:[]}};
 const form={...stub,elements};
 const document={...stub,createElement(){return {...stub}},body:{appendChild(){}}};
 const window={KusheKpi:{register(){}},KuSheERPStore:store,addEventListener(){},KushePhase1:{toast:m=>messages.push(m)}};
 vm.runInNewContext(billing,{window,document,console,setTimeout(){},setInterval(){}});
 window.KusheBilling.openReceipt(ar);
 return {calls,messages,elements,submitter,click:()=>form.onsubmit({preventDefault(){},submitter})};
}
function ledger(h,count){
  const s=h.state();
  assert.equal(s.receipts.length,count);
  assert.equal(s.receivables[0].received,count*600);
  assert.equal(s.bankTransactions.length,count);
  assert.equal(s.banks[0].balance,20000+count*485);
  assert.equal(s.bankTransactions.reduce((n,t)=>n+t.amount,0),485*count);
  assert.deepEqual(h.prohibited,[]);
}
async function stale(sameTotal){
  const h=await boot(seed()),a=view(h);
  const earlier=sameTotal?null:view(h);
  await Promise.all([a.click(),a.click()]);
  assert.equal(a.calls.length,1);ledger(h,1);
  const old=earlier||view(h,date2);
  const fields=record(old.elements);
  await h.call('deleteReceipt',h.state().receipts[0].id);ledger(h,0);
  const fresh=view(h,date2);
  await fresh.click();ledger(h,1);
  const clean=h.state();
  await old.click();
  if(baseline){
    ledger(h,2);assert.equal(h.commits.length,4);
    assert.notEqual(old.calls[0].idempotencyKey,fresh.calls[0].idempotencyKey);
    return;
  }
  assert.equal(old.calls.length,0);assert.match(old.messages.at(-1),/變動/);
  assert.deepEqual(record(old.elements),fields);assert.equal(old.submitter.disabled,false);
  assert.equal(h.commits.length,3);assert.deepEqual(h.state(),clean);
  const reloaded=await boot(clean);ledger(reloaded,1);
  assert.equal(reloaded.state().bankTransactions[0].date,date2);
  // Deliberate second payment of identical size on the same day is allowed.
  await view(reloaded,date2).click();ledger(reloaded,2);
  assert.equal(reloaded.commits.length,1);
}
async function race(){
  const h=await boot(seed()),left=view(h),right=view(h);
  await Promise.all([left.click(),right.click()]);
  assert.equal(left.calls.length,1);assert.equal(right.calls.length,1);
  assert.notEqual(left.calls[0].idempotencyKey,right.calls[0].idempotencyKey);
  ledger(h,baseline?2:1);
  if(!baseline){
    assert.equal(h.commits.length,1);
    assert.match(right.messages.at(-1),/變動/);
    assert.equal(right.elements.cashAmount.value,'500');assert.equal(right.submitter.disabled,false);
  }
}
async function retry(){
  const h=await boot(seed()),v=view(h,date2,true);
  h.fail(true);
  const before=h.state();
  await v.click();
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,0);
  assert.equal(v.submitter.disabled,false);
  h.fail(false);
  await v.click();ledger(h,1);
  const posted=h.state(),id=posted.receipts[0].id;
  assert.equal(v.calls[0].idempotencyKey,v.calls[1].idempotencyKey);
  // Successful write, but a simulated lost reply leaves the form open.
  const j=await boot(seed()),u=view(j,date2,true);
  await u.click();ledger(j,1);
  assert.equal(u.messages.at(-1),'SYN-RESPONSE-LOST');
  await u.click();ledger(j,1);
  assert.equal(j.commits.length,1);
  assert.equal(u.calls.length,2);assert.equal(u.calls[0].idempotencyKey,u.calls[1].idempotencyKey);
  assert.match(u.messages.at(-1),/已儲存/);
  const z=await boot(posted);
  assert.equal((await z.call('addReceipt',v.calls[1])).id,id);
  assert.equal(z.commits.length,0);
  await z.call('deleteReceipt',id);
  await assert.rejects(z.call('addReceipt',v.calls[1]),/已沖回/);
  ledger(z,0);
}
async function scope(){
  const h=await boot(seed()),snapshot=()=>h.call('receivableChequeSnapshot',ar);
  const old=snapshot();
  const a=await h.call('addReceipt',{...first,expectedSnapshot:old});
  await h.call('deleteReceipt',a.id);
  const before=h.state();
  await assert.rejects(h.call('addReceipt',{...first,expectedSnapshot:old,idempotencyKey:'SYN-LATE'}),/變動/);
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,2);
  const s=newSeed(),other=s.receivables.find(r=>r.billingId==='SYN-K30-BILL-B');
  const z=await boot(s),unrelated=z.call('receivableChequeSnapshot',other.id);
  await z.call('addReceipt',{...first,expectedSnapshot:z.call('receivableChequeSnapshot',ar)});
  assert.equal(z.call('receivableChequeSnapshot',other.id),unrelated);
  assert.deepEqual(z.prohibited,[]);
}
(async()=>{
  await stale(false);await stale(true);await race();
  if(!baseline){await retry();await scope()}
  console.log(baseline?'BASELINE three stale receipt duplicates reproduced':
    'PASS receipt form, old and same-total histories, queue race, partial repayments, lost response, failure, scope, rollback and replay');
})().catch(e=>{console.error(e);process.exitCode=1});
