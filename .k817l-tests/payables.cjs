'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,vendor,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const add='addPayablePayment',baseline=process.argv.includes('--baseline');
const script=fs.readFileSync('assets/js/payables.js','utf8').replace('window.KushePayables = {',
  'window.KushePayables = {allRows,buildPayablePresentation,mobilePayableCardMarkup,detailMarkup,');
const seed=()=>{
 const s=newSeed();
 for(const k of Object.keys(s))if(Array.isArray(s[k]))s[k]=[];
 const initial=newSeed();s.meta={};s.settings.defaultTax=5;
 s.banks=initial.banks.filter(x=>x.id===bank);s.vendors=initial.vendors.filter(x=>x.id===vendor);s.materials=initial.materials.filter(x=>x.vendor===vendor);
 s.customers=[{id:'C',name:'合成客戶'}];s.projects=[{id:'A',name:'合成案場',customer:'C',status:'進行中',startDate:'2026-10-01'}];
 return s;
};
async function prepare(kind){
 const h=await boot(seed()),date='2026-10-31';let id;
 if(kind==='manual'){
   id=(await h.call('savePayable',{vendorId:vendor,date,amount:1050,category:'材料採購',item:'合成手動應付',projectId:'A'})).id;
   await h.call('saveInvoice',{invoiceType:'input',sourceId:id,taxMode:'含稅',amount:1050,invoiceDate:date,invoiceNumber:'ZZ00000201',status:'issued'});
 }else if(kind==='sub'){
   id=(await h.call('saveProjectCost',{date,project:'A',vendor,category:'外包',description:'合成外包施工',amount:1050,createPayable:true})).payableId;
 }else{
   const monthly=kind==='monthly';
   id=(await h.call('addInventoryReceipt',{material:'material-'+vendor,date,quantity:10,unitPrice:monthly?100:105,idempotencyKey:'SYN-IN-A',...(monthly?{settlementMode:'monthly-tax'}:{})})).payableId;
   if(monthly)await h.call('closeMaterialMonthlySettlement',id,h.call('materialMonthlySettlementPreview',id).snapshot);
 }
 assert.equal(h.state().payables[0].amount,1050);
 const a={payableId:id,bankId:bank,date:'2026-11-30',amount:400,fee:15,feePayer:'company',idempotencyKey:'SYN-ONE'};
 const b={...a,date:'2026-12-01',amount:650,fee:10,feePayer:'recipient',idempotencyKey:'SYN-TWO'};
 const aa=(await h.call(add,a)).id;
 const bb=(await h.call(add,b)).id;
 assert.deepEqual(h.prohibited,[]);
 return {kind,id,aa,bb,full:h.state()};
}
function views(h,data){
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','employeeCashCollectionDate','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows','manualPaymentIssue','manualDebitIssue','subcontractDebitIssue','materialPaymentIssue','subcontractLedgerIssue','payrollTransferIssue','subcontractPaymentIssue'])store[fn]=(...args)=>h.call(fn,...args);
 store.businessDate=()=> '2026-12-25';
 const providers={},nodes=new Map(),document={addEventListener(){},querySelectorAll(){return[]},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:()=>'',model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}}};
 const ctx=vm.createContext({window,document,console,setInterval(){}});
 for(const file of ['project-history-k36','retention-claims','receivable-cheques','dashboard','payables','banks','projects','billing-allowance-ui','billing','reports']){
   const source=file==='payables'?script:fs.readFileSync('assets/js/'+file+'.js','utf8');
   vm.runInContext(source,ctx,{timeout:3000,filename:file+'.js'});
 }
 return {data,providers,nodes,...window};
}
async function verify(f, label, date, bankDate, month, reason) {
  const input=record(f.full), p=input.payments.find(row=>row.id===f.aa);
  p.date=date;
  input.bankTransactions.find(t=>t.id===p.bankTransactionId).date=bankDate;
  const h=await boot(input), before=h.state(), data=h.call('getState'), snapshot=record(data);
  const window=views(h,data), providers=window.providers;
  const ui=window.KushePayables, attr=ui.paymentAttribution(data);
  const model=ui.buildPayablePresentation(ui.allRows(data,attr).find(row=>row.id===f.id),data,attr);
  const row=model.payments.rows.find(r=>r.id===f.aa);
  const kpi=month=>providers.ap.read('paid',{month});
  const info=f.kind+' / '+label;
  const mismatch=date!==bankDate;
  const pending=Boolean(reason);
  const canDelete=!mismatch&&!['missing','impossible'].includes(label);
  const home=window.KusheDashboard.readSnapshot(month);
  await window.KusheReports.activate();
  window.nodes.get('#reportsMonth').onchange({target:{value:month}});
  const report=window.nodes.get('#reportsApp').innerHTML.match(/data-kpi="reports.ap"[^>]*>(.*?)<\/article>/)[1];
  assert.equal(Number.isNaN(home.outstandingAP),!baseline&&pending,info);
  assert.equal(report.includes('付款日期待核對'),!baseline&&pending,info);
  if(baseline){
    const material=['monthly','single'].includes(f.kind);
    assert.equal(row.needsReview,mismatch&&material,info);
    assert.equal(row.deletable,!mismatch||f.kind==='sub',info);
    assert.equal(attr.rows.some(r=>r.id===f.aa),!(mismatch&&material),info);
  }else{
    assert.equal(row.needsReview,pending,info);
    assert.equal(row.deletable,canDelete,info);
    assert.equal(row.editable,!mismatch,info);
    assert.equal(home.deltas.ap.text.includes('待核對'),pending,info);
    assert.equal(providers.reports.read('ap').rows.length,Number(pending),info);
    assert.equal(attr.rows.some(r=>r.id===f.aa),!pending,info);
    assert.equal(kpi(month).rows.some(r=>r.id===f.aa),!pending,info);
    assert.equal(kpi(month).scope.includes('待核對'),pending,info);
    if(label==='conflict')assert.match(kpi('2026-12').scope,/待核對/,info);
    if(!mismatch)assert.equal(kpi('2026-12').rows.some(r=>r.id===f.bb),true,info);
    for(const html of [ui.mobilePayableCardMarkup(model,0),ui.detailMarkup(model)]){
      assert.equal(html.includes('待核對'),pending,info);
      if(reason)assert.match(html,reason,info);
      assert.equal(html.includes('delete-payment="'+f.aa+'"'),canDelete,info);
      assert.equal(html.includes('edit-payment="'+f.aa+'"'),!mismatch,info);
      assert.ok(html.includes('415'),info);
    }
    const totals=providers.ap.read('total').rows[0].cells.slice(-2);
    assert.equal(totals.every(cell=>cell==='待核對'),pending,info);
  }
  assert.deepEqual(record(data),snapshot,info);
  assert.deepEqual(h.state(),before,info);
  assert.equal(h.commits.length,0,info);
  assert.deepEqual(h.prohibited,[],info);
  if(!baseline&&pending&&!canDelete){
    assert.throws(()=>h.call('reversalReview','deletePayablePayment',f.aa,before),/日期/);
    await assert.rejects(h.call('deletePayablePayment',f.aa),/日期/);
    assert.deepEqual(h.state(),before);
    assert.equal(h.commits.length,0);
    if(!mismatch){
      await h.call('updatePayablePayment',f.aa,{...p,date:'2026-11-30'});
      assert.equal(h.state().payments.find(row=>row.id===f.aa).date,'2026-11-30');
    }
  }
  if(!baseline&&label==='future'){
    const review=h.call('reversalReview','deletePayablePayment',f.aa,before);
    assert.match(review.message,/晚於今天/);
    await h.call('deletePayablePayment',f.aa,{expectedReversalSnapshot:review.snapshot});
    assert.equal(h.state().payments.length,1);
  }
  if(label==='normal'){
    const op='deletePayablePayment',review=baseline?null:h.call('reversalReview',op,f.aa,before);
    const [edit,undo]=await Promise.allSettled([
      h.call('updatePayablePayment',f.aa,{...p,amount:300,date:'2026-12-02'}),h.call(op,f.aa)
    ]);
    if(edit.status==='rejected')throw edit.reason;
    assert.equal(undo.status,baseline?'fulfilled':'rejected',info);
    if(!baseline){
      assert.match(undo.reason.message,/已變更/);
      assert.match(review.message,/415/);
      const latest=h.state();
      assert.equal(latest.payments.find(r=>r.id===f.aa).amount,300);
      await assert.rejects(h.call(op,f.aa,{expectedReversalSnapshot:review.snapshot}),/已變更/);
      assert.deepEqual(h.state(),latest);
      assert.equal(h.commits.length,1);
      const fresh=h.call('reversalReview',op,f.aa,latest);
      await h.call(op,f.aa,{expectedReversalSnapshot:fresh.snapshot});
      assert.equal(h.state().payments.length,1);
    }
  }
  assert.deepEqual(h.prohibited,[]);
}
(async()=>{
  for(const kind of ['manual','single','monthly','sub']){
    const f=await prepare(kind);
    await verify(f,'normal','2026-11-30','2026-11-30','2026-11');
    await verify(f,'impossible','2026-11-31','2026-11-31','2026-11',/日期無效/);
    await verify(f,'missing','','','2026-11',/日期缺漏/);
    await verify(f,'future','2099-01-10','2099-01-10','2099-01',/晚於今天/);
    await verify(f,'conflict','2026-11-30','2026-12-02','2026-11',/日期不一致/);
    await verify(f,'bank missing','2026-11-30','','2026-11',/日期不一致/);
    await verify(f,'payment missing','','2026-11-30','2026-11',/日期不一致/);
  }
  console.log(baseline?'BASELINE reproduced':'PASS','4 AP types × 7 date cases, desktop + mobile + dashboard + reports, synthetic date corrections and queued reversals');
})().catch(error=>{console.error(error);process.exitCode=1});
