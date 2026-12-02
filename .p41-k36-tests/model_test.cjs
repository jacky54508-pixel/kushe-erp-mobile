#!/usr/bin/env node
'use strict';
// Pure history-reader acceptance. All records below are invented and never
// enter a browser, Store, database, user backup or network connection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_PATH = path.join(ROOT, 'assets/js/project-history-k36.js');
const args = process.argv.slice(2);
const output = args.includes('--output') ? args[args.indexOf('--output') + 1] : '';
const report = {schema:'k36-project-history-model-acceptance-v1',status:'RUNNING',
  productionDataTouched:false,networkRequests:0,storageAccesses:0,checks:[],cases:[],failures:[]};
const P = 'SYN-K36-P-A', OTHER = 'SYN-K36-P-B', CUSTOMER = 'SYN-K36-C';
const BILL = 'SYN-K36-B-A', OTHER_BILL = 'SYN-K36-B-B';
const AR = 'SYN-K36-AR-A', OTHER_AR = 'SYN-K36-AR-B';
const HOSTILE = '<img src=x onerror="window.__k36Injected=1"> & " \' <svg onload="window.__k36Injected=2">';
const clone = value => JSON.parse(JSON.stringify(value));
const sumFields = (untaxed,tax,grossTotal,retention,receivable) => ({untaxed,tax,grossTotal,retention,receivable});
const REDUCTION = sumFields(1000,50,1050,100,950);

