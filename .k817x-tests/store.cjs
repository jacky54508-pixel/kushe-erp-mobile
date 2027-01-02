'use strict';
// The fixture intercepts persistence. Only synthetic Store actions create the
// source examples. All measurements use the original, frozen published state.
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,boot,seed,record,unchanged}=require(process.cwd()+'/.k817t-tests/fixture.cjs');
const {source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const now=Date.parse('2027-02-01T08:00:00+08:00');
const clock='globalThis.Date=class extends Date{constructor(...a){super(...(a.length?a:['+now+']))} static now(){return '+now+'}};\n';
const open=data=>boot(data,clock+source);
const original=seed();
const bill=original.billings[0];
original.receivables[0].date=bill.date='2025-12-31';
const proposal={scope:'billing',billingId:bill.id,date:'2026-12-31',approvedGrossReduction:500,reason:'虛構折讓',reference:'SYN-DEC',
  allocations:[{billingId:bill.id,reductions:{untaxed:500,tax:0,grossTotal:500,retention:0,receivable:500}}]};
async function apply(h,input){
  const p=h.call('billingAllowancePreview',input);
  assert.ok(p.allowed,JSON.stringify(p.blockers));
  const args={...input,confirmed:true,expectedSnapshot:p.snapshot,idempotencyKey:input.reference};
  return input.reverseOf?h.call('reverseBillingAllowance',input.reverseOf,args):h.call('postBillingAllowance',args);
}

function display(h,state){
  const providers={},monthInput={},host={querySelector:key=>key==='#reportsMonth'?monthInput:null};
  const store={getState:()=>state,load:async()=>{}};
  for(const key of ['num','businessDate','commissionSourceReviews','dailyAttendanceReviews',
    'monthlyPayrollGroups','billingFinancialState','receivableFinancialState','invoiceRows',
    'invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductions','customerDisplayName',
    'unbilledWork','dailyWorkAmount','receiptCashAmount','receiptSettlementAmount','receiptDeductions'])
    store[key]=(...args)=>h.call(key,...args);
  const document={addEventListener(){},querySelector:key=>key==='#reportsApp'?host:{},querySelectorAll:()=>[]};
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{attrs:()=>'',register:(key,provider)=>providers[key]=provider}};
  const context=vm.createContext({window,document});
  vm.runInContext(clock,context);
  for(const file of ['billing-allowance-ui','dashboard','projects','reports']){
    const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
      .replace('window.KusheDashboard = {','window.KusheDashboard = {trendPoints,')
      .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,');
    vm.runInContext(script,context,{filename:file+'.js',timeout:3000});
  }
  return {window,host,monthInput,providers};
}
const months=['2025-12','2026-12','2027-01'];
async function inspect(h,expected,billed,review=false){
  await unchanged(h,async()=>{
    const data=h.call('getState');
    assert.ok(Object.isFrozen(data)&&Object.isFrozen(data.billings[0]));
    const {window,host,providers,monthInput}=display(h,data);
    const home=window.KusheDashboard;
    await window.KusheReports.activate();
    const project=window.KusheProjects.projectMetrics(data.projects[0]);
    assert.deepEqual([project.billed,project.profit],[billed,billed]);
    const annual=home.trendPoints(data,'2027-12',3);
    assert.deepEqual(Array.from(annual,p=>p.value),expected);
    for (const [i,month] of months.entries()){
      const end=month.slice(0,4)+'-12';
      for(const range of [4,12]){
        const points=home.trendPoints(data,end,range);
        assert.equal(points.reduce((sum,row)=>sum+row.value,0),expected[i]);
      }
      const snap=home.readSnapshot(month);
      assert.equal(snap.verifiedRevenue,expected[i]);
      assert.deepEqual([snap.profitTotals.billed,snap.profitTotals.profit,snap.reportProjects[0].billed],
        [billed,billed,billed]);
      monthInput.onchange({target:{value:month}});
      const card=host.innerHTML.split('data-kpi="reports.revenue"')[1].match(/<strong>(.*?)<\/strong>/)[1];
      assert.ok(/\d/.test(card));
      assert.equal(Number(card.replace(/[^0-9-]/g,'')),expected[i]);
      const rows=providers.reports.read('revenue').rows;
      assert.equal(rows.length,Number(expected[i]!==0));
      if(rows.length)assert.equal(Number(rows[0].cells.at(-1).replace(/[^0-9-]/g,'')),expected[i]);
      assert.equal(host.innerHTML.includes('data-revenue-review'),review);
    }
    assert.equal(h.call('getState'),data);
  });
}
async function run(){
  const h=await open(original);
  const initialView=h.call('getState');
  await inspect(h,[20000,0,0],20000);
  const event=await apply(h,proposal);
  assert.deepEqual(record(initialView),original);
  const postedView=h.call('getState');
  const posted=h.state();
  assert.equal(h.commits.length,1);
  await inspect(h,[20000,-500,0],19500);
  await apply(h,{reverseOf:event.id,date:'2027-01-01',reason:'虛構撤銷',reference:'SYN-JAN'});
  const reversed=h.state();
  assert.deepEqual(record(postedView),posted);
  assert.equal(h.commits.length,2);
  assert.deepEqual(reversed.billings,original.billings);
  assert.deepEqual(reversed.receivables,original.receivables);
  assert.deepEqual(reversed.bankTransactions,original.bankTransactions);
  await inspect(h,[20000,-500,500],20000);
  await inspect(await open(reversed),[20000,-500,500],20000);

  // Some legacy dates pass Store validation after trimming/coercion but
  // the ledger still emits the original value. Never infer an accounting day.
  const cases=[
    [posted,0,'2026-12-31 ',[20000,-500,0],[20000,0,0],19500],
    [posted,0,['2026-12-31'],[20000,-500,0],[20000,0,0],19500],
    [posted,0,'0026-12-31',[20000,0,0],[20000,0,0],19500],
    [reversed,1,'2027-01-01 ',[20000,-500,500],[20000,-500,0],20000]
  ];
  for(const [state,i,date,before,after,billed] of cases){
    const copy=record(state);
    copy.meta.billingAllowances[i].date=date;
    const z=await open(copy);
    assert.deepEqual(record(z.call('allowanceAccountingRows')[i].date),date);
    await inspect(z,baseline?before:after,billed,!baseline);
    assert.deepEqual(z.state(),copy);
  }
  const invalid=record(original);
  invalid.billings[0].date='2025-12-32';
  await inspect(await open(invalid),baseline?[20000,0,0]:[0,0,0],20000,!baseline);
  const blocked=record(posted);
  blocked.meta.billingAllowances[0].date='2026-13-31';
  await assert.rejects(open(blocked),/有效日期/);
  console.log(baseline?'BASELINE Store accepts padded and array event dates and old UI counts them':
    'PASS Store 20000 / -500 / +500, reload, billing & event date warnings, cumulative profit and frozen history');
}
run().catch(error=>{console.error(error);process.exitCode=1});
