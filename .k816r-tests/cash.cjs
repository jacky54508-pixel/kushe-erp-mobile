'use strict';
// Synthetic payments only. The Store runs in the existing isolated test transport.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {boot,bank,record}=require('../.k46-tests/store_fixture.cjs');
const seeds=JSON.parse(execFileSync(process.execPath,['.k816p-tests/verify.cjs','--seeds'],{encoding:'utf8'}));
const dashboard=fs.readFileSync('assets/js/dashboard.js','utf8');
const income={id:'SYN-IN',date:'2026-12-07',bankId:bank,direction:'in',type:'收入',amount:100};
let cases=0;

async function check(label,seed,dec,jan=0,additional={}) {
  const h=await boot(seed),snapshot=h.state(),data=h.call('getState');
  const store={getState:()=>data,num:n=>Number(n)||0};
  for (const key of ['monthlyPayrollGroups','payrollTransferIssue','commissionSourceReviews','unbilledWork',
    'projectCustomerDeductions','materialLineAmount','subcontractPaymentIssue','customerDisplayName'])
    store[key]=(...args)=>h.call(key,...args);
  const window={KuSheERPStore:store,KusheKpi:{register(){}}};
  vm.runInNewContext(dashboard,{window},{timeout:3000});
  const months={'2026-10':0,'2026-11':0,'2026-12':dec,'2027-01':jan,...additional};
  for(const [month,expected] of Object.entries(months)){
    const view=window.KusheDashboard.readSnapshot(month),review=Number.isNaN(expected);
    assert.equal(view.cash,expected,label+' '+month);
    assert.equal(view.cashIssues.length>0,review,label);
    assert.equal(view.attentions.find(x=>x.type==='淨現金流待核對')?.count||0,view.cashIssues.length,label);
    for(const item of view.cashIssues)assert.ok(item.payroll&&item.reason&&item.ref,label);
    if(review || (month==='2027-01'&&Number.isNaN(dec)))assert.equal(view.deltas.cash.text,'待核對',label);
  }
  assert.deepEqual(h.state(),snapshot);assert.equal(h.commits.length,0);assert.deepEqual(h.prohibited,[]);
  cases++;
  return h;
}

async function run(){
  for(const [key,field,debit] of [['regular','salaryPayments',615],['multi','commissionSettlements',915]]){
    await check(key,seeds[key],-debit);
    const mixed=record(seeds[key]);mixed.bankTransactions.push(income);
    await check(key+' with income',mixed,100-debit);
    const damage={
      missing:s=>s.bankTransactions=[],
      unrelated:s=>s.bankTransactions=[income],
      missingBoth:s=>{s[field]=[];s.bankTransactions=[income];},
      noReferences:s=>{delete s[field][0].bankTransactionId;s.bankTransactions=[];},
      orphan:s=>s[field]=[],
      repeatedId:(s,t)=>s.bankTransactions.push({...t}),
      repeatedSource:(s,t)=>s.bankTransactions.push({...t,id:'SYN-DUP'}),
      net:(s,t)=>t.employeeNetAmount-=15,
      missingNet:(s,t)=>delete t.employeeNetAmount,
      debit:(s,t)=>t.actualDebit-=15,
      fee:(s,t)=>delete t.fee,
      employee:(s,t)=>t.employee='E2',
      noDebitDate:(s,t)=>delete t.date,
      noSourceDate:s=>delete s[field][0].date,
      bothUndated:(s,t)=>{delete s[field][0].date;delete t.date;},
      bankMonth:(s,t)=>t.date='2027-01-02',
      sourceMonth:s=>s[field][0].date='2027-01-02'
    };
    for(const [label,change] of Object.entries(damage)){
      const copy=record(seeds[key]);change(copy,copy.bankTransactions[0]);
      await check(key+' '+label,copy,NaN,label.endsWith('Month')?NaN:0);
    }
  }
  await check('recipient fee counted once',seeds.recipient,-600);
  const partial=record(seeds.multi);
  partial.commissionSettlements[0].allocations.pop();
  await check('missing share',partial,NaN);
  const historical=record(seeds.regular);
  historical.bankTransactions=[];
  delete historical.payroll[0].paymentTransactionId;
  const payment=historical.salaryPayments[0];
  for(const k of ['bankTransactionId','requestFingerprint','paymentAllocationVersion','baseAmount','commissionAmount','commissionSelectionKeys'])delete payment[k];
  await check('old unlinked wage payment',historical,-615);
  const direct=record(seeds.regular);
  direct.salaryPayments=[];
  const tx=direct.bankTransactions[0];
  tx.sourceId=tx.payrollId;delete tx.salaryPaymentId;
  await check('old direct payroll transaction',direct,-615);
  // K28 recorded the employee and month on the payment but no separate bank net.
  const old=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',
    "import sys,json;sys.path.insert(0,'.p41-k28-tests');from k28_fixture import fixture;print(json.dumps(fixture('partial')))"],
    {encoding:'utf8'}));
  const prior=await check('K28 paid month',old,0,0,{'2026-05':-3617});
  const plan=prior.call('salaryPaymentPlan',old.payroll[0].id,[]);
  assert.equal(plan.allowed,true);assert.equal(plan.currentPayable,2400);
  const conflict=record(old);
  conflict.bankTransactions.find(t=>t.salaryPaymentId).fee++;
  await check('K28 fee mismatch',conflict,0,0,{'2026-05':NaN});
  console.log('PASS',cases,'salary and commission cash-flow checks with isolated months and no writes');
}
run().catch(error=>{console.error(error.stack);process.exitCode=1});
