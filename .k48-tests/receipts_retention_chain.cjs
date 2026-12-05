'use strict';
/* K48.1: in-memory, synthetic accounting-chain smoke regression. No real ERP source or network writer. */
const assert=require('node:assert/strict');
const {boot,newSeed,record,bank}=require('../.k46-tests/store_fixture.cjs');
const BILL='SYN-K30-BILL-C', AR=BILL+'-AR';
const same=(a,b,msg)=>assert.deepEqual(a,b,msg);
const get=(rows,id)=>rows.find(x=>x.id===id);
async function main(){
  const c=await boot(newSeed());
  const initial=c.state();
  const billing=get(initial.billings,BILL),ar=get(initial.receivables,AR);
  assert(billing && ar && ar.billingId===billing.id,'synthetic billing and AR are linked');
  const originalBank=get(initial.banks,bank).balance;
  const billRead=record(c.call('billingFinancialState',BILL));
  const arRead=record(c.call('receivableFinancialState',AR));
  assert.equal(billRead.valid,true,'billing effective amounts must be valid');
  assert.equal(arRead.valid,true,'AR effective amounts must be valid');
  c.call('invoiceRows');
  c.call('commissionReleasePool');
  c.call('monthlyPayrollGroups');
  c.call('billingAllowancePreview',{scope:'billing',billingId:BILL});
  same(c.state(),initial,'read-only calls may not modify the snapshot');
  assert.equal(c.commits.length,0,'read-only calls must not commit');

  const receiptArg={receivableId:AR,date:'2026-12-05',cashAmount:5000,
    bankId:bank,paymentMethod:'銀行轉帳',fee:10,feePayer:'company',idempotencyKey:'SYN-K48-RECEIPT'};
  const receipt=await c.call('addReceipt',receiptArg);
  const afterReceipt=c.state();
  assert.equal(get(afterReceipt.receivables,AR).received,5000);
  assert.equal(get(afterReceipt.banks,bank).balance-originalBank,4990);
  assert(afterReceipt.bankTransactions.some(x=>x.sourceId===receipt.id),'receipt has a bank movement');
  const commits=c.commits.length;
  const duplicate=await c.call('addReceipt',receiptArg);
  assert.equal(duplicate.id,receipt.id,'same request is idempotent');
  same(c.state(),afterReceipt,'replay cannot duplicate receipt or bank records');
  assert.equal(c.commits.length,commits);
  const beforeReject=c.state();
  await assert.rejects(c.call('addReceipt',{...receiptArg,cashAmount:18001,idempotencyKey:'SYN-K48-OVERPAY'}));
  same(c.state(),beforeReject,'overpayment must be rejected without changing any data');

  const retentionArg={receivableId:AR,date:'2026-12-05',amount:500,
    bankId:bank,fee:0,feePayer:'company',paymentMethod:'銀行轉帳',idempotencyKey:'SYN-K48-RETENTION'};
  const retention=await c.call('addRetentionReceipt',retentionArg);
  const afterRetention=c.state();
  assert.equal(get(afterRetention.receivables,AR).retentionReceived,500);
  assert.equal(get(afterRetention.banks,bank).balance-originalBank,5490);
  assert(afterRetention.bankTransactions.some(x=>x.sourceId===retention.id));
  const again=await c.call('addRetentionReceipt',retentionArg);
  assert.equal(again.id,retention.id);
  same(c.state(),afterRetention,'retention replay cannot duplicate bank income');
  const beforeOver=c.state();
  await assert.rejects(c.call('addRetentionReceipt',{...retentionArg,amount:99999,idempotencyKey:'SYN-K48-RETENTION-OVER'}));
  same(c.state(),beforeOver,'over-retention rejects without changes');

  const beforeBilling=get(initial.billings,BILL),afterBilling=get(c.state().billings,BILL);
  assert.equal(afterBilling.retentionReceived,500,'only the matching billing retention progress is updated');
  for (const row of initial.billings.filter(x=>x.id!==BILL)) {
    same(get(c.state().billings,row.id),row,'unrelated billing must remain unchanged');
  }
  // Receipt/retention bookkeeping legitimately updates the linked billing.
  for (const key of ['payables','payments','salaryPayments','commissions','invoices','materials','inventoryReceipts']) {
    same(c.state()[key],initial[key],key+' must remain untouched by AR receipt and retention');
  }
  const after=c.state();
  const reopened=await boot(after);
  same(reopened.state(),after,'saved state survives reload unchanged');
  assert.equal(c.prohibited.length+reopened.prohibited.length,0,'no real storage or network access');
  console.log(JSON.stringify({result:'PASS',billing:BILL,receipt:5000,bankReceipt:4990,retention:500,bankDelta:5490,realData:false}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
