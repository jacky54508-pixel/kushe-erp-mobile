'use strict';
// Only synthetic in-memory snapshots. No company files, accounts or persistent writes.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {boot,bank,vendor,otherVendor,newSeed,record,source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const base=process.argv.includes('--baseline');
const add='addPayablePayment',edit='updatePayablePayment',remove='deletePayablePayment';
const request=(payableId,tail)=>({
  payableId,bankId:bank,paymentMethod:'銀行轉帳',fee:15,feePayer:tail?'company':'recipient',
  amount:tail?1300:700,date:tail?'2026-12-07':'2026-11-28',idempotencyKey:tail?'SYN-X-LAST':'SYN-X-FIRST'
});
const issue=(h,data=h.state())=>h.call('subcontractPaymentIssue',data,data.payables[0]);
const ledger=(h,debit,paid,rows)=>{
  const state=h.state(),bill=state.payables[0];
  assert.equal(issue(h),'');
  assert.equal(bill.paid,paid);
  assert.equal(state.banks[0].balance,20000-debit);
  assert.equal(state.banks[0].expense,debit);
  assert.equal(state.bankTransactions.length,rows);
  assert.equal(state.payments.length,rows);
  for(const p of state.payments){
    const [t]=state.bankTransactions.filter(r=>r.id===p.bankTransactionId);
    assert.deepEqual([t.vendor,t.project,t.sourceNo,t.sourceId,t.payableId,t.bankId],
      [vendor,'A',bill.payableNo,p.id,bill.id,bank]);
    assert.deepEqual([t.amount,t.actualDebit,t.fee,t.feePayer,t.payableAmount],
      [p.actualDebit,p.amount+(p.feePayer==='company'?p.fee:0),p.fee,p.feePayer,p.amount]);
  }
  assert.deepEqual(h.prohibited,[]);
};
async function fixture(){
  const seed=newSeed();
  for(const k in seed)if(Array.isArray(seed[k])&&!['banks','vendors'].includes(k))seed[k]=[];
  seed.meta={};seed.banks=seed.banks.filter(r=>r.id===bank);
  seed.vendors=seed.vendors.filter(v=>v.id===vendor||v.id===otherVendor);
  assert.notEqual(vendor,otherVendor);
  assert.equal(seed.vendors[0].name,seed.vendors[1].name);
  seed.customers=[{id:'C',name:'合成客戶'}];
  seed.projects=['A','B'].map(id=>({id,name:'合成案場'+id,customer:'C',status:'進行中',startDate:'2026-11-01'}));
  const h=await boot(seed);
  const c=await h.call('saveProjectCost',{date:'2026-11-01',project:'A',vendor,category:'外包',
    description:'合成外包施工',amount:2000,createPayable:true});
  ledger(h,0,0,0);
  const first=await h.call(add,request(c.payableId,false));
  ledger(h,700,700,1);
  const partial=h.state();
  const last=await h.call(add,request(c.payableId,true));
  ledger(h,2015,2000,2);
  const full=h.state();
  assert.deepEqual(h.prohibited,[]);
  return {partial,full,first:first.id,last:last.id};
}
const reported={project:'B',vendor:otherVendor,sourceNo:'AP-20261101-002'};
const requiredFields=['vendor','project','payableId','sourceNo'];
const patches=[
  ...Object.entries(reported).map(([key,value])=>['bank',key,value]),
  ...requiredFields.map(key=>['bank',key,undefined]),
  ['bank','projectId','B'],['bank','vendorId',otherVendor],['bank','actualDebit',2000],['bank','payableId','SYN-OTHER-AP'],
  ...Object.entries({...reported,projectId:'B',vendorId:otherVendor}).map(([key,value])=>['payment',key,value])
];
async function attempt(f,method,[target,key,value]){
  // When paying the balance, corrupt the preceding instalment. For an edit
  // or a reversal, corrupt the final transfer on the fully paid invoice.
  const next=method===add,s=record(next?f.partial:f.full),p=s.payments.find(p=>p.id===(next?f.first:f.last));
  const t=s.bankTransactions.find(t=>t.id===p.bankTransactionId);
  const label=[method,target,key,value===undefined?'missing':'conflict'].join(' ');
  const object=target==='bank'?t:p;
  if(value===undefined)delete object[key];else object[key]=value;
  const h=await boot(s),before=h.state(),bill=before.payables[0];
  const warning=issue(h,before);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,0);
  const values={...request(bill.id,true),expectedSubcontractSource:h.call('subcontractPaymentSnapshot',bill)};
  const args=next?[add,values]:method===edit?[edit,p.id,{...values,note:'合成變更備註'}]:[remove,p.id];
  if(base){
    assert.equal(warning,'',label);
    await h.call(...args);
    const after=h.state();
    assert.equal(h.commits.length,1,label);
    assert.equal(after.banks[0].balance,method===remove?19300:17985,label);
    if(method===edit)assert.equal(after.payments.find(r=>r.id===p.id).note,'合成變更備註');
  }else{
    assert.ok(warning,label+' review missing');
    await assert.rejects(async()=>h.call(...args),label);
    assert.equal(h.commits.length,0,label);
    assert.deepEqual(h.state(),before,label);
  }
  assert.deepEqual(h.prohibited,[]);
}
async function normal(f){
  const h=await boot(f.full),bill=f.full.payables[0],last=request(bill.id,true);
  const replay=await h.call(add,last);
  assert.equal(replay.id,f.last);
  assert.equal(h.commits.length,0);
  ledger(h,2015,2000,2);
  await h.call(edit,f.last,{...last,note:'合成變更備註',feePayer:'recipient'});
  ledger(h,2000,2000,2);
  await h.call(remove,f.last);
  ledger(h,700,700,1);
  await h.call(remove,f.first);
  ledger(h,0,0,0);
  assert.equal(h.commits.length,3);
  const renamed=record(f.partial);
  renamed.vendors.find(v=>v.id===vendor).name='合成廠商新名稱';
  renamed.projects[0].name='合成案場新名稱';
  const changed=await boot(renamed);
  await changed.call(add,last);
  ledger(changed,2015,2000,2);
}
// Older transfers can lack these optional snapshots. Keep the historic row
// untouched when its explicit links still agree. A contradictory field is
// different from a field that was never recorded.
async function legacy(f){
  const s=record(f.partial),bill=s.payables[0];
  delete s.payments[0].requestFingerprint;
  for(const key of requiredFields)delete s.bankTransactions[0][key];
  const h=await boot(s),before=h.state();
  assert.equal(issue(h),'');
  const p=await h.call(add,request(bill.id,true));
  assert.equal(h.state().banks[0].balance,17985);
  assert.deepEqual(h.state().bankTransactions.find(t=>t.sourceId===f.first),before.bankTransactions[0]);
  await h.call(remove,p.id);
  assert.equal(h.state().banks[0].balance,19300);
  assert.deepEqual(h.state().bankTransactions,before.bankTransactions);
  assert.deepEqual(h.prohibited,[]);
  if(!base){
    s.bankTransactions[0].vendor=otherVendor;
    const stale=await boot(s),original=stale.state();
    assert.ok(issue(stale));
    await assert.rejects(stale.call(add,request(bill.id,true)));
    assert.deepEqual(stale.state(),original);
    assert.equal(stale.commits.length,0);
    assert.deepEqual(stale.prohibited,[]);
  }
}
async function independent(f){
  const setup=await boot(f.partial),original=f.partial.payables[0];
  const unrelated=await setup.call('saveProjectCost',{date:'2026-11-01',project:'B',vendor:otherVendor,
    category:'外包',description:'合成外包乙案',amount:2000,createPayable:true});
  assert.notEqual(unrelated.payableId,original.id);
  assert.deepEqual(setup.prohibited,[]);
  const damaged=setup.state();
  damaged.bankTransactions[0].vendor=otherVendor;
  const h=await boot(damaged),before=h.state();
  const healthy=before.payables.find(r=>r.id===unrelated.payableId);
  assert.equal(h.call('subcontractPaymentIssue',before,healthy),'');
  const p=await h.call(add,{...request(healthy.id,false),idempotencyKey:'SYN-X-OTHER'});
  const after=h.state();
  assert.equal(after.banks[0].balance,18600);
  assert.equal(after.bankTransactions.find(t=>t.sourceId===p.id).project,'B');
  assert.deepEqual(after.bankTransactions.find(t=>t.sourceId===f.first),before.bankTransactions[0]);
  assert.deepEqual(after.payables.find(r=>r.id===original.id),before.payables.find(r=>r.id===original.id));
  assert.equal(h.commits.length,1);
  assert.deepEqual(h.prohibited,[]);
}
async function run(){
  if(base)assert.equal(createHash('sha256').update(source).digest('hex'),
    '9115d69a85b08108d68e7f9108f551717795efc888f62e71b835636cf16d8202');
  const f=await fixture();
  if(process.argv.includes('--browser-seed'))return process.stdout.write(JSON.stringify(f.full));
  if(process.argv.includes('--browser-partial'))return process.stdout.write(JSON.stringify(f.partial));
  await normal(f);
  await legacy(f);
  await independent(f);
  let count=0;
  for(const patch of base?patches.slice(0,3):patches){
    for(const method of [add,edit,remove]){
      await attempt(f,method,patch);
      count++;
    }
  }
  assert.equal(count,base?9:48);
  console.log(base?'Reproduced K81.6W accepted conflicting transfers':'PASS rejected conflicting transfers without writes',count);
}
run().catch(error=>{console.error(error.stack);process.exitCode=1});
