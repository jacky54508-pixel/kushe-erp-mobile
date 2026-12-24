'use strict';
// Run from the selected checkout. Only the in-memory fixture can receive a write.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert = require('node:assert/strict');
const {boot, newSeed, record, vendor, otherVendor, bank} = require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const date = '2026-10-03', material = 'material-' + vendor, other = 'material-' + otherVendor;
const purchase = {material, date, quantity:10, unitPrice:100, idempotencyKey:'SYN-RECEIPT-01'};
const pay = (payableId, key='SYN-PAY-1', amount=300) => ({
  payableId, date:'2026-11-05', idempotencyKey:key, bankId:bank, amount, fee:0, feePayer:'company'
});
const find = (s,k,id) => s[k].find(x=>x.id===id);
const balance = c => find(c.state(),'banks',bank).balance;
const counts = {single:0, monthly:0, existing:0, usage:0, shared:0, controls:0};
const noIO = c => assert.deepEqual(c.prohibited,[]);
function unchangedSources(before, after) {
  for (const key of ['materialUsages','inventoryReceipts','materials','projectCosts']) {
    assert.deepEqual(after[key],before[key],key);
  }
}

// The same injected inconsistency must reproduce a specific result on the old
// implementation and leave the entire ledger untouched on the candidate.
async function exercise(c, group, label, operation, expectedBalance, writes=1) {
  const before=c.state(), previous=c.commits.length;
  if (baseline) {
    await operation();
    assert.equal(balance(c),expectedBalance,label);
    assert.equal(c.commits.length,previous+writes,label);
  } else {
    await assert.rejects(operation, /材料|入庫|用料|領料|廠商|來源|應付|核對/, label);
    assert.deepEqual(c.state(),before,label);
    assert.equal(c.commits.length,previous,label);
  }
  noIO(c);
  counts[group]++;
}

async function receiptCases(monthly) {
  const c=await boot(newSeed());
  const request=monthly?{...purchase,settlementMode:'monthly-tax'}:purchase;
  const r=await c.call('addInventoryReceipt',request), id=r.payableId;
  const original=c.state();
  assert.equal((await c.call('addInventoryReceipt',request)).id,r.id);
  assert.deepEqual(c.state(),original);
  if (monthly) {
    const close=c.call('materialMonthlySettlementPreview',id);
    assert.equal(close.grossAmount,1050);
    await c.call('closeMaterialMonthlySettlement',id,close.snapshot);
  }
  const seed=c.state();
  const input={date,material,vendor,project:seed.projects[0].id,employee:seed.employees[0].id,quantity:3,unitPrice:100};
  const usage=await c.call('saveMaterialUsage',input);
  const ledger=c.state();
  assert.equal(find(ledger,'materials',material).stock,7);
  assert.equal(usage.amount,300);
  assert.equal(usage.accountingMode,'inventory-cost-only');
  assert.deepEqual(ledger.payables,seed.payables);
  const p=await c.call('addPayablePayment',pay(id));
  const partial=c.state();
  assert.equal((await c.call('addPayablePayment',pay(id))).id,p.id);
  assert.deepEqual(c.state(),partial);
  assert.equal(balance(c),19700);
  await c.call('deletePayablePayment',p.id);
  assert.equal(balance(c),20000);
  assert.equal(find(c.state(),'payables',id).paid,0);
  unchangedSources(ledger,c.state());
  noIO(c);
  counts.controls++;

  const cases=[
    ['material swapped for another valid ID',(s,row)=>{row.material=row.materialId=other;}],
    ['date changed within month',(s,row)=>{row.date='2026-10-05';}],
    ['same total, different quantity and price',(s,row)=>{row.quantity=5;row.unitPrice=200;row.afterStock=5;find(s,'materials',material).stock=5;}],
    ['impossible receipt stock transition',(s,row)=>{row.afterStock=50;}]
  ];
  if (!monthly) cases.push(
    ['source relabeled as manual',(s,row,bill)=>{bill.sourceType='manual-payable';}],
    ['missing material',s=>{s.materials=s.materials.filter(x=>x.id!==material);}],
    ['ambiguous material',s=>s.materials.push(record(find(s,'materials',material)))],
    ['material aliases disagree',(s,row)=>{row.materialId=other;}],
    ['duplicate receipt key',(s,row)=>s.inventoryReceipts.push({...row,id:'SYN-DUP',payableId:'SYN-OTHER'})],
    ['missing vendor',s=>{s.vendors=s.vendors.filter(x=>x.id!==vendor);}]
  );
  for (const [label,mutate] of cases) {
    const s=record(seed);
    mutate(s,find(s,'inventoryReceipts',r.id),find(s,'payables',id));
    const t=await boot(s);
    await exercise(t,monthly?'monthly':'single',label,()=>t.call('addPayablePayment',pay(id)),19700);
  }

  // A later master-data edit cannot change the creditor on a booked purchase.
  const changed=await boot(seed);
  const old=find(seed,'materials',material);
  await changed.call('saveMaterial',{...old,vendor:otherVendor},material);
  await changed.call('addPayablePayment',pay(id));
  assert.equal(find(changed.state(),'payables',id).vendor,vendor);
  assert.equal(balance(changed),19700);
  noIO(changed);
  counts.controls++;
  if (monthly) return;

  const historical=record(seed), legacyReceipt=find(historical,'inventoryReceipts',r.id);
  for (const field of ['requestFingerprint','idempotencyKey','amountRounding','materialId']) delete legacyReceipt[field];
  legacyReceipt.amount='1000';
  const oldStore=await boot(historical);
  await oldStore.call('addPayablePayment',pay(id));
  assert.equal(balance(oldStore),19700);
  unchangedSources(historical,oldStore.state());
  noIO(oldStore);
  counts.controls++;

  const broken=record(partial);
  find(broken,'inventoryReceipts',r.id).materialId=other;
  for (const [label,op,after,writes] of [
    ['replay',t=>t.call('addPayablePayment',pay(id)),19700,0],
    ['new installment',t=>t.call('addPayablePayment',pay(id,'SYN-PAY-2')),19400,1],
    ['edit',t=>t.call('updatePayablePayment',p.id,pay(id,'SYN-PAY-1',650)),19350,1],
    ['reverse',t=>t.call('deletePayablePayment',p.id),20000,1]
  ]) {
    const t=await boot(record(broken));
    await exercise(t,'existing',label,()=>op(t),after,writes);
  }
}

