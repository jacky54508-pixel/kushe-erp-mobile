'use strict';
// All inputs, including historical outliers, exist only in this test process.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const baseline = process.argv.includes('--baseline');
const epoch = Date.parse('2026-12-31T16:00:00Z');
const dec = '2026-12', jan = '2027-01';
const currency = new Intl.NumberFormat('zh-TW', {style:'currency', currency:'TWD', maximumFractionDigits:0});
class TaipeiMidnight extends Date {
  constructor(...args) { super(...(args.length ? args : [epoch])); }
  static now() { return epoch; }
}

function freeze(item) {
  if (item && typeof item === 'object') {
    Object.values(item).forEach(freeze);
    Object.freeze(item);
  }
  return item;
}

const bill = (id, date, amount) => ({id, number:'SYN-'+id, project:'P', date, amount, invoiceStatus:'no_invoice'});
const event = (id, date, untaxed) => ({
  id, eventId:id, eventType:untaxed<0?'post':'reverse', billingId:'A', billingNo:'SYN-A', projectId:'P', date, untaxed
});
function read(billings, events=[]) {
  const data = freeze({
    billings, events, projects:[{id:'P',name:'合成案場',startDate:'2025-05-02',status:'進行中'}],
    projectCosts:[{project:'P',category:'運費',amount:2300}], customers:[], banks:[], receipts:[],
    bankTransactions:[], receivables:[], retentionReceipts:[], payroll:[], salaryPayments:[],
    employees:[], vendors:[], invoices:[], payables:[], payments:[], dailyLogs:[], attendance:[],
    commissionSettlements:[], materialUsages:[], commissions:[]
  });
  const pristine = structuredClone(data);
  const store = Object.freeze({
    getState:()=>data, num:value=>Number(value)||0, load:async()=>{},
    masterOptions:key=>data[key], unbilledWork:()=>[], invoiceRows:()=>[], monthlyPayrollGroups:()=>[],
    allowanceAccountingRows:(source=data)=>source.events
  });
  const nodes = new Map(), kpis = {};
  const document = {
    addEventListener(){}, querySelectorAll:()=>[],
    querySelector(key) {
      if (key==='#principalSources') return null;
      if (!nodes.has(key)) nodes.set(key,{querySelector:document.querySelector});
      return nodes.get(key);
    }
  };
  const window = {
    addEventListener(){}, KuSheERPStore:store,
    KusheKpi:{attrs:()=>'', register:(key,provider)=>kpis[key]=provider}
  };
  const ctx = vm.createContext({window, document, Date:TaipeiMidnight});
  for (const file of ['dashboard','projects','reports']) {
    // Expose the shipped chart builder and project model, stopping after project markup.
    const source = fs.readFileSync('assets/js/'+file+'.js','utf8')
      .replace('window.KusheDashboard = {','window.KusheDashboard = {trendPoints,renderKpis,')
      .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,')
      .replace("window.KushePaymentCalendar.mount('#projectsApp',data);",'return;');
    vm.runInContext(source,ctx,{filename:file+'.js',timeout:3000});
  }
  const home = window.KusheDashboard;
  const points = (end,n)=>Array.from(home.trendPoints(data,end,n),p=>[p.key,p.value]);
  const totals = year => [3,4,12].map(n=>{
    const series=points(year+'-12',n);
    assert.equal(series.length,n);
    return n===3 ? series.at(-1)[1] : series.reduce((s,p)=>s+p[1],0);
  });
  function report(month, amount, ids) {
    document.querySelector('#reportsMonth').onchange({target:{value:month}});
    const html = document.querySelector('#reportsApp').innerHTML;
    const value = html.match(/data-kpi="reports\.revenue"[^>]*>[\s\S]*?<strong>([^<]*)<\/strong>/)[1];
    assert.equal(value,Number.isNaN(amount)?'待核對':currency.format(amount), month);
    const details = kpis.reports.read('revenue');
    assert.deepEqual(Array.from(details.rows,r=>r.id).sort(),[...ids].sort(),month);
    return {html,details};
  }
  return {
    points, totals, report, snapshot:month=>home.readSnapshot(month),
    notice(month) {
      home.renderKpis(home.readSnapshot(month));
      const host=document.querySelector('#revenueDateReview');
      return host.hidden?'':host.innerHTML;
    },
    revenueMonth:window.KusheProjectFinance.revenueMonth,
    async mount() {
      await window.KusheReports.activate();
      await window.KusheProjects.activate();
    },
    project:()=>window.KusheProjects.projectMetrics(data.projects[0]),
    markup:key=>document.querySelector(key).innerHTML,
    unchanged:()=>assert.deepEqual(data,pristine)
  };
}

