'use strict';
// Read the shipped renderers without loading auth, persistence or company data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const month = '2026-11', date = month + '-05';
const a = {id:'A',name:'合成甲'}, b = {id:'B',name:'合成乙'};
const reviews = ['C1','C2'].map(commissionId => ({commissionId,employeeId:'E',projectId:a.id,
  month,billingId:'B1',billingNumber:'SYN-001',amount:330}));
const data = {
  customers:[],banks:[],receivables:[],payables:[],receipts:[],payroll:[],salaryPayments:[],
  vendors:[],attendance:[],dailyLogs:[],employees:[],materials:[],materialUsages:[],
  bankTransactions:[],invoices:[],projects:[a,b],projectCosts:[],
  billings:[{id:'B1',project:a.id,amount:0,date},{id:'B2',project:b.id,amount:5000,date}],
  commissions:[...reviews.map(r=>({id:r.commissionId,sourceType:'billing',billingId:r.billingId,
    employee:r.employeeId,project:r.projectId,date,commission:r.amount})),
    {id:'C3',employee:'F',project:b.id,date,commission:110}]
};
const groups = [
  {key:'E',month,employeeId:'E',employeeName:'合成一',total:660,paid:660,outstanding:0,commissionReviews:reviews},
  {key:'F',month,employeeId:'F',employeeName:'合成二',total:110,paid:30,outstanding:80},
  {key:'G',month:'2026-10',employeeId:'G',total:100,paid:10,outstanding:90}
];
const before = structuredClone({data,groups});
const store = {num:n=>Number(n)||0,getState:()=>data,monthlyPayrollGroups:()=>groups,
  commissionSourceReviews:()=>reviews,unbilledWork:()=>[],dailyWorkAmount:()=>0,
  projectCustomerDeductions:()=>[],invoiceRows:()=>[],load:async()=>{}};
const providers = {}, nodes = new Map();
const window = {KuSheERPStore:store,addEventListener(){},KusheKpi:{
  register:(key,def)=>{providers[key]=def;},attrs:()=>''}};
const document = {addEventListener(){},querySelector(selector){
  if (!nodes.has(selector)) nodes.set(selector,{querySelector:s=>document.querySelector(s)});
  return nodes.get(selector);
}};
for (const file of ['projects','dashboard','reports']) {
  // Expose private views only inside this VM.
  const script = fs.readFileSync(__dirname+'/../assets/js/'+file+'.js','utf8')
    .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,projectDesktopRows,projectMobileCards,buildProjectPresentation,detailKpis,overviewTab,peopleTab,')
    .replace('window.KusheDashboard = {','window.KusheDashboard = {derive,renderProjects,renderPayroll,');
  vm.runInNewContext(script,{window,document},{timeout:3000,filename:file+'.js'});
}
function pending(markup) {
  assert.match(markup,/待核對/);
  assert.doesNotMatch(markup,/NaN|undefined|Infinity|\$330/);
}
(async () => {
  const p=window.KusheProjects, d=window.KusheDashboard, s=d.readSnapshot(month);
  const va=p.projectMetrics(a), vb=p.projectMetrics(b), row=p.buildProjectPresentation(a,va);
  const summary=s.reportProjects.find(item=>item.id===a.id);
  for (const value of [va.laborCost,va.totalCost,va.profit,va.margin,summary.labor,
    summary.totalCost,summary.profit,summary.margin,s.payrollOpen,s.payrollTotal]) assert.ok(Number.isNaN(value));
  assert.equal(s.payrollPaid,690);
  assert.equal(s.attentions.find(item=>item.type==='薪資待結算').amount,80);
  assert.equal(s.attentions.find(item=>item.type==='薪資抽成待核對').count,1);
  assert.equal(vb.profit,4890);
  assert.equal(s.reportProjects.find(item=>item.id===b.id).profit,4890);
  assert.equal(d.readSnapshot('2026-10').payrollTotal,100);
  assert.equal(d.derive(structuredClone(data),month).reportProjects.find(v=>v.id===a.id).labor,660);
  d.renderPayroll(s);
  d.renderProjects(s);
  for (const html of [nodes.get('#projectRows').innerHTML,nodes.get('#payrollSummary').innerHTML,
    p.projectDesktopRows([row]),p.projectMobileCards([row]),p.detailKpis(va),p.overviewTab(a,va),
    p.peopleTab(a,va.reviewIds)]) pending(html);
  assert.doesNotMatch(p.peopleTab(b,vb.reviewIds),/待核對/);
  await window.KusheReports.activate();
  nodes.get('#reportsMonth').onchange({target:{value:month}});
  const report=nodes.get('#reportsApp').innerHTML;
  pending(report);
  assert.match(report,/本期薪資總額<\/span><strong>待核對/);
  assert.match(report,/本期薪資未付<\/span><strong>待核對/);
  for (const action of ['payroll','unpaid']) {
    const rows=providers.reports.read(action).rows;
    assert.equal(rows.length,2);
    assert.deepEqual(Array.from(rows[0].cells).slice(2),['待核對','$660','待核對']);
    assert.deepEqual(Array.from(rows[1].cells).slice(2),['$110','$30','$80']);
  }
  assert.deepEqual({data,groups},before);
  console.log('PASS commission review in projects, home and reports, unaffected wages, foreign snapshots and immutable reads');
})().catch(error=>{console.error(error);process.exitCode=1;});
