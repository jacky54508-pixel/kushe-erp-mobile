'use strict';
// Compare the same saved debit in the bank, AP and cash readers across months.
process.env.PYTHONDONTWRITEBYTECODE='1';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {boot,record,otherVendor}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const seed=JSON.parse(execFileSync(process.execPath,['.k816x-tests/controls.cjs','--browser-seed'],{encoding:'utf8'}));
const js=['dashboard','payables','banks','projects'].map(name=>[name,fs.readFileSync('assets/js/'+name+'.js','utf8')
  .replace('window.KusheBanks = {','window.KusheBanks = {bankReconciliationView,')
  .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,')]);
function readers(h,data){
  const store={getState:()=>data};
  for(const key of ['num','subcontractPaymentIssue','subcontractLedgerIssue','subcontractDebitIssue','monthlyPayrollGroups',
    'payrollPaymentTruth','payrollTransferIssue','commissionSourceReviews','dailyAttendanceReviews','customerDisplayName',
    'unbilledWork','projectCustomerDeductions','materialLineAmount','dailyWorkAmount'])store[key]=(...args)=>h.call(key,...args);
  const window={KuSheERPStore:store,KusheKpi:{register(){},attrs:()=>''},addEventListener(){}};
  const ctx=vm.createContext({window,document:{addEventListener(){},querySelector:()=>null}});
  for(const [file,script] of js)vm.runInContext(script,ctx,{filename:file+'.js',timeout:3000});
  return window;
}
const cases=[
  ['normal',{}],['renamed',{vendorName:'合成改名',projectName:'合成案場新名'}],
  ['vendor',{vendor:otherVendor}],['vendorId',{vendorId:otherVendor}],
  ['project',{project:'B'}],['projectId',{projectId:'B'}],['sourceNo',{sourceNo:'OTHER'}],
  ['payableId',{payableId:'OTHER'}],['principal',{payableAmount:1}],['debit',{actualDebit:1}],
  ['paymentId',{paymentId:'OTHER'}],['sourceId',{sourceId:'OTHER'}],
  ['fee',{fee:1}],['payer',{feePayer:'someone'}]
];
async function run(name,patch,month) {
  const input=record(seed),bad=!['normal','renamed'].includes(name);
  const debit=input.bankTransactions.find(t=>t.date.startsWith(month));
  Object.assign(debit,patch);
  const h=await boot(input),before=h.state(),data=h.call('getState');
  const w=readers(h,data),bank=w.KusheBanks.bankReconciliationView(data),ap=w.KushePayables.paymentAttribution(data);
  const bill=data.payables[0],metrics=w.KusheProjects.projectMetrics(data.projects.find(p=>p.id==='A'));
  assert.equal(bank.items.length,2);
  assert.equal(ap.review.length,Number(bad));
  assert.equal(ap.pendingPayables.has(bill.id),bad);
  assert.equal(Boolean(h.call('subcontractPaymentIssue',data,bill)),bad);
  assert.equal(h.call('subcontractPaymentIssue',data,bill,'cost'),'');
  assert.equal(metrics.totalCost,2000);
  assert.equal(metrics.profitChecks.length,0);
  for(const m of ['2026-12','2026-11','2026-12']){
    const flagged=bad&&m===month,first=m==='2026-11',label=[name,month,m].join(' ');
    const snap=w.KusheDashboard.readSnapshot(m);
    const item=bank.items.find(row=>row.date.startsWith(m));
    assert.equal(item.status,flagged?'conflict':'normal',label);
    assert.equal(snap.cash,flagged?NaN:first?-700:-1315,label);
    assert.equal(snap.cashIssues.length,Number(flagged),label);
    assert.deepEqual(Array.from(ap.rows.filter(r=>r.date.startsWith(m)),r=>r.amount),flagged?[]:[first?700:1300],label);
    if(flagged)assert.match(item.description,/外包|核對/,label);
  }
  assert.equal(h.state().banks[0].balance,17985);
  assert.deepEqual(h.state(),before);
  assert.deepEqual(h.prohibited,[]);
  assert.equal(h.commits.length,0);
}
(async()=>{
  for(const [name,patch] of cases)for(const m of ['2026-11','2026-12'])await run(name,patch,m);
  console.log('PASS',cases.length*2,'isolated monthly comparisons, no cross-month leakage, no writes');
})().catch(error=>{console.error(error.stack);process.exitCode=1});
