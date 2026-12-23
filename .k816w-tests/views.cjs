'use strict';
// In-memory readers on the existing cross-house payment fixture, no persistent storage.
process.env.PYTHONDONTWRITEBYTECODE='1';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {boot,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const seed=JSON.parse(execFileSync(process.execPath,['.k816n-tests/payroll.cjs','--browser-seed'],{encoding:'utf8'}));
const month='2026-11',date=month+'-02';
const scripts=['dashboard','projects','commissions','payroll','payroll-print','reports'].map(file=>{
  // Expose private render functions only to this isolated VM.
  const js=fs.readFileSync('assets/js/'+file+'.js','utf8')
    .replace('window.KusheDashboard = {','window.KusheDashboard = {renderProjects,renderPayroll,')
    .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,projectDesktopRows,projectMobileCards,buildProjectPresentation,peopleTab,')
    .replace('window.KusheCommissions = {','window.KusheCommissions = {filters,workforceSnapshot,workforceKpis,')
    .replace('window.KushePayroll={','window.KushePayroll={sourceReviewMarkup,');
  return [file,js];
});
function readers(h,data){
  const nodes=new Map(),toasts=[],store={getState:()=>data,load:async()=>{}};
  for(const key of ['num','monthlyPayrollGroups','salaryPaymentPlan','commissionSourceReviews','dailyAttendanceReviews',
    'payrollPaymentTruth','payrollTransferIssue','commissionBillingLink','projectCommissionSettlementPreview',
    'dailyWorkAmount','customerDisplayName','projectCustomerDeductions','materialLineAmount','unbilledWork',
    'subcontractPaymentIssue','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows'])
    store[key]=(...args)=>h.call(key,...args);
  const document={addEventListener(){},querySelectorAll:()=>[],querySelector(key){
    if(!nodes.has(key))nodes.set(key,{querySelector:q=>document.querySelector(q)});
    return nodes.get(key);
  }};
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register(){},attrs:()=>''},
    KushePhase1:{toast:text=>toasts.push(text)}};
  const ctx=vm.createContext({window,document});
  for(const [file,js] of scripts)vm.runInContext(js,ctx,{timeout:3000,filename:file+'.js'});
  return {nodes,toasts,...window};
}
async function check(field){
  const input=record(seed),work=field==='attendance';
  let original;
  if(field){
    original=input[field].find(r=>r.date===date);
    assert.ok(original.sourceId&&original.sourceType==='daily-log'&&original.employee==='E');
    input[field].push({...original,id:'SYN-COPY'});
  }
  const h=await boot(input),before=h.state(),data=h.call('getState');
  const {nodes,toasts,KusheDashboard:d,KusheProjects:p,KusheCommissions:c,KushePayroll:y,
    KushePayrollPrint:print,KusheReports:reports}=readers(h,data);
  const snap=d.readSnapshot(month),project=data.projects.find(r=>r.id==='P'),metrics=p.projectMetrics(project);
  const row=p.buildProjectPresentation(project,metrics),summary=snap.reportProjects.find(r=>r.id===project.id);
  const group=h.call('monthlyPayrollGroups').find(r=>r.employeeId==='E'&&r.month===month);
  const plan=h.call('salaryPaymentPlan',group.key,[]);
  const preview=h.call('projectCommissionSettlementPreview','E','P',[]);
  assert.equal(preview.availableAllocations.find(r=>r.house==='A').settled,true);
  c.filters.month=month;
  const view=c.workforceSnapshot(),kpis=c.workforceKpis(view),detail=y.sourceReviewMarkup(group);
  d.renderPayroll(snap);d.renderProjects(snap);
  await reports.activate();
  nodes.get('#reportsMonth').onchange({target:{value:month}});
  const report=nodes.get('#reportsApp').innerHTML;
  const markup=[nodes.get('#payrollSummary').innerHTML,nodes.get('#projectRows').innerHTML,
    p.projectDesktopRows([row]),p.projectMobileCards([row]),p.peopleTab(project,metrics.reviewIds),kpis,report];
  for(const html of markup)assert.doesNotMatch(html,/NaN|undefined|Infinity/);
  if(!field){
    assert.deepEqual([group.total,group.paid,group.outstanding,preview.total,preview.allowed],[2900,600,2300,300,true]);
    assert.deepEqual([snap.payrollTotal,snap.payrollPaid,snap.payrollOpen,metrics.laborCost,metrics.profit,summary.profit],
      [2900,600,2300,2900,6100,6100]);
    assert.deepEqual([view.totalWork,view.totalCommission,detail,plan.allowed],[2000,900,'',true]);
    assert.doesNotMatch(kpis,/待核對/);
    assert.equal(print.buildView(group).total,2900);assert.deepEqual(toasts,[]);
  }else{
    for(const value of [metrics.laborCost,metrics.totalCost,metrics.profit,summary.labor,summary.profit,
      snap.profitTotals.profit,snap.payrollTotal,snap.payrollOpen])assert.ok(Number.isNaN(value));
    for(const html of markup)assert.match(html,/待核對/);
    assert.match(report,/本期薪資總額<\/span><strong>待核對/);
    assert.match(report,/本期薪資未付<\/span><strong>待核對/);
    assert.deepEqual([view.totalWork,view.totalCommission],work?[null,900]:[2000,null]);
    assert.equal((kpis.match(/<strong>待核對<\/strong>/g)||[]).length,2);
    if(work){
      // The disputed attendance does not invalidate the independent commission.
      assert.deepEqual([preview.allowed,preview.total],[true,300]);
    }else{
      assert.equal(preview.allowed,false);
      assert.equal(preview.availableAllocations.filter(a=>a.house==='B'&&a.sourceConflict).length,2);
    }
    assert.match(detail,work?/出勤重複或人員不符，待核對/:/施工抽成重複或人員不符，待核對/);
    const ids=Array.from(detail.matchAll(/data-(attendance|commission)-id="([^"]+)"/g),m=>[m[1],m[2]]);
    const kind=work?'attendance':'commission';
    assert.deepEqual(ids.sort(),[[kind,original.id],[kind,'SYN-COPY']].sort());
    assert.equal(detail.split(work?'$1,000':'$300').length,3);
    assert.equal(print.buildView(group),null);
    assert.equal(print.buildView({employeeId:'E',month,sources:[]}),null);
    assert.equal(toasts.length,2);
    if(work){
      assert.equal(plan.allowed,false);
      assert.ok(plan.blockers.some(row=>row.code==='ATTENDANCE_SOURCE_CONFLICT'));
      await assert.rejects(h.call('addSalaryPayment',{payrollId:group.primaryPayrollId,amount:1000,bankId:bank,
        date:'2026-12-07',fee:0,feePayer:'company',idempotencyKey:'SYN-WORK-DUP'}),/出勤|核對/);
    }
  }
  assert.equal(h.commits.length,0);assert.deepEqual(h.state(),before);assert.deepEqual(h.prohibited,[]);
}
(async()=>{
  for(const field of ['', 'commissions','attendance'])await check(field);
  console.log('PASS paid A and open B, project and payroll warnings, both source rows, print and duplicate attendance payment guards, no writes');
})().catch(error=>{console.error(error.stack);process.exitCode=1});
