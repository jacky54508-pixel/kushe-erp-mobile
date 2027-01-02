'use strict';
// Run against the current directory. --baseline reproduces the audited parent.
// Only the synthetic fixture creates receipts. Every UI read uses a frozen snapshot.
const fs=require('node:fs'), vm=require('node:vm');
const {assert,baseline,boot,seed,record,bank,ar,unchanged}=require(process.cwd()+'/.k817t-tests/fixture.cjs');
const {source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const now=Date.parse('2027-01-02T08:00:00+08:00');
const clock='globalThis.Date=class extends Date{constructor(...a){super(...(a.length?a:['+now+']))} static now(){return '+now+'}};\n';
const open=s=>boot(s,clock+source);
const dec='2026-12-31', jan='2027-01-01';
const cleanup=amount=>({category:'清潔費',amount});
const currency=new Intl.NumberFormat('zh-TW',{style:'currency',currency:'TWD',maximumFractionDigits:0});
const money=n=>Number.isFinite(n)?currency.format(n):'待核對';

function display(h,data) {
  const store={getState:()=>data,load:async()=>{}};
  for (const key of ['num','businessDate','commissionSourceReviews','dailyAttendanceReviews',
    'monthlyPayrollGroups','billingFinancialState','receivableFinancialState','invoiceRows',
    'invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductions','customerDisplayName',
    'unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions'])
    store[key]=(...args)=>h.call(key,...args);
  const input={}, host={querySelector:q=>q==='#reportsMonth'?input:null};
  const document={addEventListener(){},querySelector:q=>q==='#reportsApp'?host:{},querySelectorAll:()=>[]};
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{attrs:()=>'',register(){}}};
  const ctx=vm.createContext({window,document});
  vm.runInContext(clock,ctx);
  for (const name of ['billing-allowance-ui','banks','dashboard','projects','reports']) {
    const code=fs.readFileSync('assets/js/'+name+'.js','utf8')
      .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,');
    vm.runInContext(code,ctx,{filename:name+'.js',timeout:3000});
  }
  return {host,input,...window};
}

let cases=0;
async function check(s,label,{cost=500,unknown=false,audit,principal,net}={}) {
  const h=await open(s);
  await unchanged(h,async()=>{
    const data=h.call('getState');
    assert.ok(Object.isFrozen(data)&&Object.isFrozen(data.receipts)&&data.receipts.every(Object.isFrozen));
    if (audit) {
      const result=await h.call('financialIntegrityAudit');
      assert.ok(result.issues.some(row=>row.severity==='BLOCKING'&&row.code===audit),label);
    }
    const {KusheDashboard:home,KusheProjects:projects,KusheReports:reports,host,input}=display(h,data);
    const primary=data.projects[0], profit=20000-cost;
    const aggregate=unknown?NaN:profit-(data.projects.length>1?100:0);
    const expected=[cost,cost,profit,profit/20000*100];
    const p=projects.projectMetrics(primary);
    assert.deepEqual([p.customerDeductionCost,p.totalCost,p.profit,p.margin],expected,label);
    if (data.projects.length>1) {
      const other=projects.projectMetrics(data.projects[1]);
      assert.deepEqual([other.customerDeductionCost,other.totalCost,other.profit],[0,100,-100],label);
    }
    await reports.activate();
    for (const month of ['2026-12','2027-01']) {
      const snap=home.readSnapshot(month),row=snap.reportProjects.find(r=>r.id===primary.id);
      assert.equal(snap.verifiedRevenue,month==='2026-12'?20000:0,label);
      assert.deepEqual([row.customerDeduction,row.totalCost,row.profit,row.margin],expected,label);
      assert.equal(snap.profitTotals.totalCost,unknown?NaN:cost+(data.projects.length>1?100:0),label);
      assert.equal(snap.profitTotals.profit,aggregate,label);
      if (Number.isNaN(aggregate)) assert.ok(Number.isNaN(snap.profitTotals.margin),label);
      if (data.projects.length>1) assert.equal(snap.reportProjects.find(r=>r.id===data.projects[1].id).profit,-100,label);
      if (principal!==undefined) {
        assert.equal(snap.collected,month==='2027-01'?principal:0,label);
        assert.equal(snap.cash,month==='2027-01'?net:0,label);
      }
      input.onchange({target:{value:month}});
      if (!baseline) assert.equal(host.innerHTML.includes('data-deduction-review'),
        unknown || (Number.isNaN(cost)&&data.receipts.length>0),label);
      const total=host.innerHTML.split('data-profit-total>')[1].match(/<strong[^>]*>([^<]*)/)[1];
      assert.equal(total,money(aggregate),label);
      const firstRow=host.innerHTML.split('<tbody>')[1].split('</tr>')[0];
      const cells=Array.from(firstRow.matchAll(/<td[^>]*>(.*?)<\/td>/gs),m=>m[1].replace(/<[^>]+>/g,''));
      assert.deepEqual(cells.slice(5,8),expected.slice(0,3).map(money),label);
      if (!Number.isFinite(profit)) assert.equal(cells[8],'待核對',label);
    }
    assert.equal(h.call('getState'),data);
    assert.equal(h.commits.length,0);
  });
  cases++;
}

