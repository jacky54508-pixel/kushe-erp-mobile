'use strict';
// Use the actual Store from the checkout under test with only synthetic, in-memory snapshots.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {boot, newSeed, bank, vendor, otherVendor, source} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const seed = newSeed(), project = seed.projects[0].id, otherProject = seed.projects[1].id;
const cost = {project, vendor, date:'2026-11-10', description:'合成外包', amount:'1500', category:'外包', createPayable:true};
const add = 'addPayablePayment', edit = 'updatePayablePayment', reverse = 'deletePayablePayment';
const request = (payableId, amount, key, fee=0, feePayer='company') => ({
  payableId, amount, fee, feePayer, bankId:bank, paymentMethod:'銀行轉帳',
  date:key==='FIRST'?'2026-11-15':'2026-12-10', idempotencyKey:'SYN-'+key
});

const reported = {
  amount: c => { c.amount=1000; },
  vendor: c => { c.vendor=otherVendor; }, // Same display name, different ID.
  project: c => { c.project=otherProject; },
  date: c => { c.date='2026-11-11'; },
  missing: (c,p,s) => { s.projectCosts=[]; },
  wrongPayable: c => { c.payableId='OTHER'; },
  wrongCost: (c,p) => { p.sourceId='OTHER'; },
  sharedPayable: (c,p,s) => s.projectCosts.push({...c,id:'SECOND'}),
  disabled: c => { c.createPayable=false; }
};
const additional = {
  sharedCost: (c,p,s) => s.payables.push({...p,id:'SECOND',paid:0}),
  duplicateCostId: (c,p,s) => s.projectCosts.push({...c,payableId:'OTHER'}),
  lostBothLinks: (c,p) => { c.payableId=p.sourceId=''; },
  lostBacklink: c => { c.payableId=''; },
  lostSource: (c,p) => { p.sourceId=''; },
  wrongType: (c,p) => { p.sourceType='manual-payable'; },
  wrongCategory: c => { c.category='運費'; },
  hiddenCategory: (c,p) => { p.category='運費'; },
  stringFlag: c => { c.createPayable='false'; },
  usage: (c,p,s) => { s.materialUsages.push({id:'OTHER',payableId:p.id}); },
  receipt: (c,p,s) => { s.inventoryReceipts=[{id:'OTHER',payableId:p.id}]; },
  missingVendorMaster: (c,p,s) => { s.vendors=s.vendors.filter(v=>v.id!==p.vendor); },
  ambiguousProject: (c,p,s) => { s.projects.push({...s.projects[0]}); },
  unsafeAmount: (c,p) => { c.amount=p.amount='9007199254740992'; },
  alternateNotation: c => { c.amount='1.5e3'; },
  vendorConflict: c => { c.vendorId=otherVendor; },
  projectConflict: (c,p) => { p.projectId=otherProject; },
  missingVendor: (c,p) => { c.vendor=p.vendor=''; },
  missingProject: (c,p) => { c.project=p.project=''; },
  missingDate: (c,p) => { c.date=p.date=''; },
  missingAmount: (c,p) => { c.amount=p.amount=''; },
  invalidDate: (c,p) => { c.date=p.date='2026-02-30'; },
  fractional: (c,p) => { c.amount=p.amount=1500.1; }
};

function ledger(h, principal, debit, count) {
  const s=h.state(), tx=s.bankTransactions.filter(r=>r.bankId===bank);
  assert.equal(s.payables[0].paid, principal);
  assert.equal(s.banks.find(r=>r.id===bank).balance, 20000-debit);
  assert.equal(s.payments.length,count);
  assert.equal(tx.length,count);
  for (const p of s.payments) {
    const matches=tx.filter(r=>r.id===p.bankTransactionId && r.sourceId===p.id && r.payableId===p.payableId);
    assert.equal(matches.length,1);
    assert.equal(matches[0].amount,p.actualDebit);
  }
  assert.deepEqual(h.prohibited,[]);
}

async function blocked(h, args, label, reason=/外包/) {
  const before=h.state(), commits=h.commits.length;
  await assert.rejects(async()=>h.call(...args),reason,label);
  assert.deepEqual(h.state(),before,label);
  assert.equal(h.commits.length,commits,label);
  assert.deepEqual(h.prohibited,[]);
}

async function mismatches(unpaid, partial) {
  const cases=baseline?reported:{...reported,...additional};
  for (const [name,mutate] of Object.entries(cases)) {
    for (const original of [unpaid,partial]) {
      const s=structuredClone(original), p=s.payables[0], prior=s.payments[0];
      mutate(s.projectCosts[0],p,s);
      const h=await boot(s);
      const args=prior?[edit,prior.id,{date:'2026-11-16',amount:700,fee:10,bankId:bank}]
                      :[add,request(p.id,1500,'FULL')];
      if (baseline) {
        await h.call(...args);
        ledger(h,prior?700:1500,prior?710:1500,1);
        continue;
      }
      const before=h.state();
      const issue=h.call('subcontractPaymentIssue',before,before.payables[0]);
      assert.match(issue,/外包/,name);
      if (name==='amount') assert.match(issue.replaceAll(',',''),/1000.*1500|1500.*1000/);
      assert.deepEqual(h.state(),before);
      assert.equal(h.commits.length,0);
      await blocked(h,args,name);
      if (prior) await blocked(h,[add,request(p.id,900,'SECOND')],name);
    }
  }
  console.log(baseline?'Reproduced K81.6F add and edit on':'PASS add, edit and second installment blocked without writes on',
    Object.keys(cases).length,'inconsistent subcontract sources');
}