function fixture() {
  const item = {id:'SYN-K36-ITEM-A',workItemId:'SYN-K36-WORK-A',project:P,projectName:'同名案場',
    house:'A1',item:'SYN-K36-WORK-ALPHA',itemName:'SYN-K36-WORK-ALPHA',unit:'式',qty:3,
    price:500,subtotal:1500,amount:1500,untaxedSubtotal:1500,sourceType:'manual',billable:true};
  const log = {id:'SYN-K36-LOG-A1',date:'2026-10-02',groupId:'SYN-K36-GROUP-A',batchId:'SYN-K36-BATCH-A',
    project:P,projectName:'同名案場',customer:CUSTOMER,employee:'SYN-K36-E1',employeeName:'合成人員一',
    groupTotal:1500,grossTotal:1500,performance:750,items:[item],note:'SYN-K36-CONSTRUCTION',
    createdAt:'2026-10-02T02:00:00.000Z'};
  const billing = (id,project,ar,gross,retention) => ({id,number:id+'-NO',date:'2026-10-06',project,
    projectName:'同名案場',customer:CUSTOMER,customerName:'合成客戶',receivableId:ar,
    grossTotal:gross,taxIncludedAmount:gross,total:gross-retention,amount:gross/1.05,
    preTaxAmount:gross/1.05,taxAmount:gross-gross/1.05,retentionAmount:retention,
    sourceType:'manual',sourceItemRefs:[],sourceContractRefs:[],status:'部分收款',
    lines:[{id:id+'-LINE',project,house:'A1',item:'SYN-K36-LINE',qty:1,price:gross/1.05,subtotal:gross/1.05}],
    createdAt:'2026-10-06T02:00:00.000Z'});
  const bills = [billing(BILL,P,AR,10500,1000),billing(OTHER_BILL,OTHER,OTHER_AR,21000,2000)];
  const ars = bills.map(b=>({id:b.receivableId,billingId:b.id,project:b.project,customer:CUSTOMER,
    sourceNo:b.number,date:b.date,amount:b.total,grossTotal:b.grossTotal,retentionAmount:b.retentionAmount,
    retentionReceived:0,received:0,retentionStatus:'unreceived',receivableCheques:[]}));
  const allocation = (id,ar,project,reductions) => ({billingId:id,receivableId:ar,projectId:project,
    customerId:CUSTOMER,billingNo:id+'-NO',original:project===P?sumFields(10000,500,10500,1000,9500):sumFields(20000,1000,21000,2000,19000),
    reductions:clone(reductions)});
  const post = {schema:'kushe.billing.allowances.v1',id:'SYN-K36-ALLOWANCE',eventType:'post',reverseOf:'',
    date:'2026-10-08',scope:'billing',billingId:BILL,externalDocumentId:'',sourceBillingIds:[BILL],
    allocations:[allocation(BILL,AR,P,REDUCTION)],approvedGrossReduction:1050,
    reason:'SYN-K36-折讓理由',reference:'SYN-K36-AGREEMENT',createdAt:'2026-10-08T02:00:00.000Z'};
  const plan = {schema:'kushe.retention.claim-plan.v1',id:'SYN-K36-PLAN',receivableId:AR,billingId:BILL,
    projectId:P,customerId:CUSTOMER,claimDate:'2026-11-09',conditionNote:'SYN-K36-條件待確認',
    conditionsConfirmed:false,revision:1,replacesId:'',createdAt:'2026-10-12T02:00:00.000Z'};
  return {meta:{updatedAt:'2026-10-20T02:00:00.000Z',billingAllowances:[post],retentionClaimPlans:[plan],
      externalBillingDocuments:[{schema:'kushe-external-billing-group-v2',id:'SYN-K36-MERGED',revision:1,
        status:'active',sourceIds:[BILL,OTHER_BILL],targetBillingId:BILL,displayProjectName:'同名案場',
        customerId:CUSTOMER,documentDate:'2026-10-07',totals:{grossTotal:31500,total:28500},history:[]}]},
    projects:[{id:P,name:'同名案場',customer:CUSTOMER,status:'進行中'},
              {id:OTHER,name:'同名案場',customer:CUSTOMER,status:'進行中'}],
    customers:[{id:CUSTOMER,name:'合成客戶'}],
    employees:[{id:'SYN-K36-E1',name:'合成人員一'},{id:'SYN-K36-E2',name:'合成人員二'}],
    dailyLogs:[log,{...clone(log),id:'SYN-K36-LOG-A2',employee:'SYN-K36-E2',employeeName:'合成人員二'},
      {...clone(log),id:'SYN-K36-LOG-B',project:OTHER,groupId:'SYN-K36-GROUP-B',batchId:'SYN-K36-BATCH-B',
       groupTotal:9000,grossTotal:9000,items:[{...clone(item),id:'SYN-K36-ITEM-B',workItemId:'SYN-K36-WORK-B',project:OTHER,item:'SYN-K36-FOREIGN-WORK',subtotal:9000,amount:9000}]}],
    billings:bills,receivables:ars,
    receipts:[{id:'SYN-K36-RECEIPT',billingId:BILL,receivableId:AR,date:'2026-10-09',
      amount:3980,cashAmount:3980,settlementAmount:4000,deductionAmount:20,netAmount:3980,
      bankId:'SYN-K36-BANK',note:'SYN-K36-RECEIPT-NOTE'}],
    retentionReceipts:[{id:'SYN-K36-RETENTION',retentionReceiptId:'SYN-K36-RETENTION',
      receivableId:AR,billingId:BILL,projectId:P,customerId:CUSTOMER,date:'2026-10-10',
      amount:500,fee:3,netAmount:497,note:'SYN-K36-RETENTION-NOTE'}],
    invoices:[],banks:[],bankTransactions:[],audit:[]};
}

function check(name,condition,details) {
  report.checks.push({name,passed:Boolean(condition),...(details===undefined?{}:{details})});
  assert.ok(condition,name);
}
function equal(name,actual,expected) {
  report.checks.push({name,passed:JSON.stringify(actual)===JSON.stringify(expected)});
  assert.deepEqual(actual,expected,name);
}
function test(name,fn) {
  try { fn(); report.cases.push({name,passed:true}); }
  catch(error) { report.cases.push({name,passed:false}); report.failures.push({name,message:error.message,stack:error.stack}); }
}

