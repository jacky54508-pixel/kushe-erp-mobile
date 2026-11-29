'use strict';
// Real Store + dashboard readers, isolated synthetic snapshots only.
// No browser, database, network or production backup is opened by this suite.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const supplied = JSON.parse(cp.execFileSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
  [path.join(root, '.p41-k31-tests/fixture.py')], {encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}})).states.standard;
const files = ['assets/js/erp-store.js', 'assets/js/dashboard.js'];
const sources = Object.fromEntries(files.map(name => [name, fs.readFileSync(path.join(root, name), 'utf8')]));
const values = new Map(), writes = [], network = [];
const storage = {getItem:key=>values.get(key)??null,
  setItem:(key,value)=>{writes.push(key);values.set(key,String(value));},
  removeItem:key=>{writes.push(key);values.delete(key);},get length(){return values.size;}};
const env = {console,Intl,Date,JSON,Math,Number,Boolean,String,Array,Object,Map,Set,WeakSet,Promise,
  RegExp,Error,TypeError,Blob,TextEncoder,TextDecoder,URL,structuredClone,crypto:crypto.webcrypto,
  setTimeout,clearTimeout,localStorage:storage,sessionStorage:storage,navigator:{},
  location:{hostname:'127.0.0.1',href:'http://127.0.0.1/synthetic-unbilled.html'},
  document:{querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}},
  dispatchEvent(){},addEventListener(){},removeEventListener(){},
  CustomEvent:class {constructor(type,options){this.type=type;Object.assign(this,options);}},
  KUSHE_PHASE1_CONFIG:{},KusheKpi:{register(){}},KusheCloudSync:{},
  KusheAuthGate:{session:()=>({access_token:'SYN-K32-ONLY'}),user:()=>({id:'SYN-K32-OWNER'}),
    companyContext:()=>({userId:'SYN-K32-OWNER',companyId:'SYN-K32-COMPANY',role:'owner',status:'active',shadowVerified:true})},
  fetch:(...args)=>{network.push(String(args[0]));throw new Error('Network forbidden in synthetic read-only suite');}};
env.window=env;
vm.createContext(env);
for(const name of files) vm.runInContext(sources[name],env,{filename:name});
const store=env.KuSheERPStore, cases=[];
let checks=0;
function equal(actual,expected,message){checks++;assert.deepEqual(JSON.parse(JSON.stringify(actual)),expected,message);}
function base(){
  const data=structuredClone(supplied);
  for(const key of Object.keys(data)) if(Array.isArray(data[key])) data[key]=[];
  data.meta={k30Synthetic:true,updatedAt:'2026-11-29T00:00:00.000Z'};
  data.customers=[{id:'SYN-C',name:'Synthetic customer'}];
  data.projects=[{id:'SYN-P',name:'Synthetic project',customer:'SYN-C',defaultPricingMode:'actual'}];
  data.employees=[{id:'SYN-E1',name:'Synthetic worker 1'},{id:'SYN-E2',name:'Synthetic worker 2'}];
  return data;
}
function work(patch={}){return {id:'SYN-W1',groupId:'SYN-G1',project:'SYN-P',customer:'SYN-C',employee:'SYN-E1',
  date:'2026-11-02',billingStatus:'未請款',items:[{workItemId:'SYN-ITEM',item:'Synthetic actual work',qty:3,price:400,untaxedSubtotal:1200}],...patch};}
function quote(patch={}){return {id:'SYN-Q',number:'SYN-QUOTE',customer:'SYN-C',project:'SYN-P',date:'2026-11-01',
  status:'已確認',pricingMode:'lump_sum',lumpSumTotal:120000,amount:120000,lines:[],...patch};}
const amountOf=rows=>rows.reduce((amount,row)=>amount+row.amount,0);
function summary(rows){return {projects:rows.length,amount:amountOf(rows),
  actual:rows.reduce((amount,row)=>amount+row.actualAmount,0),contract:rows.reduce((amount,row)=>amount+row.contractAmount,0),
  items:rows.reduce((count,row)=>count+row.details.length,0),contracts:rows.reduce((count,row)=>count+row.contractDetails.length,0)};}
