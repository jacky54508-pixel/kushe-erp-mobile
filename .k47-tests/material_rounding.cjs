'use strict';

const assert = require('node:assert/strict');
const {boot, newSeed, vendor, bank} = require('../.k46-tests/store_fixture.cjs');

const material = 'material-' + vendor;
const date = '2026-12-05';
const purchase = (key, quantity, unitPrice, mode = 'monthly-tax') => ({
  material, date, quantity, unitPrice, idempotencyKey: key, settlementMode: mode
});

function selected(store, collection, id) {
  return store.state()[collection].find(row => row.id === id);
}

async function ordinaryPurchases() {
  const store = await boot(newSeed());
  for (const [quantity, unitPrice, expected] of [
    ['2.01', '50', 101], ['4.02', '25', 101], ['3.01', '50', 151],
    ['1', '49.49999999999999', 49], ['1', '49.5', 50],
    ['1e-7', '1.005e9', 101], ['9007199254740991', '1', Number.MAX_SAFE_INTEGER],
    ['1', '0', 0], ['5e-324', '1e308', 0], ['', '10', null],
    ['-1', '10', null], ['1', '-1', null], ['1e308', '2', null],
    ['0.100000000000000001', '10', null], ['1', '0.499999999999999999', null],
  ]) {
    assert.equal(store.call('materialLineAmount', quantity, unitPrice), expected, quantity+' × '+unitPrice);
  }
  const request = purchase('A', '2.01', '50');
  const first = await store.call('addInventoryReceipt', request);
  assert.equal(first.amount, 101);
  const second = await store.call('addInventoryReceipt', purchase('B', 1, 9));
  assert.equal(second.payableId, first.payableId);
  const preview = store.call('materialMonthlySettlementPreview', first.payableId);
  assert.deepEqual([preview.netAmount,preview.taxAmount,preview.grossAmount], [110,6,116]);
  await store.call('closeMaterialMonthlySettlement', first.payableId, preview.snapshot);
  const issued = await store.call('saveInvoice', {invoiceType:'input',sourceId:first.payableId,taxMode:'含稅',
    amount:116,status:'issued',invoiceNumber:'SYN-K47-I',invoiceDate:date});
  assert.deepEqual([issued.netAmount,issued.taxAmount,issued.grossAmount], [110,6,116]);
  await store.call('addPayablePayment', {payableId:first.payableId,bankId:bank,date,amount:116,fee:0,
    feePayer:'company',paymentMethod:'銀行轉帳',idempotencyKey:'K47-PAID'});
  assert.equal(selected(store,'payables',first.payableId).paid,116);
  const balance = selected(store,'banks',bank).balance;
  assert.equal(balance,19884);
  const replay = await store.call('addInventoryReceipt',request);
  assert.equal(replay.id,first.id);
  assert.equal(selected(store,'banks',bank).balance,balance);

  const single = await store.call('addInventoryReceipt', purchase('S','2.01','50',''));
  assert.equal(selected(store,'payables',single.payableId).amount,101);
  const createAndBuy = {name:'K47 模擬材料',unit:'包',vendor,unitPrice:'50',purchaseQuantity:'2.01',
    inventoryMode:'purchase',purchaseDate:date,idempotencyKey:'SYN-MASTER'};
  const created = await store.call('saveMaterial', createAndBuy);
  await store.call('saveMaterial', createAndBuy);
  const masterReceipts = store.state().inventoryReceipts.filter(r=>r.material===created.id);
  assert.equal(masterReceipts.length,1);
  assert.equal(masterReceipts[0].amount,101);
  assert.equal(selected(store,'materials',created.id).stock,2.01);
  const before = store.state();
  await assert.rejects(store.call('addInventoryReceipt',purchase('OUT-OF-RANGE',1,'1e308','')));
  assert.deepEqual(store.state(),before);
  assert.deepEqual(store.prohibited,[]);
}

async function individualReceiptAudit() {
  const setup = await boot(newSeed());
  const booked = await setup.call('addInventoryReceipt', purchase('AUDIT','2.01','50',''));
  const historical = setup.state();
  async function mismatch(store) {
    const before = store.state();
    const audit = await store.call('financialIntegrityAudit');
    const payable = audit.payables.find(row=>row.id===booked.payableId);
    assert.deepEqual(store.state(),before,'the financial audit must be read only');
    return payable.materialLinkMismatch;
  }
  assert.equal(await mismatch(setup),false,'new individual receipt uses decimal rounding in the audit');
  const receipt = historical.inventoryReceipts.find(row=>row.id===booked.id);
  const payable = historical.payables.find(row=>row.id===booked.payableId);
  receipt.amount = payable.amount = 100;
  assert.equal(await mismatch(await boot(historical)),true,'matching linked amounts cannot mask an incorrect new line');
  delete receipt.amountRounding;
  assert.equal(await mismatch(await boot(historical)),false,'an old individual receipt still verifies under its original rule');
  receipt.amount = '100';
  assert.equal(await mismatch(await boot(historical)),false,'read-only audit retains numeric-text support for old single receipts');
  receipt.amount = payable.amount = 99;
  assert.equal(await mismatch(await boot(historical)),true,'a mismatched old individual receipt must still be reported');
}

