'use strict';
// All bills, bank movements and transport writes exist only in the K46 in-memory fixture.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {boot, newSeed, record, bank, vendor, otherVendor, source} =
  require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const add = 'addPayablePayment', edit = 'updatePayablePayment', undo = 'deletePayablePayment';
let rejected = 0;
const first = payableId => ({payableId, bankId:bank, date:'2026-10-02', amount:400,
  fee:15, feePayer:'company', idempotencyKey:'SYN-PART-1'});
const last = payableId => ({...first(payableId), date:'2026-11-03', amount:600,
  feePayer:'recipient', idempotencyKey:'SYN-PART-2'});
const bill = (s,id) => s.payables.find(row=>row.id===id);
const clean = h => assert.deepEqual(h.prohibited,[]);

async function setup() {
  const s = newSeed();
  for (const [key,rows] of Object.entries(s)) {
    if (!Array.isArray(rows)) continue;
    s[key]=rows.filter(row=>key==='banks' ? row.id===bank : key==='vendors'
      ? [vendor,otherVendor].includes(row.id) : key==='materials' && [vendor,otherVendor].includes(row.vendor));
  }
  s.meta={};
  const h=await boot(s);
  const receive=(id,key)=>h.call('addInventoryReceipt',{material:'material-'+id, date:'2026-10-01',
    quantity:1, unitPrice:1000, idempotencyKey:key});
  const a=(await receive(vendor,'SYN-IN-A')).payableId;
  const b=(await receive(otherVendor,'SYN-IN-B')).payableId;
  const payment=await h.call(add,first(a));
  const partial=h.state();
  assert.equal(bill(partial,a).vendorName,bill(partial,b).vendorName);
  assert.notEqual(bill(partial,a).vendor,bill(partial,b).vendor);
  assert.notEqual(bill(partial,a).payableNo,bill(partial,b).payableNo);
  assert.equal(JSON.parse(payment.requestFingerprint).target,a);
  assert.equal(partial.banks[0].balance,19585);
  clean(h);
  return {a,b,partial,id:payment.id};
}

async function refuse(h,label,...op) {
  const before=h.state(), count=h.commits.length;
  await assert.rejects(async()=>h.call(...op),error=>
    error.name!=='TypeError' && error.name!=='ReferenceError' &&
    /核對|銀行|付款|應付|帳戶|沖回|識別碼|流水/.test(error.message),label);
  assert.deepEqual(h.state(),before,label);
  assert.equal(h.commits.length,count,label);
  clean(h);
  rejected++;
}

// Move both current links and the matching balance. Even if the transaction also
// names B, the saved request still establishes A as the original destination.
function move({ap,bp,p,t},replaceReferences) {
  p.payableId=t.payableId=bp.id;
  for (const field of ['paid','fee','bankId','payDate','feeParty','status']) {
    bp[field]=ap[field];
    delete ap[field];
  }
  ap.paid=0;
  ap.status='未付款';
  if (replaceReferences) {
    t.vendor=bp.vendor;
    t.sourceNo=bp.payableNo;
  }
}
function change(f,mutate) {
  const s=record(f.partial);
  mutate({s,ap:bill(s,f.a),bp:bill(s,f.b),p:s.payments[0],t:s.bankTransactions[0],z:s.banks[0]});
  return s;
}

const faults = {
  vendor:({t})=>{t.vendor=otherVendor;},
  sourceNo:({t,bp})=>{t.sourceNo=bp.payableNo;},
  project:({t})=>{t.project='SYN-OTHER-PROJECT';},
  missingAP:({t})=>{delete t.payableId;},
  missingVendor:({t})=>{delete t.vendor;},
  missingNumber:({t})=>{delete t.sourceNo;},
  wrongAP:({t,bp})=>{t.payableId=bp.id;},
  paymentAlias:({t})=>{t.paymentId='SYN-OTHER-PAYMENT';},
  bankAlias:({t})=>{t.bankAccountId='SYN-OTHER-BANK';},
  paymentBankAlias:({p})=>{p.bankAccountId='SYN-OTHER-BANK';},
  paid:({ap})=>{ap.paid=700;},
  principal:({t})=>{t.payableAmount=401;},
  fee:({t})=>{t.fee=0;},
  feePayer:({t})=>{t.feePayer='recipient';},
  debit:({t})=>{t.actualDebit=400;},
  paymentDebit:({p})=>{p.actualDebit=400;},
  duplicateTransfer:({s,t,z})=>{
    s.bankTransactions.push({...t,id:'SYN-DUPLICATE'});
    z.balance-=t.amount;
    z.expense+=t.amount;
  },
  missingTransfer:({s,z})=>{s.bankTransactions=[];z.expense=0;z.balance=20000;},
  missingAccount:({s})=>{s.banks=[];},
  duplicateAccount:({s,z})=>{s.banks.push({...z});},
  sharedTransfer:({s,p,bp})=>{s.payments.push({...p,id:'SYN-DUP',payableId:bp.id});},
  moved:rows=>move(rows,false),
  movedAndRelabelled:rows=>move(rows,true)
};
for (const target of ['t','p']) {
  for (const [field,value] of Object.entries({vendorId:otherVendor,projectId:'SYN-OTHER-PROJECT',
    payableNo:'SYN-OTHER-AP'})) {
    faults[target+'-'+field]=rows=>{rows[target][field]=value;};
  }
}

