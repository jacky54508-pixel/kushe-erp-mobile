'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// All actions and damaged copies stay inside the synthetic Store.
const billingId='SYN-K30-BILL-C',receivableId=billingId+'-AR',projectId='SYN-K30-PROJECT-C';
const baseline=process.argv.includes('--baseline');
const oct='2026-10',nov='2026-11',dec='2026-12';
function seed(){
  const data=newSeed();
  for(const [key,entity] of Object.entries({billings:billingId,receivables:receivableId,projects:projectId,banks:bank}))data[key]=data[key].filter(r=>r.id===entity);
  for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])data[key]=[];
  data.meta={};
  return data;
}
const pay={receivableId,bankId:bank,feePayer:'company',date:'2026-11-22',paymentMethod:'銀行轉帳',fee:15,amount:500,idempotencyKey:'SYN-PAY'};
function ui(h,data){
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','businessDate','employeeCashCollectionDate','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows'])store[fn]=(...args)=>h.call(fn,...args);
 const providers={},nodes=new Map(),document={addEventListener(){},querySelectorAll(){return[]},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:()=>'',model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}}};
 const ctx=vm.createContext({window,document,console,setInterval(){}});
 for(const file of ['project-history-k36','retention-claims','receivable-cheques','dashboard','banks','projects','billing-allowance-ui','billing','reports']){
   const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
    .replace('window.KusheBanks = {','window.KusheBanks = {bankMonthView,bankReconciliationView,');
   vm.runInContext(script,ctx,{timeout:3000,filename:file+'.js'});
 }
 return {data,providers,nodes,...window};
}
async function review(h,data,check) {
  const before=record(data),n=h.commits.length,saved=h.state();
  const u=ui(h,data),banks=u.KusheBanks;
  await u.KusheReports.activate();
  function read(month) {
    u.nodes.get('#reportsMonth').onchange({target:{value:month}});
    const html=u.nodes.get('#reportsApp').innerHTML;
    const snap=u.KusheDashboard.readSnapshot(month);
    const ledger=banks.bankMonthView(data,month);
    const reconciliation=banks.bankReconciliationView(data);
    const notice=banks.periodNotice?.(snap.periodReview,month) || '';
    if(notice)assert.ok(html.includes(notice));
    else assert.doesNotMatch(html,/data-period-review/);
    return {html,snap,ledger,reconciliation,notice,
      principal:u.providers.reports.read('received').rows,ar:u.providers.ar.read('cash',{month}).rows};
  }
  check(read,banks);
  assert.deepEqual(data,before);
  assert.deepEqual(h.state(),saved);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
}
(async()=>{
  const h=await boot(seed());
  await h.call('addReceipt',pay);
  const clean=h.state(),opening=clean.banks[0].openingBalance;
  assert.equal(opening,20000);
  await review(h,clean,read=>{
    for(const m of [dec,nov,oct,nov]){
      const {snap,notice,ledger}=read(m);
      assert.equal(notice,'');
      assert.equal(snap.cash,m===nov?485:0);
      assert.equal(snap.collected,m===nov?500:0);
      assert.equal(ledger.monthClosing,m===oct?opening:opening+485);
    }
  });
  const invalid=record(clean);
  invalid.receipts[0].date=invalid.bankTransactions[0].date='2026-11-31';
  await review(h,invalid,read=>{
    const {snap,ledger,reconciliation,notice,html,principal}=read(nov);
    assert.equal(snap.cash,baseline?485:NaN);
    assert.equal(snap.collected,baseline?500:NaN);
    assert.equal(ledger.monthIncome,baseline?485:0);
    assert.equal(reconciliation.items[0].status,baseline?'normal':'conflict');
    if(!baseline){
      assert.match(notice,/銀行流水日期無效/);
      assert.match(html,/data-kpi="reports.received"[^>]*><span>[^<]*<\/span><strong>待核對/);
      assert.equal(principal[0].cells[5],'待核對');
      assert.equal(read(dec).ledger.monthOpening,opening);
      assert.equal(read(oct).notice,'');
      assert.equal(read(dec).snap.cash,0);
    }
  });
  for (const undated of [true,false]){
    const data=record(clean),id='SYN-<invalid>&';
    data.bankTransactions.push({id,date:undated?'':'2026-11-26',bankId:undated?bank:'SYN-UNKNOWN',
      direction:'in',sourceType:'manual',amount:510});
    data.banks[0].balance+=510;
    await review(h,data,(read,banks)=>{
      const {snap,notice,ledger}=read(nov);
      assert.equal(snap.bank,opening+995);
      assert.equal(snap.cash,undated?485:baseline?995:NaN);
      assert.equal(snap.collected,500);
      assert.equal(ledger.monthOpening,opening+(baseline&&undated?510:0));
      assert.equal(ledger.monthIncome,485);
      assert.equal(ledger.monthClosing,ledger.monthOpening+485);
      assert.equal(ledger.rows.length,1);
      if(!baseline){
        assert.match(notice,undated?/銀行流水缺少日期/:/找不到流水所屬的銀行帳戶/);
        assert.doesNotMatch(notice,/<invalid>/);
        assert.match(notice,/&lt;invalid&gt;&amp;/);
        const next=read(dec);
        assert.equal(next.ledger.monthOpening,opening+485);
        assert.equal(!!next.notice,undated);
        assert.ok(banks.periodNotice(next.snap.periodReview,dec,true));
        assert.equal(read(oct).snap.cash,0);
      }
    });
  }
  const lost=record(clean);
  lost.receivables[0].retentionReceived=700;
  await review(h,lost,read=>{
    for(const month of [dec,nov,dec]){
      const {snap,notice,reconciliation}=read(month);
      assert.equal(snap.collected,month===nov?500:0);
      assert.equal(snap.cash,month===nov?485:0);
      assert.equal(reconciliation.abnormalCount,baseline?0:1);
      if(!baseline){
        assert.match(notice,/保留款收回月份待核對/);
        const alert=reconciliation.items.find(r=>r.rawSourceType==='retention_summary');
        assert.equal(alert.date,'');
        assert.equal(alert.accountingAmount,null);
        assert.equal(alert.sourceNo,lost.receivables[0].sourceNo);
      }
    }
  });
  const held=await boot(seed());
  const employee=await held.call('addReceipt',{date:pay.date,receivableId,amount:500,
    collectionType:'employee_cash',collectorEmployeeId:held.state().employees[0].id,idempotencyKey:'SYN-EMP'});
  await review(held,held.state(),read=>{
    const {principal,ar,snap}=read(nov);
    assert.equal(snap.collected,500);
    if(!baseline)for(const rows of [principal,ar])assert.match(rows[0].cells[4],/代收日 2026-11-22.*待繳回/);
  });
  await held.call('completeEmployeeCashHandover',employee.id,{date:'2026-12-05',bankId:bank});
  await review(held,held.state(),read=>{
    const original=read(nov),deposited=read(dec);
    assert.equal(original.snap.collected,0);
    assert.equal(deposited.snap.collected,500);
    assert.equal(original.ar.length,1);
    assert.equal(deposited.ar.length,0);
    assert.equal(deposited.principal.length,1);
    if(!baseline)for(const rows of [original.ar,deposited.principal])
      assert.match(rows[0].cells[4],/代收日 2026-11-22.*繳回入帳日 2026-12-05/);
  });
  console.log(baseline?'BASELINE reproduced four cross-month gaps':'PASS period notices, cash, principal, opening balances and employee dates without writes');
})().catch(e=>{console.error(e);process.exitCode=1});