async function historicalMonthlyLines() {
  const setup = await boot(newSeed());
  const request = purchase('LEGACY', '2.01', '50');
  const booked = await setup.call('addInventoryReceipt',request);
  const old = setup.state();
  const receipt = old.inventoryReceipts.find(r=>r.id===booked.id);
  const payable = old.payables.find(p=>p.id===booked.payableId);
  delete receipt.amountRounding;
  receipt.amount = 100;
  payable.amount = payable.settlementNetAmount = 100;
  const store = await boot(old);
  const replay = await store.call('addInventoryReceipt', request);
  assert.equal(replay.amount,100);
  const next = await store.call('addInventoryReceipt',purchase('NEW','2.01','50'));
  assert.equal(next.amount,101);
  const preview = store.call('materialMonthlySettlementPreview',payable.id);
  assert.deepEqual([preview.netAmount,preview.taxAmount,preview.grossAmount],[201,10,211]);
  await store.call('closeMaterialMonthlySettlement',payable.id,preview.snapshot);
  for (const [id,amount] of [[receipt.id,100],[next.id,101]]) assert.equal(selected(store,'inventoryReceipts',id).amount,amount);
  const reloaded = await boot(store.state());
  assert.equal(reloaded.call('materialMonthlySettlementPreview',payable.id).grossAmount,211);

  for (const [id,incorrect] of [[receipt.id,101],[next.id,100],[receipt.id,99]]) {
    const altered = store.state();
    altered.inventoryReceipts.find(r=>r.id===id).amount=incorrect;
    const bad = await boot(altered);
    assert.throws(()=>bad.call('materialMonthlySettlementPreview',payable.id),/來源或金額不一致/);
  }
  assert.deepEqual(store.prohibited,[]);
}

async function usageEdits() {
  const setup = await boot(newSeed());
  await setup.call('addInventoryReceipt',purchase('STOCK',10,50,''));
  const state = setup.state();
  const args = {date,project:state.projects[0].id,employee:state.employees[0].id,material,vendor,
    quantity:'2.01',unitPrice:'50',note:'原備註'};
  const used = await setup.call('saveMaterialUsage',args);
  assert.equal(used.amount,101);
  assert.equal(selected(setup,'materials',material).stock,7.99);

  const historical = setup.state();
  const usage = historical.materialUsages.find(row=>row.id===used.id);
  usage.amount = 100; // The historical 2.01 × 50 booking, as written by K46.1.
  const store = await boot(historical);
  const before = store.state();
  assert.equal(store.call('materialLineAmount',args.quantity,args.unitPrice,used.id),100);
  const edited = await store.call('saveMaterialUsage',{...args,note:'備註補充'},used.id);
  assert.equal(edited.amount,100);
  const changedEmployee = await store.call('saveMaterialUsage',{...args,employee:state.employees[1].id},used.id);
  assert.equal(changedEmployee.amount,100);
  assert.equal(changedEmployee.employee,state.employees[1].id);
  for(const key of ['materials','inventoryReceipts','payables','payments','invoices','bankTransactions','projectCosts']) {
    assert.deepEqual(store.state()[key],before[key],'metadata edit preserved '+key);
  }
  const revised = await store.call('saveMaterialUsage',{...args,quantity:'3.01'},used.id);
  assert.equal(revised.amount,151);
  assert.equal(selected(store,'materials',material).stock,6.99);
  assert.deepEqual(store.prohibited,[]);

  delete usage.accountingMode;
  usage.payableId = 'SYN-HISTORIC-USAGE-AP';
  const oldAP = {id:usage.payableId, payableNo:'AP-SYN-HISTORIC', date, vendor, vendorName:usage.vendorName,
    category:'材料採購', item:'案場材料使用', amount:100, paid:0, status:'未付款',
    sourceType:'material-project', sourceId:usage.id, usageIds:[usage.id]};
  historical.payables.push(oldAP);
  const linked = await boot(historical);
  const opening = linked.state();
  await linked.call('saveMaterialUsage',{...args,note:'只補備註'},usage.id);
  await linked.call('saveMaterialUsage',{...args,employee:state.employees[1].id},usage.id);
  assert.deepEqual(linked.state().payables,opening.payables,'historical linked AP and its ID must survive');
  assert.deepEqual(linked.state().materials,opening.materials);
  oldAP.paid=100;
  oldAP.status='已付清';
  const locked = await boot(historical);
  const lockedState = locked.state();
  await assert.rejects(locked.call('saveMaterialUsage',{...args,note:'已付款測試'},usage.id));
  assert.deepEqual(locked.state(),lockedState,'editing notes must preserve existing source-lock checks');
}

(async()=>{
  await ordinaryPurchases();
  await individualReceiptAudit();
  await historicalMonthlyLines();
  await usageEdits();
  console.log('PASS: decimal material previews, receipts, monthly invoices and payment, historical lines, usage edits');
})().catch(error=>{console.error(error);process.exitCode=1});
