'use strict';
// Run both form closures against a single in-memory ledger. No browser storage.
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const baseline=process.argv.includes('--baseline');
const bill='SYN-K30-BILL-C',ar=bill+'-AR',alt='SYN-ALT',date='2026-11-30';
const source=fs.readFileSync('assets/js/billing.js','utf8')
  .replace('window.KusheBilling={','window.KusheBilling={openEditReceipt,');
async function start(cash=false,sameName=false){
  const data=newSeed();
  for(const [key,id] of Object.entries({billings:bill,receivables:ar,projects:'SYN-K30-PROJECT-C',banks:bank}))
    data[key]=data[key].filter(x=>x.id===id);
  for(const key of ['receipts','retentionReceipts','bankTransactions','salaryPayments','payroll','dailyLogs',
    'attendance','invoices','commissions','materialUsages','payables','payments','commissionSettlements'])data[key]=[];
  data.meta={};
  data.banks.push({id:alt,name:'虛構乙銀行',openingBalance:5000,balance:5000,income:0,expense:0});
  data.employees=[{id:'A',name:'合成甲'},{id:'B',name:sameName?'合成甲':'合成乙'}];
  const h=await boot(data);
  const terms=cash?{collectionType:'employee_cash',amount:400,collectorEmployeeId:'A'}:
    {bankId:bank,amount:500,fee:15,feePayer:'company',deductions:[{category:'清潔費',amount:100}]};
  await h.call('addReceipt',{receivableId:ar,date,idempotencyKey:'SYN-AR',...terms});
  return h;
}
function editor(h,changes){
  const r=h.state().receipts[0],d=r.deductions?.[0];
  const fields={...r,deductionAmount:d?.amount,deductionCategory:d?.category,deductionNote:'',...changes};
  const elements=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,{value:String(v??'')}]));
  const messages=[],calls=[],submitter={disabled:false};
  const store=new Proxy({},{get:(_,method)=>method==='CUSTOMER_DEDUCTION_CATEGORIES'?undefined:(...args)=>{
    if(method==='updateReceipt')calls.push(record(args));
    return h.call(method,...args);
  }});
  const node={style:{},remove(){},addEventListener(){},insertAdjacentHTML(){},
    querySelector(q){
      const field=q.match(/^\[name="([^"]+)"\]/)?.[1];
      if(field)return elements[field];
      if(q==='#receiptEditorForm')return form;
      return q==='button[type="submit"]'?submitter:node;
    },
    querySelectorAll:q=>q==='.customer-deduction-row'&&d?[{...node,dataset:{deductionId:d.id}}]:[]};
  let html;
  const form={...node,elements},document={...node,createElement:()=>({...node}),body:{appendChild(o){html=o.innerHTML}}};
  const window={KuSheERPStore:store,KusheKpi:{register(){}},addEventListener(){},KushePhase1:{toast:m=>messages.push(m)}};
  vm.runInNewContext(source,{window,document,console,setTimeout(){},setInterval(){}});
  window.KusheBilling.openEditReceipt(r.id);
  assert.ok(form.onsubmit,messages.join(' '));
  return {messages,calls,html,elements,submitter,send:()=>form.onsubmit({preventDefault(){},submitter})};
}
function totals(h){
  const s=h.state(),r=s.receipts[0],tx=s.bankTransactions[0];
  assert.equal(s.receipts.length,1);assert.deepEqual(h.prohibited,[]);
  assert.equal(s.bankTransactions.length,r.collectionType==='employee_cash'?0:1);
  if(tx)assert.deepEqual([tx.id,tx.sourceId,tx.date,tx.amount,tx.bankId],[r.bankTransactionId,r.id,r.date,r.netAmount,r.bankId]);
  return [r.date,s.receivables[0].received,...s.banks.map(b=>b.balance)];
}
async function stale(cash,sameTotal,queued){
  const h=await start(cash),before=totals(h);
  const latest=editor(h,{date:'2026-12-02',note:'new',...(cash?{cashAmount:500}:
    {bankId:alt,cashAmount:sameTotal?500:800,fee:sameTotal?15:20,deductionAmount:sameTotal?100:150})});
  const old=editor(h,{note:'old note'});
  const desired=['2026-12-02',cash?500:sameTotal?600:950,20000,cash?5000:sameTotal?5485:5780];
  if(queued)await Promise.all([latest.send(),old.send()]);
  else {
    await latest.send();assert.deepEqual(totals(h),desired,latest.messages.join(' '));
    await old.send();
  }
  assert.deepEqual(totals(h),baseline?before:desired);
  assert.equal(h.commits.length,baseline?3:2);
  assert.deepEqual(totals(await boot(h.state())),totals(h));
  if(baseline)return;
  assert.match(old.messages.join(' '),/變動/);
  assert.equal(old.calls.length,queued?1:0);
  assert.equal(old.elements.note.value,'old note');assert.equal(old.submitter.disabled,false);
  assert.deepEqual(h.state(),h.commits[1]);
  const fresh=editor(h,{note:'fresh'});
  h.fail(true);await fresh.send();h.fail(false);
  assert.deepEqual(h.state(),h.commits[1]);assert.equal(h.commits.length,2);
  await fresh.send();assert.equal(h.state().receipts[0].note,'fresh');assert.deepEqual(totals(h),desired);
}
async function collector(sameName){
  const h=await start(true,sameName),before=h.state(),replace=editor(h,{collectorEmployeeId:'B'});
  if(!baseline&&sameName)for(const id of ['A','B'])assert.ok(replace.html.includes('合成甲（編號 '+id+'）'));
  await replace.send();
  const z=await boot(h.state()),s=z.state(),r=s.receipts[0];
  const accepted=!baseline||sameName;
  assert.equal(r.collectorEmployeeId,accepted?'B':'A');
  assert.equal(r.collectorEmployeeName,s.employees[accepted?1:0].name);
  assert.equal(r.handoverStatus,'pending');assert.equal(h.commits.length,accepted?2:1);
  assert.deepEqual(totals(z),[date,400,20000,5000]);assert.deepEqual(s.banks,before.banks);
  if(baseline)return;
  assert.ok(!('expectedCollectorName' in r)&&!('expectedSnapshot' in r));
  for(const damage of [
    d=>d.employees.shift(), d=>d.employees.pop(),
    d=>d.employees.push({...d.employees[0]}),d=>d.employees.push({...d.employees[1]}),
    d=>d.receipts[0].collectorEmployeeName='第三人', d=>delete d.receipts[0].collectorEmployeeName,
    d=>d.employees[1].name='已更名',d=>d.receipts[0].collectorEmployeeId=''
  ]){
    const d=record(before);damage(d);
    const k=await boot(d),prior=k.state();
    await assert.rejects(k.call('updateReceipt',...replace.calls[0]),/代收|已變動/);
    assert.deepEqual(k.state(),prior);assert.equal(k.commits.length,0);assert.deepEqual(k.prohibited,[]);
  }
}
async function creditEvidence(){
  const h=await start(),before=h.state(),form=editor(h,{note:'SYN-new'});
  await form.send();
  const changed=record(before);
  changed.bankTransactions[0].note='SYN-reviewed';
  const other=await boot(changed);
  await assert.rejects(other.call('updateReceipt',...form.calls[0]),/已變動/);
  assert.deepEqual(other.state(),changed);
  assert.equal(other.commits.length,0);
  const unrelated=record(before);
  unrelated.bankTransactions.push({id:'SYN-OTHER',sourceId:'SYN-UNRELATED',note:'SYN-only'});
  const z=await boot(unrelated);
  assert.equal(z.call('receivableChequeSnapshot',ar),form.calls[0][1].expectedSnapshot);
  for(const ctx of [h,other,z])assert.deepEqual(ctx.prohibited,[]);
}
(async()=>{
  if(!baseline)await creditEvidence();
  for(const queued of [false,true]){
    await stale(false,false,queued);await stale(false,true,queued);await stale(true,false,queued);
  }
  await collector(true);await collector(false);
  console.log(baseline?'REPRODUCED six stale receipt edits and inconsistent collector checks':
    'PASS stale, queued and same-total receipt edits, retry, pending cash and collector identity');
})().catch(e=>{console.error(e);process.exitCode=1});
