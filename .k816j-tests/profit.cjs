'use strict';
// Run against the working checkout, or from the K81.6I archive with --baseline.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const {newSeed,boot,bank,vendor,otherVendor}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline'), date='2026-11-02';
const cost={date,project:'A',vendor,category:'外包',description:'合成施工',amount:1500,createPayable:false};
const manual={date,projectId:'A',vendorId:vendor,category:'外包／協力廠商',item:cost.description,amount:1500};
const saveCost=(h,values={})=>h.call('saveProjectCost',{...cost,...values});
const saveBill=(h,values={})=>h.call('savePayable',{...manual,...values});
const pay=(h,payableId,amount,when,fee=0)=>h.call('addPayablePayment',{
  payableId,amount,fee,bankId:bank,date:when,feePayer:'company',idempotencyKey:'SYN-'+when
});
function seed() {
  const s=newSeed();
  for (const k in s) if (Array.isArray(s[k]) && !['banks','vendors'].includes(k)) s[k]=[];
  s.meta={};
  s.customers=['A','B'].map(id=>({id:'C'+id,name:'合成客戶'+id}));
  s.projects=['A','B'].map(id=>({id,name:'合成同名案場',customer:'C'+id,startDate:date,status:'進行中'}));
  s.billings=s.projects.map(({id,customer},i)=>({id:'BL'+id,number:'SYN-'+id,project:id,customer,date,
    amount:i?8000:10000,total:i?8000:10500,tax:i?0:500}));
  return s;
}

function readers(h) {
  const store={getState:()=>h.call('getState')};
  for (const fn of ['num','subcontractPaymentIssue','monthlyPayrollGroups','commissionSourceReviews',
    'projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','materialLineAmount'])
    store[fn]=(...args)=>h.call(fn,...args);
  const nodes={},document={addEventListener(){},querySelector:k=>nodes[k]??={}};
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register(){},attrs:()=>''}};
  const ctx=vm.createContext({window,document});
  for (const file of ['dashboard','projects','reports']) {
    // Expose only the actual read helpers inside this isolated VM.
    const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
      .replace('window.KusheDashboard = {','window.KusheDashboard = {renderProjects,')
      .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,projectDesktopRows,projectMobileCards,buildProjectPresentation,')
      .replace('window.KusheReports = Object.freeze({','window.KusheReports = Object.freeze({projectDesktop,projectMobile,');
    vm.runInContext(script,ctx,{filename:file+'.js',timeout:3000});
  }
  return {nodes,home:window.KusheDashboard,projects:window.KusheProjects,reports:window.KusheReports,
    finance:window.KusheProjectFinance.prepare(store.getState())};
}

let checks=0;
const values=r=>[r.billed,r.totalCost,r.profit,r.margin];
const kinds=r=>[...new Set(Array.from(r.profitChecks,c=>c.kind))].sort();
function check(h,expense,expected=[],billed=10000) {
  const before=h.state(), count=h.commits.length, {nodes,home,projects,reports,finance}=readers(h);
  const a=before.projects.find(p=>p.id==='A'), income=billed-expense;
  const summary=finance.summary(a), detail=projects.projectMetrics(a);
  const presentation=projects.buildProjectPresentation(a,detail);
  for (const month of ['2026-11','2026-12']) {
    const snap=home.readSnapshot(month);
    const report=snap.reportProjects.find(r=>r.id==='A'), top=snap.projects.find(r=>r.id==='A');
    const other=snap.reportProjects.find(r=>r.id==='B');
    assert.deepEqual(values(other),[8000,0,8000,100]);
    for (const row of [summary,detail,report,top]) {
      assert.ok(row,'review-only project must remain visible');
      assert.deepEqual(values(row),[billed,expense,income,billed?income/billed*100:null]);
      if (baseline) assert.equal(row.profitChecks,undefined);
      else {
        assert.deepEqual(kinds(row),expected);
        for (const c of row.profitChecks) assert.ok(c.ref && c.reason);
      }
    }
    home.renderProjects(snap);
    const table=nodes['#projectRows'].innerHTML;
    const views=[projects.projectDesktopRows([presentation]),projects.projectMobileCards([presentation]),
      reports.projectDesktop([report]),reports.projectMobile([report])];
    if (income===-100.5) {
      assert.ok(table.includes(baseline?'$-100':'-$101'));
      for (const html of views) assert.ok(html.includes('-$101'));
    }
    if (!baseline) {
      assert.deepEqual(kinds(other),[]);
      const total=snap.profitTotals;
      assert.deepEqual(values(total).slice(0,3),[billed+8000,expense,income+8000]);
      assert.ok(Math.abs(total.margin-(income+8000)/(billed+8000)*100)<1e-8);
      assert.equal(total.reviewCount,expected.length?1:0);
      for (const html of [table,...views]) {
        assert.doesNotMatch(html,/<img\b/i);
        assert.doesNotMatch(html.replace(/<[^>]+>/g,''),/NaN|undefined|Infinity/);
        assert.equal(html.includes('data-profit-review'),expected.length>0);
      }
    }
  }
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,count);
  assert.deepEqual(h.prohibited,[]);
  checks++;
}