function expectSummary(projects,amount,actual,contract,items,contracts){return {projects,amount,actual,contract,items,contracts};}
async function run(name,data,expected,extra){
  env.KuSheERPStore=store;
  const rawBefore=JSON.stringify(data);
  await store.loadEphemeralSnapshot(data,{userId:'SYN-K32-OWNER',syncVersion:1});
  const before=JSON.stringify(store.getState()),writesBefore=writes.length;
  const rows=store.unbilledWork();
  equal(summary(rows),expected,`${name}: canonical work page`);
  const dashboard=env.KusheDashboard.readSnapshot('2026-11');
  const attention=dashboard.attentions.find(row=>row.module==='unbilled-work');
  equal(attention?{count:attention.count,amount:attention.amount}:null,
    expected.projects||expected.amount?{count:expected.projects,amount:expected.amount}:null,`${name}: dashboard`);
  if(extra) extra(rows,data);
  equal(JSON.stringify(data),rawBefore,`${name}: caller snapshot unchanged`);
  equal(JSON.stringify(store.getState()),before,`${name}: Store snapshot unchanged`);
  equal(writes.length,writesBefore,`${name}: no storage writes`);
  equal(network.length,0,`${name}: no network`);
  cases.push({name,status:'PASS',...expected});
}
(async()=>{
  await run('empty',base(),expectSummary(0,0,0,0,0,0));
  let data=base();data.dailyLogs=[work()];
  await run('actual-work',data,expectSummary(1,1200,1200,0,1,0));
  data=base();data.dailyLogs=[work({items:[{workItemId:'SYN-ITEM',item:'Synthetic tax-normalized work',qty:3,price:400,untaxedSubtotal:1143}]})];
  await run('untaxed-source-preferred',data,expectSummary(1,1143,1143,0,1,0));
  data=base();data.dailyLogs=[work(),work({id:'SYN-W2',employee:'SYN-E2'})];
  await run('shared-multiple-workers-count-once',data,expectSummary(1,1200,1200,0,1,0),rows=>{
    equal(rows[0].details[0].employees,'Synthetic worker 1、Synthetic worker 2','both employees remain attached');
    equal(rows[0].details[0].dailyLogIds,['SYN-W1','SYN-W2'],'all source log IDs remain attached');
  });
  data=base();data.dailyLogs=[work({items:[]}),work({id:'SYN-W2',employee:'SYN-E2'})];
  await run('shared-group-later-copy-has-item',data,expectSummary(1,1200,1200,0,1,0));
  data=base();data.quotations=[quote()];
  await run('confirmed-lump-sum-no-daily-work',data,expectSummary(1,120000,0,120000,0,1));
  data=base();data.quotations=[quote()];data.billings=[
    {id:'SYN-B1',sourceContractRefs:[{contractKey:'SYN-Q:contract',billingAmount:40000}]},
    {id:'SYN-B2',sourceContractRefs:[{contractKey:'SYN-Q:contract',billingAmount:30000}]},
    {id:'SYN-OTHER-B',sourceContractRefs:[{contractKey:'SYN-OTHER-Q:contract',billingAmount:999999}]}];
  await run('partially-billed-contract',data,expectSummary(1,50000,0,50000,0,1),rows=>{
    equal(rows[0].contractDetails[0].billedAmount,70000,'only matching contract claims deducted');
  });
  data=base();data.quotations=[quote()];data.billings=[{id:'SYN-B',sourceContractRefs:[{contractKey:'SYN-Q:contract',billingAmount:120000}]}];
  await run('fully-billed-contract',data,expectSummary(0,0,0,0,0,0));
  data=base();data.quotations=[quote()];data.billings=[{id:'SYN-B',sourceContractRefs:[{contractKey:'SYN-Q:contract',billingAmount:130000}]}];
  await run('over-billed-contract-never-negative',data,expectSummary(0,0,0,0,0,0));
  data=base();data.quotations=[quote({pricingMode:'mixed',lines:[
    {id:'SYN-L1',item:'Synthetic contract A',pricingType:'lump_sum',lumpSumAmount:30000},
    {id:'SYN-L2',item:'Synthetic contract B',pricingType:'lump_sum',subtotal:10000},
    {id:'SYN-L3',item:'Synthetic actual quote only',pricingType:'actual',qty:20,price:500,subtotal:10000}]})];
  data.billings=[{id:'SYN-B',sourceContractRefs:[{contractKey:'SYN-Q:SYN-L1',billingAmount:6000},{contractKey:'SYN-Q:SYN-L2',billingAmount:5000}]}];
  data.dailyLogs=[work({items:[{item:'Synthetic mixed actual',qty:4,price:500,pricingType:'actual'},
    {item:'Synthetic mixed contract work',qty:1,price:19000,pricingType:'lump_sum'}]})];
  await run('mixed-actual-plus-remaining-contracts',data,expectSummary(1,31000,2000,29000,1,2));
  for(const status of ['草稿','已取消','未確認']){
    data=base();data.quotations=[quote({status})];
    await run(`nonconfirmed-${status}`,data,expectSummary(0,0,0,0,0,0));
  }
  data=base();data.quotations=[quote({pricingMode:'actual'})];
  await run('actual-quotation-alone-not-completed-work',data,expectSummary(0,0,0,0,0,0));
  data=base();data.dailyLogs=[work({id:'SYN-NOINVOICE',groupId:'SYN-NOINVOICE',noInvoice:true}),
    work({id:'SYN-NONBILLABLE',groupId:'SYN-NONBILLABLE',billable:false}),
    work({id:'SYN-BILLED',groupId:'SYN-BILLED',billingStatus:'已請款',billingId:'SYN-B'}),
    work({id:'SYN-ITEM-EXCLUDED',groupId:'SYN-ITEM-EXCLUDED',items:[{qty:2,price:1000,billable:false},{qty:1,price:999,billingId:'SYN-B'}]})];
  await run('nonbillable-and-billed-work-excluded',data,expectSummary(0,0,0,0,0,0));
  data=base();data.projects.push({id:'SYN-P2',customer:'SYN-C',name:'Synthetic project 2',defaultPricingMode:'lump_sum'});
  data.dailyLogs=[work()];data.quotations=[quote({project:'SYN-P2'})];
  await run('two-projects-combined',data,expectSummary(2,121200,1200,120000,1,1),(rows,snapshot)=>{
    equal(summary(store.unbilledWork({project:'SYN-P'},snapshot)),expectSummary(1,1200,1200,0,1,0),'project filter');
    equal(summary(store.unbilledWork({project:'SYN-P2'},snapshot)),expectSummary(1,120000,0,120000,0,1),'contract project filter');
    equal(summary(store.unbilledWork({customer:'SYN-MISSING'},snapshot)),expectSummary(0,0,0,0,0,0),'customer filter');
    equal(summary(store.unbilledWork({month:'2026-10'},snapshot)),expectSummary(1,120000,0,120000,0,1),'contracts retain existing month-independent behavior');
  });
  // The supplied snapshot intentionally conflicts with the Store's live state.
  // Both the dashboard and every nested reader must use the supplied snapshot.
  const current=base();current.quotations=[quote()];
  await store.loadEphemeralSnapshot(current,{userId:'SYN-K32-OWNER',syncVersion:2});
  const liveBefore=JSON.stringify(store.getState()),writesBefore=writes.length;
  const alternate=base();alternate.dailyLogs=[work()];
  alternate.projects[0].name='Synthetic alternate project';alternate.employees[0].name='Synthetic alternate worker';
  alternate.quotations=[quote({pricingMode:'mixed',lines:[{id:'SYN-ALT',item:'Alternate contract',pricingType:'lump_sum',subtotal:20000}]})];
  alternate.billings=[{id:'SYN-ALT-B',sourceContractRefs:[{contractKey:'SYN-Q:SYN-ALT',billingAmount:1000}]}];
  const altBefore=JSON.stringify(alternate);
  let dashboardReaderSource=null;
  env.KuSheERPStore={...store,getState:()=>alternate,unbilledWork:(filters,source)=>{dashboardReaderSource=source;return store.unbilledWork(filters,source);}};
  const rows=store.unbilledWork({},alternate);
  equal(summary(rows),expectSummary(1,20200,1200,19000,1,1),'explicit snapshot totals');
  equal(rows[0].projectName,'Synthetic alternate project','explicit snapshot project');
  equal(rows[0].details[0].employees,'Synthetic alternate worker','explicit snapshot employees');
  equal(rows[0].pricingMode,'mixed','explicit snapshot quote pricing mode');
  equal(store.projectPricingMode('SYN-P',alternate),'mixed','optional source helper');
  equal(store.projectPricingMode('SYN-P'),'lump_sum','existing default helper');
  equal(store.billedContractAmount('SYN-Q:SYN-ALT',alternate),1000,'optional billed source helper');
  equal(store.billedContractAmount('SYN-Q:SYN-ALT'),0,'default billed source untouched');
  const attention=env.KusheDashboard.readSnapshot('2026-11').attentions.find(row=>row.module==='unbilled-work');
  equal({count:attention.count,amount:attention.amount},{count:1,amount:20200},'dashboard follows same supplied snapshot');
  checks++;assert.strictEqual(dashboardReaderSource,alternate,'dashboard passes its exact snapshot');
  equal(JSON.stringify(alternate),altBefore,'alternate snapshot unchanged');
  equal(JSON.stringify(store.getState()),liveBefore,'live Store unchanged');
  equal(writes.length,writesBefore,'snapshot readers never write');
  cases.push({name:'explicit-snapshot-vs-live-store',status:'PASS'});
  // Legacy-only boot still has its former actual-work reminder.
  const legacy=base();legacy.dailyLogs=[work()];
  env.KuSheERPStore=undefined;env.KuSheLegacyData={refresh:()=>legacy};
  const legacyBefore=JSON.stringify(legacy);
  const legacyAttention=env.KusheDashboard.readSnapshot('2026-11').attentions.find(row=>row.module==='unbilled-work');
  equal({count:legacyAttention.count,amount:legacyAttention.amount},{count:1,amount:1200},'legacy fallback');
  equal(JSON.stringify(legacy),legacyBefore,'legacy remains unchanged');
  cases.push({name:'legacy-fallback',status:'PASS'});
  // Preserve a rich existing synthetic history, including paid salary, receipts,
  // invoices and allowance ledger; this verifies more than empty-array fixtures.
  env.KuSheERPStore=store;
  await store.loadEphemeralSnapshot(supplied,{userId:'SYN-K32-OWNER',syncVersion:3});
  const historyBefore=JSON.stringify(store.getState()),historyInput=JSON.stringify(supplied);
  const historyWrites=writes.length;
  store.unbilledWork();store.unbilledWork({},supplied);env.KusheDashboard.readSnapshot('2026-10');
  equal(JSON.stringify(store.getState()),historyBefore,'existing synthetic business history byte-equivalent');
  equal(JSON.stringify(supplied),historyInput,'existing caller history byte-equivalent');
  equal(writes.length,historyWrites,'existing history reads have no storage writes');
  equal(network.length,0,'all suite paths have zero network requests');
  cases.push({name:'existing-history-readonly',status:'PASS'});
  console.log(JSON.stringify({schema:'p41-k32-unbilled-reminder-v1',status:'PASS',checks,cases,
    sourceHashes:Object.fromEntries(files.map(name=>[name,crypto.createHash('sha256').update(sources[name]).digest('hex')])),
    storageWrites:writes.length,networkRequests:network.length,productionDataAccessed:false},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