async function reproduce(f) {
  // Run only against the audited parent. Prove the incorrect result, not merely a lack of exceptions.
  for (const [name,action,paid,balance,commits] of [
    ['vendor',[add,last(f.a)],1000,18985,1],
    ['sourceNo',[edit,f.id,{...first(f.a),amount:300}],300,19685,1],
    ['project',[undo,f.id],0,20000,1],
    ['missingAP',[add,last(f.a)],1000,18985,1],
    ['paid',[add,first(f.a)],700,19585,0],
    ['movedAndRelabelled',[add,{...first(f.a),amount:1000,idempotencyKey:'SYN-REPAY'}],1000,18570,1]
  ]) {
    const h=await boot(change(f,faults[name]));
    const result=await h.call(...action);
    const s=h.state();
    assert.deepEqual([bill(s,f.a).paid,s.banks[0].balance,h.commits.length],[paid,balance,commits],name);
    if (name==='paid') assert.equal(result.id,f.id);
    if (name==='movedAndRelabelled') assert.equal(bill(s,f.b).paid,400);
    clean(h);
  }
  console.log('Reproduced 6 K81.7C material payment discrepancies using synthetic accounts');
}

async function conflicts(f) {
  for (const [name,mutate] of Object.entries(faults)) {
    const s=change(f,mutate), h=await boot(s), owner=s.payments[0].payableId;
    // Every operation starts from the same state because every rejection must be atomic.
    await refuse(h,name+' balance',add,last(owner));
    await refuse(h,name+' replay',add,first(f.a));
    await refuse(h,name+' edit',edit,f.id,{...first(owner),amount:300});
    await refuse(h,name+' undo',undo,f.id);
    if (owner===f.b) {
      await refuse(h,name+' original',add,{...first(f.a),amount:1000,idempotencyKey:'SYN-REPAY'});
    }
  }
}

async function controls(f) {
  const h=await boot(f.partial);
  const ledger=(paid,expense,count)=>{
    const s=h.state(), b=s.banks[0];
    assert.deepEqual([bill(s,f.a).paid,b.expense,b.balance,s.payments.length,s.bankTransactions.length],
      [paid,expense,20000-expense,count,count]);
    for (const p of s.payments) {
      const t=s.bankTransactions.find(row=>row.id===p.bankTransactionId);
      assert.deepEqual([t.payableId,t.sourceId,t.vendor,t.sourceNo,t.payableAmount,t.amount,t.fee,t.feePayer],
        [f.a,p.id,vendor,bill(s,f.a).payableNo,p.amount,p.amount+(p.feePayer==='company'?p.fee:0),p.fee,p.feePayer]);
    }
    clean(h);
  };
  const before=h.state();
  assert.equal((await h.call(add,first(f.a))).id,f.id);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,0);
  await refuse(h,'changed replay',add,{...first(f.a),amount:401});
  const second=await h.call(add,last(f.a));
  ledger(1000,1015,2);
  await h.call(edit,second.id,{...last(f.a),amount:500});
  ledger(900,915,2);
  await refuse(h,'prior request after edit',add,last(f.a));
  await h.call(undo,second.id);
  ledger(400,415,1);
  await refuse(h,'reversed request',add,last(f.a));
  await h.call(undo,f.id);
  ledger(0,0,0);
  // A distinct purchase from a same-name vendor remains usable on the same bank.
  const other=await boot(change(f,faults.vendor)), original=other.state();
  const q=await other.call(add,{...last(f.b),idempotencyKey:'SYN-UNRELATED'});
  assert.equal(other.state().banks[0].balance,18985);
  assert.equal(bill(other.state(),f.b).paid,600);
  await other.call(undo,q.id);
  assert.deepEqual(bill(other.state(),f.a),bill(original,f.a));
  assert.deepEqual(other.state().bankTransactions,original.bankTransactions);
  assert.deepEqual(other.state().payments,original.payments);
  assert.equal(other.state().banks[0].balance,19585);
  clean(other);
}

(async()=>{
  if (baseline) assert.equal(createHash('sha256').update(source).digest('hex'),
    '2e1d40c182fa2dd7b36b53a911f06b48f5715241be094f10520395e7cc1af05c');
  const f=await setup();
  if (baseline) return reproduce(f);
  await controls(f);
  await conflicts(f);
  console.log('PASS material payments:',Object.keys(faults).length,'faults,',rejected,
    'refusals with no changes; replay, cross-month installments, fees, edits, reversals and independent bill');
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