let context;
function boot() {
  const code=fs.readFileSync(SOURCE_PATH,'utf8');
  report.sourceSha256=crypto.createHash('sha256').update(code).digest('hex');
  const environment={console};environment.window=environment;
  for(const name of ['document','localStorage','sessionStorage','indexedDB','KuSheERPStore','KusheAuthGate','KusheCloudSync']) {
    Object.defineProperty(environment,name,{get(){report.storageAccesses++;throw Error('Pure model touched '+name);}});
  }
  for(const name of ['fetch','XMLHttpRequest','WebSocket','setTimeout','setInterval']) {
    environment[name]=()=>{report.networkRequests++;throw Error('Pure model attempted '+name);};
  }
  context=vm.createContext(environment);
  vm.runInContext(code,context,{filename:SOURCE_PATH,timeout:1000});
  check('exports one callable pure build API',vm.runInContext('typeof KusheProjectHistoryModel?.build === "function"',context));
}
function build(snapshot=fixture(),projectId=P) {
  context.__input=JSON.stringify({snapshot,projectId});
  const result=vm.runInContext(`(()=>{
    const input=JSON.parse(__input),before=JSON.stringify(input);
    const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x)};return x};
    freeze(input);
    const first=KusheProjectHistoryModel.build(input),second=KusheProjectHistoryModel.build(input);
    return JSON.stringify({first,second,unchanged:JSON.stringify(input)===before});
  })()`,context,{timeout:1000});
  delete context.__input;
  const value=JSON.parse(result);
  check('frozen input is unchanged by read',value.unchanged);
  equal('repeated build has identical output',value.first,value.second);
  return value.first;
}
const related=(result,id)=>result.events.filter(e=>e.source?.id===id||e.sourceIds?.includes(id));
const event=(result,id,type)=>result.events.find(e=>e.source?.id===id&&(!type||e.type===type))
  ||related(result,id).find(e=>!type||e.type===type);
const notice=result=>Array.isArray(result.notices)&&result.notices.length>0;
function withheld(result,id,type) {
  const rows=related(result,id).filter(e=>!type||e.type===type);
  return rows.length===0||rows.every(e=>e.amount===null);
}