async function outliers() {
  const original = bill('A',dec+'-31',10000);
  for (const [date,old] of [['2026-13-01',[10500,10000,10000]],['2026/12/31',[10500,10000,10000]],
    ['2026-12-32',[10500,10500,10500]]]) {
    const u=read([original,bill('bad',date,500)]);
    assert.deepEqual(u.totals(2026),baseline?old:[10000,10000,10000],date);
    u.unchanged();
  }
  if (baseline) return;
  const badDates = ['2026-12-32','2026-12-00','2026-13-10','2026-00-10','2026-04-31',
    '2026/12/31','2026-12',' 2026-12-10','2026-12-10 ','2026-12-10T12:00:00Z',
    '2026-12-10abc','2026-02-29','2100-02-29',['2026-12-10'],null,{},''];
  const broken = badDates.map((d,i)=>bill('BAD-'+i,d,500));
  const u = read([original,...broken],[event('wrong','2026-12-32',-150),event('wrong2','2026/12/31',150)]);
  await u.mount();
  for(const date of [...badDates,undefined,20261231,'0000-01-01','0099-12-31','2026-12-01\n',
    {toString:()=>dec+'-31'}]) assert.equal(u.revenueMonth(date),'');
  for(const date of ['0100-01-01','2000-02-29','2027-01-01','9999-12-31']) {
    assert.equal(u.revenueMonth(date),date.slice(0,7));
  }
  assert.deepEqual(u.totals(2026),[10000,10000,10000]);
  assert.deepEqual(u.totals(2100),[0,0,0]);
  assert.equal(u.snapshot(dec).verifiedRevenue,10000);
  for(const month of [dec,jan]) assert.equal(u.snapshot(month).revenueReview.length,badDates.length+2);
  const notice=u.notice(dec);
  assert.match(notice,/折讓 SYN-A/);
  assert.match(notice,/折讓撤銷 SYN-A/);
  assert.ok(notice.includes('SYN-BAD-'+(badDates.length-1)));
  u.report(dec,10000,['A']);
  // One period cannot claim an undated source. The all-time project still owns it.
  const all=10000+500*badDates.length;
  for(const row of [u.project(),u.snapshot(dec).profitTotals,u.snapshot(jan).reportProjects[0]]) {
    assert.deepEqual([row.billed,row.totalCost,row.profit],[all,2300,all-2300]);
  }
  u.unchanged();
  const single=read([original,{...bill('bad',dec+'-32',500),number:'SYN-<em>&'}]);
  await single.mount();
  const {html}=single.report(jan,0,[]);
  for (const view of [html,single.markup('#projectsApp'),single.notice(jan)]) {
    assert.match(view,/data-revenue-review/);
    assert.match(view,/待核對/);
    assert.ok(!view.includes('SYN-<em>'));
    assert.match(view,/SYN-&lt;em&gt;&amp;/);
  }
  single.unchanged();
}

async function periods() {
  const bills=[bill('A',dec+'-31',10000),bill('B',jan+'-01',8000),bill('C','2028-02-29',4500),
    bill('D','2000-02-29',15),bill('E','2026-03-31',200)];
  const u=read(bills,[event('post','2027-04-01',-750),event('undo','2028-01-01',750)]);
  await u.mount();
  assert.equal(u.snapshot().month,jan);
  assert.equal(u.snapshot().verifiedRevenue,8000);
  if(!baseline) assert.equal(u.notice(jan),'');
  assert.doesNotMatch(u.markup('#reportsApp'),/data-revenue-review/);
  assert.doesNotMatch(u.markup('#projectsApp'),/data-revenue-review/);
  const expected={
    '2000-02':[15,'D'],'2026-03':[200,'E'],[dec]:[10000,'A'],[jan]:[8000,'B'],
    '2027-04':[-750,'post'],'2028-01':[750,'undo'],'2028-02':[4500,'C']
  };
  for (const [year,amount] of [[2000,15],[2025,0],[2026,10200],[2027,7250],[2028,5250]]) {
    assert.deepEqual(u.totals(year),[amount,amount,amount]);
    const monthly = u.points(year+'-12',12);
    for(let i=0;i<12;i++) {
      const key=year+'-'+String(i+1).padStart(2,'0');
      const [value,id]=expected[key] || [0];
      assert.deepEqual(monthly[i],[key,value]);
      assert.equal(u.snapshot(key).verifiedRevenue,value);
      u.report(key,value,id?[id]:[]);
    }
    const quarters=u.points(year+'-12',4);
    for(let q=0;q<4;q++) {
      const subtotal=monthly.slice(3*q,3*q+3).reduce((n,row)=>n+row[1],0);
      assert.deepEqual(quarters[q],[year+' Q'+(q+1),subtotal]);
    }
  }
  assert.deepEqual(u.points(jan,12).slice(-2),[[dec,10000],[jan,8000]]);
  assert.deepEqual(u.points(jan,4).slice(-2),[['2026 Q4',10000],['2027 Q1',8000]]);
  assert.deepEqual(u.points('2028-12',3),[['2026',10200],['2027',7250],['2028',5250]]);
  assert.equal(u.project().billed,22715);
  u.unchanged();
}

async function taxBasis() {
  for(const issue of [{amount:undefined,total:1050},{untaxedAmount:999}]) {
    const u=read([{...bill('bad',dec+'-31',1000),...issue},bill('A',jan+'-01',500)]);
    await u.mount();
    assert.deepEqual(u.totals(2026),[NaN,NaN,NaN]);
    assert.deepEqual(u.totals(2027),[500,500,500]);
    assert.ok(Number.isNaN(u.snapshot(dec).verifiedRevenue));
    assert.ok(Number.isNaN(u.project().profit));
    const {details}=u.report(dec,NaN,['bad']);
    assert.equal(details.rows[0].cells.at(-1),'待核對');
    u.unchanged();
  }
}

(async()=>{
  await outliers();
  await periods();
  await taxBasis();
  console.log(baseline?'BASELINE invalid year-only and impossible monthly billing dates reproduced':
    'PASS annual, quarterly and monthly revenue, report sources, project totals, Taipei midnight and historical review');
})().catch(err=>{console.error(err);process.exitCode=1});
