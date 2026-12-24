'use strict';
// Synthetic read models only. Use the real Store and reader modules, never a browser session.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {boot,record}=require('../.k46-tests/store_fixture.cjs');
const seeds=JSON.parse(execFileSync(process.execPath,['.k817c-tests/verify.cjs','--seeds'],{encoding:'utf8'}));
const month='2026-11';
async function check(name,seed){
  const disputed=['mixed','lost','wrong'].includes(name);
  const wrongShare=['lost','wrong'].includes(name);
  const h=await boot(seed),before=h.state(),store={load:async()=>{}};
  for(const key of ['num','getState','monthlyPayrollGroups','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows',
    'customerDisplayName','subcontractPaymentIssue','commissionSourceReviews','unbilledWork','projectCustomerDeductions',
    'materialLineAmount','payrollPaymentTruth','payrollTransferIssue','billingFinancialState','receivableFinancialState',
    'dailyAttendanceReviews','businessDate','receiptCashAmount','receiptSettlementAmount','receiptDeductionAmount'])
    store[key]=(...args)=>h.call(key,...args);
  const providers={},notices=[],nodes=new Map();
  const document={addEventListener(){},querySelector:key=>{
    if(!nodes.has(key))nodes.set(key,{querySelector:document.querySelector});
    return nodes.get(key);
  }};
  const window={KuSheERPStore:store,KusheKpi:{attrs:()=>'',register:(k,p)=>providers[k]=p},
    KushePhase1:{toast:s=>notices.push(s)},addEventListener(){}};
  const context=vm.createContext({window,document});
  for(const mod of ['dashboard','payables','banks','reports','payroll-print']){
    const js=fs.readFileSync('assets/js/'+mod+'.js','utf8')
      .replace('window.KusheBanks = {','window.KusheBanks = {bankReconciliationView,');
    vm.runInContext(js,context,{filename:mod,timeout:3000});
  }
  const group=store.monthlyPayrollGroups()[0],full=name==='full';
  const view=window.KusheDashboard.readSnapshot(month);
  const statuses=Array.from(window.KusheBanks.bankReconciliationView(store.getState()).items,row=>row.status);
  assert.equal(statuses.length,seed.bankTransactions.length);
  assert.equal(statuses.filter(s=>s==='conflict').length,wrongShare?1:0);
  assert.equal(statuses.filter(s=>s==='normal').length,statuses.length-(wrongShare?1:0));
  assert.equal(view.payrollPaid,disputed?NaN:1600);
  assert.equal(view.payrollOpen,disputed?NaN:full?0:600);
  assert.equal(view.attentions.some(r=>r.type==='薪資付款待核對'),disputed);
  if(wrongShare)assert.ok(Number.isNaN(view.cash)&&view.cashIssues.length);
  const untouched=window.KusheDashboard.readSnapshot('2026-12');
  assert.equal(untouched.cash,0);
  assert.equal(untouched.attentions.some(r=>r.type==='薪資付款待核對'),false);
  await window.KusheReports.activate();
  nodes.get('#reportsMonth').onchange({target:{value:month}});
  const rows=record(providers.reports.read('payroll').rows.map(r=>r.cells));
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].slice(-2),disputed?['待核對','待核對']:['$1,600',full?'$0':'$600']);
  assert.equal(providers.reports.read('unpaid').rows.length,full?0:1);
  const print=window.KushePayrollPrint;
  if(disputed){
    assert.equal(print.buildView(group),null);
    // A print request can have captured an older, still-enabled screen.
    const older={...group,paymentEvidenceIssue:''};
    assert.equal(print.buildView(older),null);
    assert.equal(notices.length,2);
    assert.ok(notices.every(message=>message.includes('待核對')));
  }else{
    assert.equal(print.buildView(group).total,full?1600:2200);
    assert.equal(notices.length,0);
  }
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,0);assert.deepEqual(h.prohibited,[]);
  console.log('PASS',name,'payroll reports, dashboard, bank reconciliation and print');
}
(async()=>{
  assert.deepEqual(Object.keys(seeds).sort(),['full','lost','mixed','normal','wrong']);
  for(const [name,seed] of Object.entries(seeds))await check(name,seed);
})().catch(e=>{console.error(e.stack);process.exitCode=1});