async function usageCases() {
  // Older usages were themselves payable. No stock was deducted for these rows.
  const seed=newSeed(), owner='SYN-OLD', uid='SYN-USE-1';
  const usage={id:uid,project:seed.projects[0].id,material,vendor,date,quantity:3,unitPrice:100,amount:300,payableId:owner};
  const bill={id:owner,project:'',projectName:'',vendorName:'模擬同名廠商',payableNo:'SYN-BILL-1',
    sourceType:'material-project',vendor,sourceId:uid,usageIds:[uid],category:'材料採購',date,amount:300,paid:0,status:'未付款'};
  seed.materialUsages.push(usage);
  seed.payables.push(bill);
  for (const type of ['material-project','material-merged']) {
    const s=record(seed), b=find(s,'payables',owner);
    s.materialUsages.push({...usage,id:'SYN-USE-2'});
    b.usageIds.push('SYN-USE-2');
    b.sourceType=type;
    if (type==='material-merged') b.sourceId=b.usageIds.join(',');
    b.amount=600;
    const c=await boot(s);
    await c.call('addPayablePayment',pay(owner,'SYN-PAY-1',600));
    assert.equal(balance(c),19400);
    assert.equal(find(c.state(),'payables',owner).paid,600);
    unchangedSources(s,c.state());
    noIO(c);
    counts.controls++;
  }
  for (const [label,mutate] of [
    ['missing usage',s=>{s.materialUsages=s.materialUsages.filter(row=>row.id!==uid);}],
    ['wrong payable total',(s,u,b)=>{b.amount=600;}],
    ['usage already charged at purchase',(s,u)=>{u.accountingMode='inventory-cost-only';}],
    ['same vendor label, different ID',(s,u)=>{u.vendor=otherVendor;}],
    ['duplicate usage ID in one bill',(s,u,b)=>b.usageIds.push(uid)],
    ['usage points to a different bill',(s,u)=>{u.payableId='SYN-UNKNOWN';}]
  ]) {
    const s=record(seed);
    mutate(s,find(s,'materialUsages',uid),find(s,'payables',owner));
    const c=await boot(s);
    await exercise(c,'usage',label,()=>c.call('addPayablePayment',pay(owner)),19700);
  }

  // One usage was claimed by both a single bill and a merged bill. Check both
  // directions, including the side whose own reverse link still looks valid.
  const shared=record(seed), merged='SYN-MERGED';
  shared.payables.push({...bill,id:merged,payableNo:'SYN-BILL-2',sourceType:'material-merged'});
  const c=await boot(shared);
  await exercise(c,'shared','single claim',()=>c.call('addPayablePayment',pay(owner)),19700);
  await exercise(c,'shared','merged claim',()=>c.call('addPayablePayment',pay(merged,'SYN-PAY-2')),19400);
  assert.equal(balance(c),baseline?19400:20000);
}

async function receiptReplayAndClosing() {
  for (const monthly of [false,true]) {
    const c=await boot(newSeed());
    const request=monthly?{...purchase,settlementMode:'monthly-tax'}:purchase;
    const r=await c.call('addInventoryReceipt',request);
    const snapshot=monthly?c.call('materialMonthlySettlementPreview',r.payableId).snapshot:null;
    assert.equal(c.call('materialPaymentIssue',r.payableId),'');
    const original=c.state();
    const bad=record(original);
    find(bad,'inventoryReceipts',r.id).afterStock=123;
    const h=await boot(bad), before=h.state();
    assert.match(h.call('materialPaymentIssue',r.payableId),/入庫/);
    const report=await h.call('financialIntegrityAudit');
    assert(report.issues.some(i=>i.id===r.payableId&&i.code==='MATERIAL_LINK_MISMATCH'));
    await assert.rejects(h.call('addInventoryReceipt',request),/入庫/);
    if(monthly){
      await assert.rejects(h.call('closeMaterialMonthlySettlement',r.payableId,snapshot),/入庫/);
      await assert.rejects(h.call('addInventoryReceipt',{...request,idempotencyKey:'SYN-NEXT'}),/入庫/);
    }
    assert.deepEqual(h.state(),before);
    assert.equal(h.commits.length,0);
    noIO(h);
  }
  console.log('PASS single and monthly receipt replay, month close and append all blocked, audit and reads preserved');
}

(async()=>{
  if(!baseline)await receiptReplayAndClosing();
  await receiptCases(false);
  await receiptCases(true);
  await usageCases();
  console.log(JSON.stringify({mode:baseline?'reproduced':'blocked',...counts}));
})().catch(err=>{console.error(err);process.exitCode=1;});
