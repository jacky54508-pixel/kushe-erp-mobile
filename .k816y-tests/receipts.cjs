'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require('../.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// All actions and damaged copies stay inside the synthetic Store.
const billingId='SYN-K30-BILL-C',receivableId=billingId+'-AR',projectId='SYN-K30-PROJECT-C';
const oct='2026-10',nov='2026-11',dec='2026-12';
function seed(){
  const data=newSeed();
  for(const [key,entity] of Object.entries({billings:billingId,receivables:receivableId,projects:projectId,banks:bank}))data[key]=data[key].filter(r=>r.id===entity);
  for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])data[key]=[];
  data.meta={};
  return data;
}
const pay={receivableId,bankId:bank,feePayer:'company',date:'2026-11-22',paymentMethod:'銀行轉帳',fee:15,amount:500,idempotencyKey:'SYN-PAY'};
function ui(h){
 const data=h.call('getState');
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows'])store[fn]=(...args)=>h.call(fn,...args);
 const providers={},nodes=new Map(),document={addEventListener(){},querySelectorAll(){return[]},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:()=>'',model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}}};
 const ctx=vm.createContext({window,document,console,setInterval(){}});
 for(const file of ['project-history-k36','retention-claims','receivable-cheques','dashboard','banks','projects','billing-allowance-ui','billing','reports']){
   const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
    .replace('window.KusheBilling={','window.KusheBilling={receivableHistoryPresentation,receivableDetailSummary,buildMobileReceivablePresentation,')
    .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,')
    .replace('window.KusheBanks = {','window.KusheBanks = {bankReconciliationView,');
   vm.runInContext(script,ctx,{timeout:3000,filename:file+'.js'});
 }
 return {data,providers,nodes,...window};
}
const first={...pay,deductions:[{category:'清潔費',amount:100}]};
let cases=0;
async function check(input,{gap='',november=[0,0],december=[0,0],profit=20000,known=0}={}){
 const h=await boot(input),before=h.state();
 const u=ui(h),{data,providers,nodes,KusheBilling:billing}=u,ar=data.receivables[0];
 const review=u.KusheBanks.receiptReview(data),bankView=u.KusheBanks.bankReconciliationView(data);
 const expected=gap?1:0;
 assert.equal(review.gaps.size,expected);
 const alerts=bankView.items.filter(item=>item.rawSourceType==='receivable_summary');
 assert.equal(alerts.length,expected);
 if(gap){
   assert.equal(alerts[0].status,'missing-source');
   assert.equal(alerts[0].sourceNo,ar.sourceNo);
   assert.deepEqual([alerts[0].accountingAmount,alerts[0].bankAmount,alerts[0].difference],[null,null,null]);
   assert.equal(alerts[0].transactionIds.length,0);
   assert.equal(alerts[0].date,gap==='unknown'?'':ar.receiptDate);
   assert.ok(alerts[0].description.includes('收款明細'));
 }
 const metrics=u.KusheProjects.projectMetrics(data.projects[0]);
 assert.equal(metrics.billed,20000);
 assert.equal(metrics.profit,gap?NaN:profit);
 if(gap){
   assert.ok(metrics.issues.some(v=>v.includes('收款明細')));
   assert.ok([metrics.totalCost,metrics.margin,metrics.customerDeductionCost].every(Number.isNaN));
 }
 const presentation=billing.receivableHistoryPresentation(data,receivableId);
 assert.equal(presentation.payments.length,data.receipts.length);
 const detail=billing.receivableDetailSummary(ar,ar,null,presentation.history,false);
 assert.equal(detail.includes('收款待核對'),Boolean(gap));
 const mobile=billing.buildMobileReceivablePresentation(ar,data);
 assert.equal(Boolean(mobile.gap),Boolean(gap));
 assert.equal(mobile.payments.length,data.receipts.length);
 await u.KusheReports.activate();
 for(const [month,[paid,net]] of [[oct,[0,0]],[nov,november],[dec,december],[nov,november]]){
   const snap=u.KusheDashboard.readSnapshot(month),uncertain=gap===month;
   assert.equal(snap.collected,uncertain?NaN:paid,month+' receipt');
   assert.equal(snap.cash,uncertain?NaN:net,month+' bank');
   assert.equal(snap.attentions.some(x=>x.type==='收款月份待核對'),gap==='unknown');
   assert.equal(snap.bank,data.banks[0].balance);
   assert.equal(snap.profitTotals.profit,gap?NaN:profit);
   assert.equal(snap.outstandingAR,ar.amount-ar.received);
   if(uncertain){
     assert.equal(snap.cashIssues.length,1);
     assert.equal(snap.deltas.collected.text,'待核對');
     assert.ok(Number.isNaN(snap.principalSources.review));
     assert.equal(snap.principalSources.prior,known);
   }
   if(month===dec&&gap===nov){
     assert.equal(snap.deltas.collected.text,'待核對');
     assert.equal(snap.deltas.cash.text,'待核對');
   }
   nodes.get('#reportsMonth').onchange({target:{value:month}});
   const html=nodes.get('#reportsApp').innerHTML;
   const value=html.match(/data-kpi="reports.received"[^>]*><span>[^<]*<\/span><strong>([^<]+)<\/strong>/)[1];
   assert.equal(uncertain?value:Number(value.replace(/[^0-9-]/g,'')),uncertain?'待核對':paid);
   for(const rows of [providers.reports.read('received').rows,providers.ar.read('cash',{month}).rows]){
     assert.equal(rows.filter(x=>x.cells[5]==='待核對').length,Number(uncertain));
     if(uncertain)assert.equal(rows.find(x=>x.cells[5]==='待核對').cells[1],ar.sourceNo);
   }
 }
 assert.deepEqual(h.state(),before);
 assert.deepEqual(h.prohibited,[]);
 assert.equal(h.commits.length,0);
 cases++;
}
async function run(){
 const h=await boot(seed());
 await h.call('addReceipt',first);
 const full=h.state();
 if(process.argv.includes('--browser-seed'))return process.stdout.write(JSON.stringify(full));
 const ar=full.receivables[0];
 assert.deepEqual([ar.received,ar.legacyReceived,full.banks[0].balance],[600,0,20485]);
 const lost={...full,receipts:[],bankTransactions:[]};
 const audit=await (await boot(lost)).call('financialIntegrityAudit');
 assert.ok(audit.issues.some(row=>JSON.stringify(row).includes('STORED_RECEIVED_MISMATCH')));
 await check(full,{november:[500,485],profit:19900});
 await check(lost,{gap:nov});
 const plain=await boot(seed());
 await plain.call('addReceipt',pay);
 const plainLost={...plain.state(),receipts:[],bankTransactions:[]};
 await check(plainLost,{gap:nov});
 for(const receiptDate of ['', '2026-02-30','bad']){
   await check({...lost,receivables:[{...ar,receiptDate}]},{gap:'unknown'});
 }
 const other={id:'SYN-OTHER',bankId:bank,date:pay.date,direction:'in',amount:90,sourceType:'manual'};
 await check({...lost,bankTransactions:[other]},{gap:nov});
 const otherProject={id:'P2',name:'合成乙',customer:ar.customer};
 const split={...lost,projects:[...lost.projects,otherProject]};
 const unrelated=ui(await boot(split)).KusheProjects.projectMetrics(otherProject);
 assert.equal(unrelated.profit,0);
 assert.equal(unrelated.issues.length,0);
 // A different month or another instalment cannot stand in for a lost receipt.
 await h.call('addReceipt',{...pay,date:'2026-12-10',amount:300,idempotencyKey:'SYN-D'});
 const two=h.state(), keep=date=>({...two,receipts:two.receipts.filter(r=>r.date===date),
    bankTransactions:two.bankTransactions.filter(t=>t.date===date)});
 await check(two,{november:[500,485],december:[300,285],profit:19900});
 await check(keep(pay.date),{gap:dec,november:[500,485]});
 await check(keep('2026-12-10'),{gap:'unknown',december:[300,285]});
 const same=await boot(full);
 await same.call('addReceipt',{...pay,date:'2026-11-25',amount:300,idempotencyKey:'SYN-B'});
 await check({...same.state(),receipts:full.receipts,bankTransactions:full.bankTransactions},{gap:nov,known:500});
 const legacy={...plainLost,receivables:[{...plainLost.receivables[0],legacyReceived:500}]};
 const tx={id:'SYN-HIST',sourceId:receivableId,sourceType:'receivable',bankId:bank,date:pay.date,direction:'in',amount:485,fee:15,feePayer:'company'};
 await check({...legacy,bankTransactions:[tx]},{november:[500,485]});
 await check({...legacy,bankTransactions:[{...tx,date:'2026-12-05'}]},{december:[500,485]});
 await check(legacy,{gap:nov});
 for(const patch of [{sourceType:'manual',category:'入帳'},{sourceType:'salary',category:'收款'},
   {note:'保留款'},{amount:400},{sourceId:'different'},{direction:'out'}]){
   await check({...legacy,bankTransactions:[{...tx,sourceNo:ar.sourceNo,...patch}]},{gap:nov});
 }
 await check({...legacy,bankTransactions:[{...tx,sourceType:'legacy',sourceId:'',sourceNo:ar.sourceNo,
   category:'應收收款'}]},{november:[500,485]});
 const oldNoDate=record(legacy);
 for (const field of ['legacyReceived','bankId','receiptDate']) delete oldNoDate.receivables[0][field];
 await check(oldNoDate);
 const historical=record(legacy);
 delete historical.receivables[0].legacyReceived;
 await check(historical,{gap:nov});
 const withoutDate=record(legacy);
 Object.assign(withoutDate.receivables[0],{bankId:'',receiptDate:''});
 await check(withoutDate);
 const otherReceipt=await boot(seed());
 await otherReceipt.call('addReceipt',{date:pay.date,receivableId,amount:0,deductions:first.deductions,idempotencyKey:'SYN-DEDUCTION'});
 await check(otherReceipt.state(),{profit:19900});
 const held=await boot(seed());
 const cash=await held.call('addReceipt',{date:pay.date,receivableId,amount:500,collectionType:'employee_cash',
   collectorEmployeeId:held.state().employees[0].id,idempotencyKey:'SYN-EMP'});
 await check(held.state(),{november:[500,0]});
 await held.call('completeEmployeeCashHandover',cash.id,{date:'2026-12-05',bankId:bank});
 await check(held.state(),{december:[500,500]});
 console.log('PASS',cases,'settlement scenarios, 4 period selections each, no writes on review');
}
run().catch(error=>{console.error(error);process.exitCode=1});
