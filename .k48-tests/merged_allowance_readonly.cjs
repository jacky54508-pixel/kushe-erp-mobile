'use strict';
// K48.2: synthetic data only. Real K47 Store, isolated VM and simulated cloud.
// Never imports or alters a customer backup, production storage or Supabase.
const assert=require('node:assert/strict');
const {boot,newSeed,record,bank}=require('../.k46-tests/store_fixture.cjs');
const A='SYN-K30-BILL-A',B='SYN-K30-BILL-B';
const untouched=['billings','receivables','invoices','receipts','retentionReceipts','commissions','payroll','salaryPayments','banks','bankTransactions'];
const find=(s,key,id)=>s[key].find(row=>row.id===id);
function groupInput(c) {
  const sourceIds=[A,B], context=c.call('externalBillingContext',sourceIds);
  return {sourceIds,targetBillingId:A,documentDate:'2026-10-20',status:'active',confirmed:true,
    detailMode:'unified',unified:{taxMode:'未稅',reason:'SYN K48.2 combined statement',
      lines:context.sources.flatMap(x=>x.document.originalLines.map(l=>({house:l.house,item:l.item,unit:l.unit,qty:l.qty,price:l.price})))},
    note:'SYN-K48.2 public statement',expectedSnapshot:context.snapshot,idempotencyKey:'SYN-K48.2-GROUP'};
}
function allowance(doc) {
  const allocations=[{billingId:A,reductions:{untaxed:10000,tax:500,grossTotal:10500,retention:500,receivable:10000}},
    {billingId:B,reductions:{untaxed:8000,tax:400,grossTotal:8400,retention:400,receivable:8000}}];
  return {scope:'external-document',externalDocumentId:doc.id,date:'2026-10-20',
    reason:'SYN-K48.2 confirmed negotiation',reference:'SYN-K48.2 agreement',
    allocations,approvedGrossReduction:18900,invoiceEvidence:[],idempotencyKey:'SYN-K48.2-ALLOWANCE',confirmed:true};
}
async function main(){
  const seed=newSeed();
  // This billing fixture carries verified 5% invoices; material monthly tests use a separate 8% configuration.
  seed.settings.defaultTax=5;
  const c=await boot(seed);
  const before=c.state();
  const originals=[A,B].map(id=>record(find(before,'billings',id)));
  const input=groupInput(c);
  assert.equal(c.commits.length,0,'preview must not write');
  const doc=await c.call('saveExternalBillingDocument',input);
  assert.equal(doc.status,'active');
  assert.deepEqual(record(doc.sourceIds),[A,B]);
  assert.equal(doc.targetBillingId,A,'only chosen target area faces the customer');
  const afterGroup=c.state();
  assert.equal(find(afterGroup,'billings',A).project,originals[0].project);
  for (const key of untouched)assert.deepEqual(afterGroup[key],before[key],key+' cannot change when creating customer-facing group');
  const repeat=await c.call('saveExternalBillingDocument',input);
  assert.equal(repeat.id,doc.id);
  assert.deepEqual(c.state(),afterGroup,'idempotent merged statement may not duplicate');
  const wrongInput={...input,idempotencyKey:'SYN-K48.2-BAD',expectedSnapshot:'stale'};
  await assert.rejects(c.call('saveExternalBillingDocument',wrongInput));
  assert.deepEqual(c.state(),afterGroup,'stale merge must reject without modifying ledger');

  const single=c.call('billingAllowancePreview',{scope:'billing',billingId:A,date:'2026-10-20',
    reason:'SYN wrong scope',reference:'SYN',approvedGrossReduction:10500,
    allocations:[{billingId:A,reductions:{untaxed:10000,tax:500,grossTotal:10500,retention:500,receivable:10000}}]});
  assert.equal(single.allowed,false,'individual posting is blocked when document is already merged');
  const proposed=allowance(doc);
  const preview=record(c.call('billingAllowancePreview',proposed));
  assert.equal(typeof preview.allowed,'boolean');
  assert(preview.allowed || (Array.isArray(preview.blockers)&&preview.blockers.length>0),
    'allowance preview must return either a justified admission or clear blockers');
  assert.deepEqual(c.state(),afterGroup,'allowance preview may not post and must remain read-only');
  assert.equal(preview.allowed,true,'matching historical 5% basis should admit the confirmed synthetic allowance');
  const posting={...proposed,expectedSnapshot:preview.snapshot};
  const posted=await c.call('postBillingAllowance',posting);
  assert.equal(posted.eventType,'post','allowance is a separate append-only accounting event');
  const afterPosted=c.state();
  for (const key of untouched)assert.deepEqual(afterPosted[key],afterGroup[key],
    key+' must retain original records after the separate allowance posting');
  const repeated=await c.call('postBillingAllowance',posting);
  assert.equal(repeated.id,posted.id,'same posted allowance cannot be duplicated');
  assert.deepEqual(c.state(),afterPosted,'retry must not append a second concession');
  const billA=c.call('billingFinancialState',A), billB=c.call('billingFinancialState',B);
  const arA=c.call('receivableFinancialState',A+'-AR');
  assert.equal(billA.valid,true);assert.equal(billB.valid,true);assert.equal(arA.valid,true);
  assert.equal(billA.effective.untaxed,90000,'first area effective amount reduces 10000');
  assert.equal(billB.effective.untaxed,72000,'second area effective amount reduces 8000');
  const readOnly=c.state();
  c.call('commissionReleasePool');
  c.call('monthlyPayrollGroups');
  c.call('invoiceRows');
  assert.deepEqual(c.state(),readOnly,'commission, payroll and invoice reads cannot mutate source');
  assert.deepEqual(c.prohibited,[],'no real external services or storage accessed');
  const roundtrip=await boot(c.state());
  assert.deepEqual(roundtrip.state(),c.state(),'reload retains original finance and statement');
  console.log(JSON.stringify({result:'PASS',mergedSources:[A,B],publicTarget:A,
    originalUntaxed:[100000,80000],allowancePreviewAllowed:preview.allowed,allowancePosted:true,
    allowancePreviewBlockers:preview.blockers.map(x=>x.code),paymentAndPayroll:'tested separately',
    productionWrites:0}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