function withOther(s) {
  const other={id:'SYN-OTHER',name:'合成乙',customer:s.projects[0].customer};
  s.projects.push(other);
  s.projectCosts.push({id:'SYN-EXPENSE',date:dec,project:other.id,category:'運費',amount:100});
  return s;
}

async function run() {
  const original=seed();
  original.billings[0].sourceType='daily-log-summary';
  original.receivables[0].date=original.billings[0].date=dec;
  await check(original,'before collection',{cost:0});
  for (const date of [dec,jan]) {
    const h=await open(original);
    const pure={receivableId:ar,date,amount:0,deductions:[cleanup(500)],idempotencyKey:'SYN-PURE'};
    await h.call('addReceipt',pure);
    const valid=h.state();
    await check(valid,'deduction only '+date,{principal:0,net:0});
    const damaged=[
      ['bad billing',s=>s.receipts[0].billingId='SYN-WRONG',0,'CUSTOMER_DEDUCTION_PROJECT_UNRESOLVED'],
      ['missing customer',s=>delete s.receivables[0].customer,0,'CUSTOMER_DEDUCTION_PROJECT_UNRESOLVED'],
      ['missing AR project',s=>delete s.receivables[0].project,0,'CUSTOMER_DEDUCTION_PROJECT_UNRESOLVED'],
      ['missing billing project',s=>delete s.billings[0].project,0,'CUSTOMER_DEDUCTION_PROJECT_UNRESOLVED'],
      ['conflicting total',s=>s.receipts[0].deductions[0].amount=900,900,'RECEIPT_SETTLEMENT_MISMATCH'],
      ['duplicate receipt',s=>s.receipts.push(record(s.receipts[0])),1000,'DUPLICATE_RECEIPT_ID']
    ];
    for (const [name,change,prior,audit] of damaged) {
      const s=withOther(record(valid));
      change(s);
      await check(s,name+' '+date,{cost:baseline?prior:NaN,audit});
    }
    const orphan=withOther(record(original));
    orphan.receipts=[{...valid.receipts[0],receivableId:'SYN-NO-AR',billingId:'SYN-NO-BILL'}];
    await check(orphan,'unknown project '+date,{cost:0,unknown:!baseline});
    if (!baseline && date===jan) {
      for (const [name,change,cost=NaN] of [
        ['legacy aggregate only',r=>delete r.deductions,500],
        ['itemized only',r=>delete r.deductionAmount,500],
        ['amount only',r=>delete r.cashAmount,500],
        ['cashAmount only',r=>delete r.amount,500],
        ['no receipt ID',r=>delete r.id],
        ['broken settlement',r=>r.settlementAmount=400],
        ['missing lines',r=>r.deductions=[]],
        ['broken aggregate',r=>r.deductionAmount=400],
        ['negative deduction',r=>r.deductions.push(cleanup(-10))],
        ['missing amount',r=>r.deductions.push({})],
        ['null cash',r=>r.cashAmount=null],
        ['conflicting cash',r=>r.amount=100],
        ['billing ID and number disagree',(_,s)=>s.receivables[0].billingId='SYN-OTHER']
      ]) {
        const s=withOther(record(valid));
        change(s.receipts[0],s);
        await check(s,name,{cost});
      }
    }
    const lost=record(valid);
    lost.receipts=[];
    await check(lost,'missing settlement '+date,{cost:NaN});
    await check(valid,'clean again '+date);
    assert.deepEqual(h.prohibited,[]);
  }
  const mixed=await open(original);
  const entry={date:jan,receivableId:ar,bankId:bank,amount:2000,feePayer:'company',fee:15,
    deductions:[cleanup(150),{category:'垃圾清運費',amount:350}],idempotencyKey:'SYN-MIXED'};
  const cash=await open(original);
  await cash.call('addReceipt',{...entry,deductions:[],idempotencyKey:'SYN-CASH'});
  await check(cash.state(),'cash only',{cost:0,principal:2000,net:1985});
  if (!baseline) {
    const legacy=cash.state();
    legacy.receipts[0].deductionAmount=' ';
    await check(legacy,'cash with blank legacy deduction',{cost:0,principal:2000,net:1985});
  }
  assert.deepEqual(cash.prohibited,[]);
  await mixed.call('addReceipt',entry);
  const partial=mixed.state();
  assert.equal(partial.receivables[0].received,2500);
  await check(partial,'partial cash plus two deductions',{principal:2000,net:1985});
  await mixed.call('addReceipt',{...entry,idempotencyKey:'SYN-SECOND'});
  await check(mixed.state(),'distinct same-day instalments',{cost:1000,principal:4000,net:3970});
  assert.deepEqual(mixed.prohibited,[]);
  console.log(baseline?'BASELINE reproduced unverified customer deduction profits':
    'PASS deduction profits across projects, dashboard and reports, same day and cross-year',cases,'frozen cases');
}
run().catch(error=>{console.error(error);process.exitCode=1});