try {
  boot();
  test('normal source lineage and exact saved amounts',()=>{
    const result=build();
    equal('schema is explicit',result.schema,'kushe.project-history.v1');
    check('selected project is valid',result.valid===true&&result.project.id===P);
    check('all events have stable source identities',result.events.every(e=>e.id&&e.source?.collection&&e.source?.id&&e.sourceIds?.length));
    check('event IDs are unique',new Set(result.events.map(e=>e.id)).size===result.events.length);
    for(const [id,type,amount] of [[BILL,'billing',10500],['SYN-K36-RECEIPT','receipt',3980],['SYN-K36-RETENTION','retention_receipt',500]]) {
      const row=event(result,id,type);check(type+' source appears',Boolean(row));equal(type+' keeps saved amount',row.amount,amount);
      check(type+' names the saved amount field',Boolean(row.amountSource?.collection&&row.amountSource?.id&&row.amountSource?.field));
    }
    equal('summary count matches events',result.summary.eventCount,result.events.length);
    check('no financial aggregate is invented',!['total','grandTotal','balance','receivableTotal'].some(k=>Object.hasOwn(result,k)));
  });
  test('employee copies describe one construction event',()=>{
    const result=build(),rows=result.events.filter(e=>e.type==='construction');
    equal('one shared construction group',rows.length,1);
    check('both employee log source IDs remain discoverable',['SYN-K36-LOG-A1','SYN-K36-LOG-A2'].every(id=>rows[0].sourceIds.includes(id)));
    equal('saved group amount is not multiplied by employees',rows[0].amount,1500);
  });
  test('strict project identity separates equal project names',()=>{
    const a=build(),b=build(fixture(),OTHER);
    check('A never borrows B original billing',!event(a,OTHER_BILL,'billing'));
    check('B never borrows A original billing',!event(b,BILL,'billing'));
    check('B receives its own original billing',Boolean(event(b,OTHER_BILL,'billing')));
    check('B does not borrow A collection/condition records',!event(b,'SYN-K36-RECEIPT')&&!event(b,'SYN-K36-PLAN'));
    check('same-name foreign construction not attributed',!event(a,'SYN-K36-LOG-B','construction'));
  });
  test('merged presentation never assigns the whole document to one project',()=>{
    const result=build(),row=event(result,'SYN-K36-MERGED','merged_document');
    check('merged document can be traced from a source project',Boolean(row));
    equal('multi-project merged total remains unallocated',row.amount,null);
    check('merged source IDs preserve both originals',[BILL,OTHER_BILL].every(id=>row.sourceIds.includes(id)));
    check('project history has no fabricated merged amount source',row.amountSource===null);
  });
  test('each merged document version uses its own saved source snapshot',()=>{
    const source=fixture(),document=source.meta.externalBillingDocuments[0];
    const saved=(billingId,grossTotal)=>{
      const bill=source.billings.find(row=>row.id===billingId);
      return {billingId,receivableId:bill.receivableId,projectId:bill.project,customerId:bill.customer,
        number:bill.number,date:bill.date,anchors:{untaxed:grossTotal/1.05,tax:grossTotal-grossTotal/1.05,
          grossTotal,retention:bill.retentionAmount,receivable:grossTotal-bill.retentionAmount}};
    };
    document.sourceSnapshots=[saved(BILL,10500),saved(OTHER_BILL,21000)];
    const historical=clone(document);
    document.revision=2;document.documentDate='2026-10-17';document.history=[historical];
    document.sourceSnapshots=[saved(BILL,12600),saved(OTHER_BILL,21000)];
    Object.assign(source.billings[0],{grossTotal:14700,taxIncludedAmount:14700,amount:14000,preTaxAmount:14000,taxAmount:700,total:13700});
    const versions=build(source).events.filter(row=>row.type==='merged_document'&&row.source.id===document.id);
    equal('both actually saved document versions remain present',versions.length,2);
    for(const [revision,amount] of [[1,10500],[2,12600]]) {
      const row=versions.find(event=>event.details.some(field=>field.label==='文件版本'&&field.value===String(revision)));
      check('merged version '+revision+' is individually traceable',Boolean(row));
      equal('merged version '+revision+' never assigns a combined amount',row.amount,null);
      equal('merged version '+revision+' explicitly uses per-source amounts',row.amountDisplay,'per_source');
      const amounts=row.details.filter(field=>field.label.startsWith('本案場原單')).map(field=>field.value);
      equal('merged version '+revision+' uses its saved historical gross amount',amounts,['該版保存含稅額 NT$ '+amount]);
      check('merged version '+revision+' cannot borrow today\'s 14700 amount',!JSON.stringify(row.details).includes('14700'));
    }
    delete document.sourceSnapshots;delete document.history[0].sourceSnapshots;
    const missing=build(source),unknown=missing.events.filter(row=>row.type==='merged_document'&&row.source.id===document.id);
    equal('missing saved amounts do not erase known document lineage',unknown.length,2);
    check('both versions explicitly say their own amount was not recorded',unknown.every(row=>row.details.some(field=>field.label.startsWith('本案場原單')&&field.value==='該版本原單金額未記錄')));
    check('missing snapshots never fall back to the current original amount',unknown.every(row=>row.amount===null&&!JSON.stringify(row.details).includes('14700')));
    check('missing version snapshots produce an explanatory notice',missing.notices.some(row=>row.code==='MERGED_SNAPSHOT_MISSING'));
  });
  test('allowance and reversal preserve original event history',()=>{
    const source=fixture(),post=source.meta.billingAllowances[0];
    source.meta.billingAllowances.push({...clone(post),id:'SYN-K36-REVERSE',eventType:'reverse',reverseOf:post.id,date:'2026-10-11',createdAt:'2026-10-11T02:00:00.000Z'});
    const result=build(source),original=event(result,post.id,'allowance'),reverse=event(result,'SYN-K36-REVERSE','allowance');
    check('post is not overwritten by reversal',Boolean(original&&reverse));
    check('reverse retains the original source event',reverse.sourceIds.includes(post.id)||JSON.stringify(reverse.lineage).includes(post.id));
    check('post and reversal have distinct meaning',original.title!==reverse.title||original.status.code!==reverse.status.code);
    equal('saved reduction is not silently recalculated',original.amount,1050);
  });
  test('multi-project allowance does not misattribute full reduction',()=>{
    const source=fixture(),post=source.meta.billingAllowances[0];
    post.scope='external-document';post.billingId='';post.externalDocumentId='SYN-K36-MERGED';
    post.sourceBillingIds=[BILL,OTHER_BILL];post.approvedGrossReduction=3150;
    post.allocations.push({...clone(post.allocations[0]),billingId:OTHER_BILL,receivableId:OTHER_AR,projectId:OTHER,
      billingNo:OTHER_BILL+'-NO',original:sumFields(20000,1000,21000,2000,19000),reductions:sumFields(2000,100,2100,200,1900)});
    const result=build(source),row=event(result,post.id,'allowance');check('multi-source allowance is traceable',Boolean(row));
    equal('multi-project allowance total is not assigned to selected project',row.amount,null);
    check('both billing source identities are retained',[BILL,OTHER_BILL].every(id=>row.sourceIds.includes(id)));
  });
  test('retention condition is a saved plan, not asserted acceptance',()=>{
    const result=build(),row=event(result,'SYN-K36-PLAN','retention_condition');check('saved plan is visible',Boolean(row));
    check('plan date comes from its recorded creation, not future claim date',row.date?.startsWith('2026-10-12')===true);
    check('future claim date is displayed as a detail',JSON.stringify(row.details).includes('2026-11-09'));
    equal('a plan never creates a financial amount',row.amount,null);
    check('unconfirmed conditions are not labelled completed',!['completed','accepted','confirmed','settled'].includes(row.status.code));
    const noPlan=fixture();delete noPlan.meta.retentionClaimPlans;noPlan.projects[0].status='已完工';noPlan.receivables[0].retentionStatus='claimable';
    equal('completion or old claimable marker does not invent condition history',build(noPlan).events.filter(e=>e.type==='retention_condition').length,0);
  });
  test('a registered cheque is not fabricated into a cash collection',()=>{
    const source=fixture();source.receivables[0].receivableCheques=[{schema:'kushe-receivable-cheque-v1',revision:1,id:'SYN-K36-CHEQUE',number:'SYN-K36-CHEQUE-NO',
      status:'pending',amount:2000,receivedDate:'2026-10-14',dueDate:'2026-11-14'}];
    const result=build(source),row=event(result,'SYN-K36-CHEQUE','cheque');check('saved cheque remains a separate source event',Boolean(row));
    equal('pending status stays pending',row.status.code,'pending');equal('only the saved face amount is displayed',row.amount,2000);
    equal('cheque registration creates no cash receipt',result.events.filter(e=>e.type==='receipt').length,1);
    equal('source identifies nested cheque records',row.source.collection,'receivables.receivableCheques');
  });
  test('missing values stay unknown instead of false zero or fabricated date',()=>{
    for(const amount of [null,'',false,[],{}]) {
      const source=fixture(),receipt=source.receipts[0];receipt.amount=amount;
      delete receipt.settlementAmount;delete receipt.cashAmount;delete receipt.netAmount;delete receipt.date;
      const result=build(source),row=event(result,receipt.id,'receipt');
      check('missing-value receipt is visible or explicitly diagnosed',Boolean(row)||notice(result));
      if(row){equal('invalid amount is null',row.amount,null);equal('absent business date is null',row.date,null);}
    }
    const source=fixture();source.receipts[0].date='2026-02-30';
    const row=event(build(source),'SYN-K36-RECEIPT','receipt');check('invalid calendar date is never accepted',!row||row.date===null);
  });
  test('missing selected project and duplicate project IDs fail closed',()=>{
    const missing=build(fixture(),'SYN-K36-MISSING');check('unknown project is unavailable',missing.valid===false&&missing.events.length===0);
    const duplicate=fixture();duplicate.projects.push({...clone(duplicate.projects[0]),name:'另一筆重複 ID'});
    const result=build(duplicate);check('duplicate project identity is unavailable',result.valid===false&&result.events.length===0);check('duplicate project has a notice',notice(result));
    for(const id of ['',null,{},[]]) {const result=build(fixture(),id);check('invalid selected identifier is not string-coerced into a project',result.valid===false&&result.events.length===0);}
  });
  test('ambiguous, conflicting and orphan source relationships fail closed',()=>{
    const duplicate=fixture();duplicate.billings.push({...clone(duplicate.billings[0]),project:OTHER});
    const result=build(duplicate);check('duplicate original bill not presented as a safe amount',withheld(result,BILL,'billing'));
    check('ambiguous bill does not leak its collection amount',withheld(result,'SYN-K36-RECEIPT','receipt'));check('ambiguous source is explained',notice(result));
    const conflict=fixture();conflict.billings[0].projectId=OTHER;
    const conflicting=build(conflict);check('conflicting project aliases are not accepted',withheld(conflicting,BILL,'billing'));check('conflict is explained',notice(conflicting));
    const orphan=fixture();orphan.receipts[0].billingId='SYN-K36-NO-SUCH-BILL';orphan.receipts[0].receivableId='SYN-K36-NO-SUCH-AR';orphan.receipts[0].projectId=P;
    const orphanResult=build(orphan);check('orphan receipt does not claim an attributed amount',withheld(orphanResult,'SYN-K36-RECEIPT','receipt'));check('orphan relation is explained',notice(orphanResult));
  });
  test('duplicate event identity never silently doubles a collection',()=>{
    const source=fixture();source.receipts.push({...clone(source.receipts[0]),amount:999999});
    const result=build(source);check('duplicate receipt is excluded or amount withheld',withheld(result,'SYN-K36-RECEIPT','receipt'));check('duplicate source has explicit notice',notice(result));
  });
  test('contradictory saved cash fields are not presented as a safe receipt amount',()=>{
    const source=fixture();source.receipts[0].amount=4000;
    const result=build(source);check('inconsistent receipt amount is withheld',withheld(result,'SYN-K36-RECEIPT','receipt'));check('inconsistent amount has an explicit notice',notice(result));
  });
  test('record names never substitute for absent source project IDs',()=>{
    const source=fixture();delete source.billings[0].project;source.billings[0].projectName='同名案場';
    delete source.receivables[0].project;source.receivables[0].projectName='同名案場';
    const result=build(source);check('name-only bill is not assigned to selected project',withheld(result,BILL,'billing'));
  });
  test('invalid source identifiers are not coerced into traceable records',()=>{
    for(const invalidId of ['',12,[],{}]) {
      const source=fixture();source.receipts[0].id=invalidId;
      const result=build(source);equal('receipt without a strict source ID is omitted',result.events.filter(e=>e.type==='receipt').length,0);
      check('missing source identity has an explicit notice',notice(result));
    }
  });
  test('orphan reversal cannot mark a different original allowance reversed',()=>{
    const source=fixture(),post=source.meta.billingAllowances[0];
    source.meta.billingAllowances.push({...clone(post),id:'SYN-K36-ORPHAN-REVERSE',eventType:'reverse',reverseOf:'SYN-K36-MISSING-POST',date:'2026-10-11'});
    const result=build(source);check('unrelated original post retains its non-reversed state',event(result,post.id,'allowance').status.code!=='reversed');
    check('orphan reversal has no attributed amount',withheld(result,'SYN-K36-ORPHAN-REVERSE','allowance'));check('orphan reversal is explained',notice(result));
  });
  test('retention revision chain remains history and rejects false continuity',()=>{
    const source=fixture(),plan=source.meta.retentionClaimPlans[0];
    source.meta.retentionClaimPlans.push({...clone(plan),id:'SYN-K36-PLAN-2',revision:2,replacesId:plan.id,
      conditionsConfirmed:true,conditionNote:'已人工勾選條件；不是工程驗收紀錄',createdAt:'2026-10-13T02:00:00.000Z'});
    const result=build(source);equal('both actually saved condition revisions remain visible',result.events.filter(e=>e.type==='retention_condition').length,2);
    check('old revision and current revision are distinguished',event(result,plan.id).status.code!==event(result,'SYN-K36-PLAN-2').status.code);
    source.meta.retentionClaimPlans[1].replacesId='SYN-K36-MISSING-PLAN';
    const broken=build(source);equal('broken plan chain cannot fabricate current conditions',broken.events.filter(e=>e.type==='retention_condition').length,0);check('broken plan history is explained',notice(broken));
  });
  test('reader does not truncate a large set of source records',()=>{
    const source=fixture(),bill=clone(source.billings[0]),ar=clone(source.receivables[0]);
    source.billings=[];source.receivables=[];source.dailyLogs=[];source.receipts=[];source.retentionReceipts=[];source.meta={};
    for(let n=0;n<65;n++) {
      const bid='SYN-K36-MANY-B-'+n,arid='SYN-K36-MANY-AR-'+n;
      source.billings.push({...clone(bill),id:bid,number:bid,receivableId:arid});
      source.receivables.push({...clone(ar),id:arid,billingId:bid});
    }
    const result=build(source);equal('all 65 saved originals reach the presentation model',result.events.filter(e=>e.type==='billing').length,65);
    equal('count describes the complete source set',result.counts.billing,65);
  });
  test('untrusted stored strings remain plain model data',()=>{
    const source=fixture();source.meta.retentionClaimPlans[0].conditionNote=HOSTILE;
    source.meta.billingAllowances[0].reason=HOSTILE;source.projects[0].name=HOSTILE;
    const result=build(source);equal('project name preserved as data',result.project.name,HOSTILE);
    check('stored condition text is retained without execution or truncation',JSON.stringify(result.events).includes(JSON.stringify(HOSTILE).slice(1,-1)));
    check('model exposes no generated HTML payload',result.events.every(e=>!Object.hasOwn(e,'html')&&!Object.hasOwn(e,'innerHTML')));
  });
  test('empty source collections produce honest empty history',()=>{
    const source=fixture();for(const key of ['dailyLogs','billings','receivables','receipts','retentionReceipts'])source[key]=[];
    source.meta={};const result=build(source);check('known project remains valid',result.valid===true);equal('no invented milestones',result.events.length,0);equal('no undated phantom event',result.summary.undatedCount,0);
  });
  check('model makes zero storage or authentication accesses',report.storageAccesses===0);
  check('model makes zero network or timer calls',report.networkRequests===0);
} catch(error) {report.failures.push({name:'bootstrap',message:error.message,stack:error.stack});}
report.status=report.failures.length?'BLOCKED':'PASS';
report.passCount=report.checks.filter(c=>c.passed).length;report.failCount=report.failures.length;
if(output){fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify({status:report.status,passCount:report.passCount,cases:report.cases.length,failures:report.failures},null,2));
process.exitCode=report.status==='PASS'?0:1;