async function reversals(partial) {
  const s=structuredClone(partial), p=s.payments[0];
  s.projectCosts[0].amount=1000;
  const h=await boot(s);
  const replay=await h.call(add,request(p.payableId,600,'FIRST',15));
  assert.equal(replay.id,p.id);
  assert.equal(h.commits.length,0);
  ledger(h,600,615,1);
  await h.call(reverse,p.id);
  ledger(h,0,0,0);
  assert.deepEqual(h.state().projectCosts,s.projectCosts);
  await blocked(h,[add,request(p.payableId,600,'FIRST',15)],'reversed replay',/沖回/);
  s.bankTransactions=s.bankTransactions.filter(t=>t.id!==p.bankTransactionId);
  await blocked(await boot(s),[reverse,p.id],'missing debit',/銀行流水/);
}

async function queuedChanges() {
  const h=await boot(seed);
  const c=await h.call('saveProjectCost',cost);
  const token=()=>h.call('subcontractPaymentSnapshot',h.state().payables[0]);
  const values={...request(c.payableId,600,'FIRST',15),expectedSubcontractSource:token()};
  // The first queued operation changes both documents before the debit runs.
  const change=h.call('saveProjectCost',{...cost,amount:1700},c.id);
  const stale=assert.rejects(h.call(add,values),/外包應付已變更/);
  await Promise.all([change,stale]);
  ledger(h,0,0,0);
  assert.equal(h.commits.length,2);
  assert.equal(h.state().payables[0].amount,1700);
  const valid={...values,expectedSubcontractSource:token()};
  const first=await h.call(add,valid);
  assert.equal((await h.call(add,valid)).id,first.id);
  const draft={...valid,amount:700,expectedSubcontractSource:token()};
  await Promise.all([h.call(edit,first.id,draft),
    assert.rejects(h.call(edit,first.id,{...draft,amount:800}),/外包應付已變更/)]);
  ledger(h,700,715,1);
  assert.equal(h.commits.length,4);
  assert.ok(!JSON.stringify(h.state()).includes('expectedSubcontractSource'));
  console.log('PASS stale queued payment and edit rejected, valid replay preserved, no snapshot persisted');
}

async function controls(h, id, first) {
  const s=h.state();
  assert.equal(h.call('subcontractPaymentIssue',s,s.payables[0]),'');
  const renamed=structuredClone(s);
  renamed.vendors.find(v=>v.id===vendor).name='合成廠商新名稱';
  renamed.projectCosts[0].amount='1500.00';
  renamed.payables[0].category='外包／協力廠商';
  assert.equal(h.call('subcontractPaymentIssue',renamed,renamed.payables[0]),'');
  const p=await h.call(add,request(id,900,'SECOND',15,'recipient'));
  ledger(h,1500,1515,2);
  await h.call(edit,p.id,{date:'2026-12-11',bankId:bank,amount:700,fee:10,feePayer:'company'});
  ledger(h,1300,1325,2);
  await h.call(reverse,p.id);
  ledger(h,600,615,1);
  await h.call(reverse,first.id);
  ledger(h,0,0,0);
  for (const manual of [true,false]) {
    const fixture=await boot(seed);
    const row=manual?await fixture.call('savePayable',{vendorId:vendor,projectId:project,date:cost.date,
      item:cost.description,amount:cost.amount,category:'外包／協力廠商'})
      :await fixture.call('saveProjectCost',{...cost,category:'運費'});
    const data=fixture.state();
    if (!manual) data.projectCosts[0].amount=1000; // Outside the subcontract-only scope.
    const session=await boot(data);
    const payment=await session.call(add,request(manual?row.id:row.payableId,600,'FIRST',15));
    await session.call(edit,payment.id,{date:'2026-11-16',amount:700,fee:10,bankId:bank});
    ledger(session,700,710,1);
  }
  console.log('PASS installments, fees, edits, replay, trusted reversal, missing debit, manual and non-subcontract controls');
}

async function run() {
  if (baseline) assert.equal(createHash('sha256').update(source).digest('hex'),
    'aa12548509d362ea87e61d60ad9aeb2ff1cb6592fc532245c40396c02ad45460');
  assert.equal(seed.vendors.find(v=>v.id===vendor).name,seed.vendors.find(v=>v.id===otherVendor).name);
  const h=await boot(seed), row=await h.call('saveProjectCost',cost), unpaid=h.state();
  const first=await h.call(add,request(row.payableId,600,'FIRST',15)), partial=h.state();
  ledger(h,600,615,1);
  await mismatches(unpaid,partial);
  if (!baseline) {
    await queuedChanges();
    await reversals(partial);
    await controls(h,row.payableId,first);
  }
}
run().catch(error=>{console.error(error.stack);process.exitCode=1;});