async function run() {
  const m=await boot(seed()), ap=await saveBill(m);
  await pay(m,ap.id,1500,'2026-12-01',15);
  check(m,0,['missing']);
  const d=await boot(seed());
  await saveCost(d);
  await saveCost(d,{createPayable:true,description:'另一項施工'});
  check(d,3000,['duplicate']);
  const loss=seed();loss.billings[0].amount=0;loss.billings[0].total=loss.billings[0].tax=0;
  loss.materialUsages=[{id:'UM',project:'A',date,amount:100.5}];
  const l=await boot(loss);check(l,100.5,[],0);
  if (baseline) return console.log('Reproduced K81.6I unflagged manual AP and similar costs, plus $-100 versus -$101 for a 100.5 loss');

  const h=await boot(seed()), synced=await saveCost(h,{createPayable:true});
  check(h,1500);
  await pay(h,synced.payableId,600,'2026-11-10',15);check(h,1500);
  const payment=await pay(h,synced.payableId,900,'2026-12-03');check(h,1500);
  await h.call('deletePayablePayment',payment.id);check(h,1500);
  for (const change of [
    s=>{s.projectCosts[0].payableId='';},s=>{s.payables[0].amount=1600;},
    s=>{s.payables[0].sourceId='OTHER';},s=>{s.projectCosts[0].createPayable=false;}
  ]) {
    const broken=h.state();change(broken);check(await boot(broken),1500,['link']);
  }
  const one=await boot(seed());await saveCost(one);check(one,1500);
  await saveBill(one);check(one,1500,['manual']);
  await saveCost(one);check(one,3000,['duplicate','manual']);
  const distinct=await boot(seed());await saveCost(distinct);
  await saveCost(distinct,{vendor:otherVendor});await saveCost(distinct,{date:'2026-12-02'});
  await saveBill(distinct,{category:'材料採購'});check(distinct,4500);
  const alias=seed();
  alias.projectCosts=[{...cost,id:'PC',project:'',projectId:'A'}];
  const legacy=await boot(alias);await saveBill(legacy);check(legacy,1500,['manual']);
  const orphan=await boot(seed());await saveBill(orphan,{projectId:''});check(orphan,0);
  const noVendor=await boot(seed());await saveCost(noVendor,{vendor:''});await saveBill(noVendor);
  check(noVendor,1500,['manual']);
  const ambiguous=seed();
  ambiguous.payables=[{...manual,id:'OLD',sourceType:'manual',projectId:'',projectName:'合成同名案場'}];
  const uncertain=await boot(ambiguous), original=uncertain.state();
  const conflict=readers(uncertain).home.readSnapshot('2026-12');
  assert.ok(Number.isNaN(conflict.profitTotals.profit));
  assert.equal(conflict.unassignedProjects.length,1);
  for (const r of conflict.reportProjects) {
    assert.deepEqual(kinds(r),['assignment']);
    assert.equal(r.totalCost,0);
  }
  assert.deepEqual(uncertain.state(),original);
  assert.deepEqual(uncertain.prohibited,[]);
  const only=seed();only.billings.shift();
  const empty=await boot(only);await saveBill(empty);check(empty,0,['missing'],0);

  const many=seed();
  for (let i=0;i<6;i++) {
    many.projects.push({...many.projects[0],id:'P'+i});
    many.billings.push({...many.billings[0],id:'B'+i,project:'P'+i,number:'N'+i,amount:11000,total:11000,tax:0});
  }
  const tail=await boot(many);await saveBill(tail);
  const before=tail.state(),snap=readers(tail).home.readSnapshot('2026-11');
  assert.equal(snap.projects.length,6);
  assert.ok(!snap.projects.some(r=>r.id==='A'));
  assert.deepEqual(kinds(snap.reportProjects.find(r=>r.id==='A')),['missing']);
  assert.equal(snap.profitTotals.reviewCount,1);
  assert.equal(snap.profitTotals.profit,84000);
  assert.deepEqual(tail.state(),before);
  assert.deepEqual(tail.prohibited,[]);
  console.log('PASS',checks,'two-month comparisons across three views, plus a flagged project outside the top six');
}
run().catch(error=>{console.error(error.stack);process.exitCode=1;});
