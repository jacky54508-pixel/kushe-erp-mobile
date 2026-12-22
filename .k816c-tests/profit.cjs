'use strict';
const {newSeed,boot,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// Run from the checkout root or an isolated archive of the parent for --baseline.
// All records are synthetic. The Store harness rejects network and local storage.
const baseline=process.argv.includes('--baseline');
const date='2026-11-02',month=date.slice(0,7);
function seed(){
 const s=newSeed();for (const k in s) if(Array.isArray(s[k])&&!['banks','vendors','employees','materials'].includes(k))s[k]=[];
 s.meta={};s.customers=[{id:'C1',name:'測試甲客戶'},{id:'C2',name:'測試乙客戶'}];
 s.projects=['A','B'].map((id,i)=>({id,name:'合成同名工程',customer:s.customers[i].id,status:'進行中',startDate:date}));
 s.billings=s.projects.map((p,i)=>({id:'BL'+p.id,project:p.id,customer:p.customer,projectName:p.name,date,number:'SYN-'+p.id,amount:[10000,8000][i],tax:0,total:[10000,8000][i],grossTotal:[10000,8000][i],invoiceStatus:'no_invoice'}));
 return s;
}
async function view(h,m=month){
 const data=h.call('getState'),before=record(data),count=h.commits.length;
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions'])store[fn]=(...args)=>h.call(fn,...args);
 const providers={},nodes=new Map(),document={addEventListener(){},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:()=>''}};
 const ctx=vm.createContext({window,document,console});
 for(const file of ['dashboard','projects','billing-allowance-ui','reports']){
   const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
    .replace('window.KusheProjects={','window.KusheProjects={projectReviewMarkup:typeof projectReviewMarkup==="function"?projectReviewMarkup:null,projectMetrics,projectDesktopRows,projectMobileCards,buildProjectPresentation,')
    .replace('window.KusheDashboard = {','window.KusheDashboard = {trendPoints,renderProjects,');
   vm.runInContext(script,ctx,{timeout:3000,filename:file+'.js'});
 }
 const p=window.KusheProjects,d=window.KusheDashboard,r=window.KusheReports;
 const s=d.readSnapshot(m);d.renderProjects(s);
 const projects=data.projects.map(row=>{const x=p.projectMetrics(row);return {id:row.id,billed:x.billed,cost:x.totalCost,material:x.materialCost,labor:x.laborCost,other:x.otherCost,deduction:x.customerDeductionCost,profit:x.profit,margin:x.margin,presentation:p.buildProjectPresentation(row,x)}});
 const fmt=n=>Number.isNaN(n)?'待核對':new Intl.NumberFormat('zh-TW',{style:'currency',currency:'TWD',maximumFractionDigits:0}).format(n);
 const simplify=row=>[row.billed,row.totalCost??row.cost,row.profit];
 await r.activate();nodes.get('#reportsMonth').onchange({target:{value:m}});
 const html=nodes.get('#reportsApp').innerHTML,dash=nodes.get('#projectRows').innerHTML;
 const clean=x=>x.replace(/<small>.*?<\/small>/g,'').replace(/<[^>]*>/g,'');
 const flatten=(he,ix)=>[...he.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(t=>[...t[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(t=>clean(t[1]))).filter(row=>row.length>3).map(row=>ix.map(i=>row[i]));
 const reportRows=flatten(html.match(/reports-project-desktop[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)?.[1]||'',[1,6,7]);
 const homeRows=flatten(dash,[1,8,9]);
 const asText=rows=>Array.from(rows,x=>simplify(x).map(fmt));
 assert.deepEqual(reportRows,asText(s.reportProjects),'report desktop');
 assert.deepEqual(homeRows,asText(s.projects).map(r=>r.map(x=>x.replace('-$','$-'))),'dashboard');
 for(const x of s.reportProjects)assert(html.includes(fmt(x.profit)+'</strong></header>'),'report mobile');
 for(const row of projects){
  const html=p.projectDesktopRows([row.presentation]);assert.deepEqual(flatten(html,[4,7,8]),asText([row]),'project desktop');assert(p.projectMobileCards([row.presentation]).includes(fmt(row.profit)),'project mobile');
 }
 const finance=window.KusheProjectFinance?.prepare(data);
 const warnings=finance?.unassigned || [];
 if(finance){
   const review=p.projectReviewMarkup(finance);
   assert.equal(review.includes('data-project-review'),warnings.length>0);
   assert.doesNotMatch(review,/<img|onerror=evil\(\)>/);
   if(!Number.isFinite(s.verifiedRevenue)){
     assert.ok(providers.reports.read('revenue').rows.some(row=>row.cells.at(-1)==='待核對'));
     assert.ok(Number.isNaN(d.trendPoints(data,m,12).at(-1).value));
   }
 }
 const sorted=rows=>Array.from(rows).sort((x,y)=>x.id.localeCompare(y.id)).map(x=>[x.id,...simplify(x)]);
 assert.deepEqual(record(data),before);assert.deepEqual(h.state(),before);assert.deepEqual(h.prohibited,[]);assert.equal(h.commits.length,count);
 const revenue=html.match(/data-kpi="reports.revenue"[^>]*><span>([^<]+)<\/span><strong>([^<]+)/);
 return {warnings,home:sorted(s.projects),project:sorted(projects),report:sorted(s.reportProjects),revenue:[s.revenueBasis,s.revenue,revenue?.[1],revenue?.[2]],detail:projects.map(({presentation,...x})=>x)};
}

const fixed=(s,extra={})=>{s.projectCosts=[{id:'PC',projectName:s.projects[0].name,date,amount:2200,...extra}]};
const oldBill=(s,spec)=>{s.billings[0]={id:'BLA',number:'SYN-A',project:'A',customer:'C1',date,...spec}};
const oldUsage=(s,spec)=>{s.materialUsages=[{id:'UM',project:'A',date,quantity:3,unitPrice:100,...spec}]};
const tests={
 'normal':s=>{fixed(s,{project:'A'});oldUsage(s,{amount:300});s.attendance.push({id:'AT',date,project:'A',employee:s.employees[0].id,amount:2000});s.commissions.push({id:'COM',date,project:'A',employee:s.employees[0].id,commission:500,status:'已列入薪資'})},
 'project':s=>fixed(s,{project:'A'}),
 'projectId':s=>fixed(s,{projectId:'A'}),
 'projectIdReverse':s=>{fixed(s,{projectId:'A'});s.projects.reverse();s.billings.reverse()},
 'emptyProjectWithId':s=>fixed(s,{project:'',projectId:'A'}),
 'nameOnly':s=>fixed(s),
 'uniqueName':s=>{s.projects[1].name='不同工程';fixed(s)},
 'invalidId':s=>fixed(s,{projectId:'SYN-GONE'}),
 'knownIdConflictingName':s=>{s.projects[1].name='不同工程';fixed(s,{projectId:'A',projectName:'不同工程'})},
 'conflictingIds':s=>fixed(s,{project:'A',projectId:'B'}),
 'laborAlias':s=>{s.attendance=[{id:'E',date,projectId:'A',projectName:s.projects[0].name,amount:2000,employee:s.employees[0].id}]},
 'materialAlias':s=>oldUsage(s,{amount:300,project:undefined,projectId:'A',projectName:s.projects[0].name}),
 'billAlias':s=>{delete s.billings[0].project;s.billings[0].projectId='A'},
 'materialNoAmt':s=>oldUsage(s,{}),
 'materialRounding':s=>oldUsage(s,{quantity:2.5,unitPrice:101}),
 'materialZero':s=>oldUsage(s,{amount:0}),
 'materialBlank':s=>oldUsage(s,{amount:''}),
 'materialRecorded':s=>oldUsage(s,{amount:280}),
 'untaxedAmount':s=>oldBill(s,{untaxedAmount:10000,total:10500}),
 'preTaxAmount':s=>oldBill(s,{preTaxAmount:10000,total:10500}),
 'totalOnly':s=>oldBill(s,{total:10500}),
 'amountConflict':s=>oldBill(s,{amount:10000,untaxedAmount:9900,total:10500}),
 'noBill':s=>{s.billings.shift();fixed(s,{project:'A'})},
 'nameOnlyNoActivity':s=>{s.billings=[];fixed(s)},
 'separateMonths':s=>{s.billings[0].date='2026-10-01';fixed(s,{project:'A'})},
 'noAmounts':s=>oldBill(s,{}),
 'blankRate':s=>oldUsage(s,{unitPrice:' '}),
 'decimalRate':s=>oldUsage(s,{quantity:'2.01',unitPrice:'50'}),
 'sameNameCustomer':s=>fixed(s,{customerId:'C1'}),
 'wrongCustomer':s=>fixed(s,{projectId:'A',customerId:'C2'}),
 'unrelatedManual':s=>{s.payables.push({id:'P',date,project:'A',sourceType:'manual',amount:1500})},
 'workOnly':s=>{
    const work={project:'',projectName:'無固定案場／純點工',date,employee:s.employees[0].id};
    s.dailyLogs.push({...work,id:'DAY',workOnly:true,items:[],workRate:2400,workMode:'daily',workQty:1});
    s.attendance.push({...work,id:'ATT',sourceId:'DAY',sourceType:'daily-log',amount:2400})
 },
 'escaped':s=>fixed(s,{id:'<img src=x onerror=evil()>'}),
 'zeroPrice':s=>oldUsage(s,{unitPrice:0}),
 'invalidRecorded':s=>oldUsage(s,{amount:'n/a'}),
 'singleCharge':s=>{
    const r={date,employee:s.employees[0].id,project:'A'};
    s.dailyLogs.push({...r,id:'LOG',workMode:'daily',workRate:2400,workQty:1,commission:1000,items:[]});
    s.attendance.push({...r,id:'ATT',amount:2400,sourceId:'LOG',sourceType:'daily-log'});
    s.commissions.push({...r,id:'COM',commission:1000,sourceId:'LOG',sourceType:'daily-log'});
 }
};
async function check(name){
  const s=seed();tests[name](s);
  const h=await boot(s),v=await view(h);
  assert.deepEqual(v.home,v.report,name);
  assert.equal(h.commits.length,0);
  return v;
}
async function reproduce(){
  const original=await check('projectId');
  assert.equal(original.project[1][2],2200);
  assert.equal(original.home[1][2],0);
  const bill=await check('billAlias');
  assert.equal(bill.project[1][1],18000);
  assert.equal(bill.home[1][1],8000);
  const material=await check('materialNoAmt');
  assert.equal(material.project[0][2],300);
  assert.equal(material.home[0][2],0);
  const total=await check('totalOnly');
  assert.equal(total.project[0][1],0);
  assert.equal(total.report[0][1],10500);
  console.log('Reproduced K81.6A same-name revenue and cost, missing material amount and total-only bill differences');
}
async function allowance(){
  const spec=JSON.parse(require('node:child_process').execFileSync('python3',['.p41-k31-tests/fixture.py']));
  const data=newSeed();data.settings.defaultTax=5;
  const h=await boot(data),original=h.state(),post={...spec.inputs[0],date:'2026-11-10'};
  const read=async(net,delta)=>{
    const nov=await view(h,month),oct=await view(h,'2026-10');
    assert.equal(oct.revenue[1],200000);
    assert.equal(nov.revenue[1],delta);
    for(const snap of [oct,nov])for(const key of ['project','home','report']){
      assert.deepEqual(snap[key].find(row=>row[0]==='SYN-K30-PROJECT-A').slice(1),[net,0,net]);
    }
  };
  await read(100000,0);
  const preview=h.call('billingAllowancePreview',post);
  assert.equal(preview.allowed,true);
  const event=await h.call('postBillingAllowance',{...post,expectedSnapshot:preview.snapshot});
  await read(90000,-10000);
  const undo={reverseOf:event.id,date:'2026-11-15',reason:'SYN-REVERSAL',reference:'SYN-CONFIRM',invoiceEvidence:[],idempotencyKey:'SYN-UNDO',confirmed:true};
  const reverse=h.call('billingAllowancePreview',undo);
  assert.equal(reverse.allowed,true);
  await h.call('reverseBillingAllowance',event.id,{...undo,expectedSnapshot:reverse.snapshot});
  await read(100000,0);
  for(const key of ['billings','receivables','banks','bankTransactions','payroll','salaryPayments'])assert.deepEqual(h.state()[key],original[key]);
  assert.deepEqual(h.prohibited,[]);
  console.log('PASS cross-month allowance and reversal, unchanged source and paid records');
}
async function run(){
  if(baseline)return reproduce();
  const expected={
    normal:5000,project:2200,projectId:2200,projectIdReverse:2200,emptyProjectWithId:2200,
    uniqueName:2200,invalidId:0,knownIdConflictingName:2200,laborAlias:2000,materialAlias:300,
    billAlias:0,materialNoAmt:300,materialRounding:253,materialZero:0,materialBlank:300,materialRecorded:280,
    untaxedAmount:0,preTaxAmount:0,separateMonths:2200,blankRate:NaN,decimalRate:101,sameNameCustomer:2200,
    wrongCustomer:NaN,unrelatedManual:0,workOnly:0,zeroPrice:0,invalidRecorded:NaN,singleCharge:3400
  };
  for(const name of Object.keys(tests)){
    const v=await check(name);
    assert.deepEqual(v.home,v.project,name);
    const [a,b]=v.project;
    const ambiguous=['nameOnly','nameOnlyNoActivity','conflictingIds','escaped'].includes(name);
    const unknown=['totalOnly','noAmounts','amountConflict'].includes(name);
    assert.equal(v.warnings.length,ambiguous||['invalidId','wrongCustomer'].includes(name)?1:0,name);
    if(ambiguous){
      assert.ok([a,b].every(row=>Number.isNaN(row[2])&&Number.isNaN(row[3])),name);
    }else{
      assert.deepEqual(b,['B',8000,0,8000],name);
      if(unknown){
        assert.deepEqual(a,['A',NaN,0,NaN],name);
        assert.equal(v.revenue[3],'待核對',name);
      }else if(name==='noBill'){
        assert.deepEqual(a,['A',0,2200,-2200]);
        assert.equal(v.detail[0].margin,null);
      }else{
        assert.ok(Object.hasOwn(expected,name),name);
        assert.deepEqual(a,['A',10000,expected[name],10000-expected[name]],name);
      }
    }
  }
  console.log('PASS',Object.keys(tests).length,'project identity, untaxed revenue, material, margins, scope and immutable view cases');
  await allowance();
}
run().catch(e=>{console.error(e);process.exitCode=1});
