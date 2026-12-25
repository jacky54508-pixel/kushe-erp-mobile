'use strict';
// All transactions are in the synthetic Store. Render archived descriptions without changing them.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {boot,newSeed,bank}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const source=fs.readFileSync('assets/js/banks.js','utf8')
 .replace('window.KusheBanks = {','window.KusheBanks = {renderRows,renderLedgerMobileCards,bankMonthView,bankReconciliationView,descriptionLabel,');
const bill='SYN-K30-BILL-C',receivableId=bill+'-AR';
function seed(){
 const s=newSeed();
 for(const [k,id] of Object.entries({billings:bill,receivables:receivableId,projects:'SYN-K30-PROJECT-C',banks:bank}))
   s[k]=s[k].filter(x=>x.id===id);
 for(const k of ['receipts','retentionReceipts','bankTransactions','salaryPayments','payroll','dailyLogs','attendance',
   'invoices','commissions','materialUsages','payables','payments','commissionSettlements'])s[k]=[];
 s.employees=['A','B'].map(id=>({id,name:'合成甲'}));s.meta={};return s;
}
function bankApp(h,s,withReview=!baseline){
 const store={getState:()=>s};
 for(const m of ['num','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','businessDate',
  'employeeCashCollectionDate','customerDisplayName','receivableFinancialState','billingFinancialState','receivableChequeRows',
  ...(baseline?[]:['employeeCashIdentity']),...(withReview?['employeeCashRecordIssue']:[])])store[m]=(...args)=>h.call(m,...args);
 const window={KuSheERPStore:store,KusheKpi:{register(){}},addEventListener(){}};
 vm.runInNewContext(source,{window,document:{addEventListener(){}},console});
 return window.KusheBanks;
}
function read(h){
 const s=h.state(),n=h.commits.length;
 const app=bankApp(h,s),r=app.bankReconciliationView(s);
 const months=['2026-11','2026-12'].map(m=>app.bankMonthView(s,m));
 const posted=s.receipts.filter(x=>x.handoverStatus==='completed');
 assert.equal(r.abnormalCount,0);assert.equal(r.normalCount,posted.length);
 assert.equal(r.counts['employee-cash-pending'],2-posted.length);
 assert.equal(s.receivables[0].received,900);
 assert.equal(months[0].monthIncome,0);assert.equal(months[1].monthOpening,20000);
 assert.equal(months[1].monthIncome,400*posted.length);
 assert.equal(months[1].monthClosing,s.banks[0].balance);
 for(const x of s.receipts){
   const info=r.items.find(t=>t.sourceId===x.id);
   assert.equal(info.description.includes('代收單號 '+x.id),!baseline);
   assert.equal(info.description.includes('編號 '+x.collectorEmployeeId),!baseline);
 }
 const html=[app.renderRows(months[1]),app.renderLedgerMobileCards(months[1])];
 for(const x of posted)for(const str of html){
   assert.equal(str.includes('代收單號 '+x.id),!baseline);
   assert.equal(str.includes('編號 '+x.collectorEmployeeId),!baseline);
 }
 const tx=s.bankTransactions[0];
 if(tx){
  const ordinary={...tx,category:'一般收款',description:'原說明'};
  assert.equal(app.descriptionLabel(ordinary),'原說明');
  for(const bad of [{receiptId:'SYN-BAD'},{bankId:'SYN-BAD'},{amount:900},{receivableId:'SYN-BAD'}]){
    const item={...tx,...bad,description:'歷史說明'};
    assert.equal(app.descriptionLabel(item),'歷史說明');
  }
 }
 assert.deepEqual(h.state(),s);assert.equal(h.commits.length,n);assert.deepEqual(h.prohibited,[]);
}
async function custodyWarningsAndLateNamesake(){
 const data=seed(),namesake=data.employees.pop(),h=await boot(data);
 const row=await h.call('addReceipt',{receivableId,collectionType:'employee_cash',amount:400,collectorEmployeeId:'A',
   date:'2026-11-30',idempotencyKey:'SYN-ONLY'});
 const pending=h.state();
 await h.call('completeEmployeeCashHandover',row.id,{date:'2026-12-02',bankId:bank});
 const posted=h.state(),original=posted.bankTransactions[0].description;
 assert.doesNotMatch(original,/編號/);
 for(const state of [pending,posted])state.employees.push(namesake);
 const app=bankApp(h,posted),view=app.bankMonthView(posted,'2026-12');
 const label='合成甲（編號 A）',ref='代收單號 '+row.id;
 for(const text of [app.renderRows(view,posted),app.renderLedgerMobileCards(view,posted),
   app.bankReconciliationView(posted).items[0].description]){
   assert.ok(text.includes(label),text);
   assert.equal(text.split(ref).length,2,text);
 }
 const custom='原始備註 · '+ref;
 assert.equal(app.descriptionLabel({...posted.bankTransactions[0],description:custom},posted),custom);
 assert.equal(posted.bankTransactions[0].description,original);
 // A residual account or a replaced collector must not read as normal custody.
 for(const [state,change,withReview] of [
   [pending,{handoverBankId:bank},true],[pending,{handoverBankId:bank},false],
   [pending,{collectorEmployeeId:'B'},true],[posted,{collectorEmployeeId:'B'},true],
   [pending,{collectorEmployeeId:'SYN-MISSING'},true]
 ]){
   const damaged=structuredClone(state);
   Object.assign(damaged.receipts[0],change);
   const before=structuredClone(damaged),report=bankApp(h,damaged,withReview).bankReconciliationView(damaged);
   assert.equal(report.abnormalCount,1);
   assert.equal(report.counts['employee-cash-pending'],0);
   assert.equal(report.items[0].status,'conflict');
   assert.ok(report.items[0].description.includes(ref));
   assert.doesNotMatch(report.items[0].description,/正常待辦|已於.*完成入帳/);
   assert.deepEqual(damaged,before);
 }
 assert.equal(h.commits.length,2);assert.deepEqual(h.prohibited,[]);
 const ordinary=await boot(seed());
 await ordinary.call('addReceipt',{receivableId,amount:400,date:'2026-11-30',bankId:bank,idempotencyKey:'SYN-BANK'});
 const valid=ordinary.state(),reader=bankApp(ordinary,valid);
 assert.equal(reader.bankReconciliationView(valid).normalCount,1);
 for(const evidence of ['receipt','ledger']){
   const damaged=structuredClone(valid);
   if(evidence==='ledger')damaged.bankTransactions[0].category='員工代收繳回';
   else damaged.receipts[0].handoverStatus='completed';
   assert.equal(reader.bankReconciliationView(damaged).items[0].status,'conflict',evidence);
 }
 assert.deepEqual(ordinary.state(),valid);assert.equal(ordinary.commits.length,1);assert.deepEqual(ordinary.prohibited,[]);
}
(async()=>{
 if(!baseline)await custodyWarningsAndLateNamesake();
 const h=await boot(seed());
 for(const id of ['A','B'])await h.call('addReceipt',{receivableId,collectionType:'employee_cash',amount:400,collectorEmployeeId:id,
   date:'2026-11-30',idempotencyKey:'SYN-'+id,deductions:[{amount:50,category:'清潔費'}]});
 read(h);
 const ids=h.state().receipts.map(x=>x.id);
 for(const id of ids){
  await h.call('completeEmployeeCashHandover',id,{date:'2026-12-02',bankId:bank});read(h);
 }
 const original=h.state();
 assert.equal(new Set(original.bankTransactions.map(t=>t.description)).size,baseline?1:2);
 const archived=h.state();
 for(const t of archived.bankTransactions)t.description='合成甲 代收工程款繳回';
 const old=await boot(archived);read(old);assert.deepEqual(old.state().bankTransactions,archived.bankTransactions);
 for(const id of ids){await h.call('cancelEmployeeCashHandover',id);read(h)}
 assert.equal(h.state().banks[0].balance,20000);
 console.log(baseline?'BASELINE indistinguishable bank postings':'PASS ledger and reconciliation, custody warnings, current and later namesakes, historical display, two reversals and cross-month totals');
})().catch(e=>{console.error(e.stack);process.exitCode=1});
