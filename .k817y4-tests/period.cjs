'use strict';
// Simulate browser lifecycle events, with a frozen clock and a memory-only Store.
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,seed,boot,unchanged}=require(process.cwd()+'/.k817t-tests/fixture.cjs');
const dec='2026-12',jan='2027-01',feb='2027-02';
const midnight=Date.parse('2026-12-31T16:00:00Z'),february=Date.parse('2027-01-31T16:00:00Z');

function target(){
  const events={};
  return {
    addEventListener(k,f){(events[k]??=[]).push(f)},
    fire(k){assert(events[k],k);for(const f of events[k])f({target:this,type:k,persisted:true})},
    setAttribute(){},options:[],querySelectorAll(){return []}
  };
}
function session(h){
  const data=h.call('getState'),providers={},nodes={};
  let t=midnight-1,closed=0,paints=0;
  class Clock extends Date{
    constructor(...args){super(...(args.length?args:[t]))}
    static now(){return t}
  }
  const store={load:async()=>{},getState:()=>data};
  for(const k of ['num','businessDate','masterOptions','materialLineAmount','commissionSourceReviews',
    'dailyAttendanceReviews','monthlyPayrollGroups','billingFinancialState','receivableFinancialState',
    'invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductions',
    'customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptSettlementAmount',
    'receiptDeductions','subcontractPaymentIssue','payrollTransferIssue'])store[k]=(...args)=>h.call(k,...args);
  const window={...target(),KuSheERPStore:store,KusheKpi:{
    register:(k,v)=>providers[k]=v,attrs:()=>'',close(){closed++}
  }};
  const q=k=>nodes[k]??={...target(),querySelector:q};
  const document={...target(),querySelector:q,readyState:'loading',hidden:false};
  const ctx=vm.createContext({window,document,Date:Clock,
    setInterval(fn,ms){if(ms===10000)window.addEventListener('tick',fn)}});
  for(const file of ['banks','dashboard','app','reports']){
    const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
      .replace('function setupPeriod()', 'window.setupPeriod = setupPeriod; function setupPeriod()')
      .replace('function render(vm) {', 'function render(vm) { window.painted=vm; return;');
    vm.runInContext(script,ctx,{filename:file,timeout:3000});
  }
  window.setupPeriod();
  window.KusheDashboard.init();
  const reports=window.KusheReports,host=q('#reportsApp');
  let html='';
  Object.defineProperty(host,'innerHTML',{set(value){paints++;html=value},get(){return html}});
  return {
    reports,document,providers,window,q,stats:()=>[paints,closed],
    at(time){t=time},
    fire(k){(k==='visibilitychange'?document:window).fire(k)},
    choose(value){q('#reportsMonth').onchange({target:{value}})},
    check(month,pinned=false){
      assert.equal(html.match(/id="reportsMonth".*?value="(.*?)"/)[1],month);
      if(!baseline)assert(html.includes(pinned?'報表月份（已固定）':'報表月份（跟隨本月）'));
      const card=k=>html.split('data-kpi="reports.'+k+'"')[1].match(/<strong>([^<]*)/)[1];
      assert.equal(card('revenue'),month===dec?'$20,000':'$0');
      assert.equal(providers.reports.read('revenue').rows.length,month===dec?1:0);
      assert.equal(card('payroll'),month===dec?'$2,000':month===jan?'$300':'$0');
      const totals=window.KusheDashboard.readSnapshot(month).profitTotals;
      assert.deepEqual([totals.totalCost,totals.profit],[6500,13500]);
      assert(html.includes('$13,500') && html.includes('67.5%'));
    }
  };
}
function ledger(){
 const s=seed(),p=s.projects[0].id,e=s.employees.at(-1).id,old=dec+'-31',now=jan+'-01';
 const b=s.billings[0],a=s.receivables[0];
 b.sourceType='daily-log-summary';b.date=a.date=old;
 s.attendance=[{id:'SYN-ATT',employee:e,project:p,amount:2000,date:old,days:1,dailyRate:2000}];
 s.commissions=[{id:'SYN-COMM',employee:e,project:p,commission:300,date:now,untaxedAmount:1000,rate:30,status:'已列入薪資'}];
 s.payroll=[{id:'SYN-DEC',employee:e,month:dec,total:2000},{id:'SYN-JAN',employee:e,month:jan,total:300}];
 s.materialUsages=[{id:'SYN-M1',project:p,date:old,amount:300},{id:'SYN-M2',project:p,date:now,amount:400}];
 s.projectCosts=[{id:'SYN-C1',project:p,date:old,amount:2500,category:'外包'},{id:'SYN-C2',project:p,date:now,amount:500,category:'運費'}];
 a.received=500;a.receiptDate=now;a.status='部分收款';
 s.receipts=[{id:'SYN-R',receivableId:a.id,billingId:b.id,date:now,amount:0,cashAmount:0,netAmount:0,fee:0,feePayer:'company',deductions:[{id:'SYN-D',category:'清潔費',amount:500}],deductionAmount:500,settlementAmount:500}];
 return s;
}

async function lifecycle(h){
  const first=session(h);
  first.at(midnight);first.fire('focus');
  assert.equal(first.window.painted.month,jan);
  assert.deepEqual(first.stats(),[0,0]);
  await first.reports.activate();
  first.check(baseline?dec:jan);
  for(const event of ['focus','tick','pageshow','visibilitychange','storage','kushe:data-updated']){
    const u=session(h);
    await u.reports.activate();
    u.check(dec);
    u.fire('tick');u.fire('focus');
    assert.deepEqual(u.stats(),[1,0]);
    u.at(midnight);
    if(event==='visibilitychange'){
      u.document.hidden=true;u.fire('tick');u.check(dec);u.document.hidden=false;
    }
    u.fire(event);
    u.check(baseline?dec:jan);
    assert.equal(u.stats()[1],baseline?0:1);
    u.reports.deactivate();
    const before=u.stats();
    u.at(february);u.fire('tick');
    assert.deepEqual(u.stats(),before);
    await u.reports.activate();
    u.check(baseline?dec:feb);
  }
  if(baseline)return;
  const v=session(h);
  const loading=v.reports.activate();
  v.at(midnight);v.fire('tick');
  await loading;
  v.check(jan);
  v.choose(dec);
  v.q('#dashboardMonth').value='2026-11';
  v.at(february);
  for(const event of ['focus','tick','pageshow','visibilitychange','storage','kushe:data-updated']){
    v.fire(event);v.check(dec,true);
  }
  assert.equal(v.window.painted.month,'2026-11');
  v.reports.deactivate();await v.reports.activate();v.check(dec,true);
  for(const bad of ['0000-01','2027-00','2027-13','2027/02']){v.choose(bad);v.check(dec,true)}
  v.choose('');v.check(feb);
  const w=session(h);
  await w.reports.activate();
  w.choose('2026-11');
  w.at(midnight);w.choose(dec);w.fire('tick');w.check(dec,true);
  w.choose(jan);w.check(jan);
  w.at(february);w.fire('focus');w.check(feb);
  const future=session(h);
  await future.reports.activate();
  future.choose(jan);future.at(midnight);future.fire('tick');future.check(jan,true);
  future.at(february);future.fire('focus');future.check(jan,true);
}
async function run(){
  const h=await boot(ledger());
  await unchanged(h,()=>lifecycle(h));
  console.log('PASS',baseline?'reproduced stale report after New Year':'Taipei month rollover, manual selection, KPI and cumulative totals, no writes');
}
run().catch(e=>{console.error(e);process.exitCode=1});
