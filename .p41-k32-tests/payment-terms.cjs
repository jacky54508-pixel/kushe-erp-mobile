'use strict';
// Exact production Store APIs in a synthetic Node VM. Writer cases use the real
// ephemeral transaction coordinator and a captured, verified fake cloud transport.
// This is not an IndexedDB/browser persistence test and never calls a live service.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const source=fs.readFileSync(path.join(root,'assets/js/erp-store.js'),'utf8');
const historical=JSON.parse(cp.execFileSync(process.env.PYTHON||(process.platform==='win32'?'python':'python3'),
  [path.join(root,'.p41-k31-tests/fixture.py')],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}})).states.standard;
const OWNER='SYN-K32-COLLECTION-OWNER',CUSTOMER='SYN-K32-COLLECTION-C',PROJECT='SYN-K32-COLLECTION-P',QUOTE='SYN-K32-COLLECTION-Q';
const report={schema:'p41-k32-payment-terms-v1',status:'RUNNING',checks:0,cases:[],
  sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),productionDataAccessed:false,
  browserPersistenceTest:false,productionTransactionCoordinator:true,syntheticTransportCommits:0,storageWrites:0,networkRequests:0};
const normal=value=>JSON.parse(JSON.stringify(value));
function equal(actual,expected,message){report.checks++;assert.deepEqual(normal(actual),expected,message);}
function ok(actual,message){report.checks++;assert.ok(actual,message);}
function throws(fn,match,message){report.checks++;assert.throws(fn,match,message);}
function scenario(name){report.cases.push({name,status:'PASS'});}
function fixture(){
  const data=structuredClone(historical);
  data.customers.push({id:CUSTOMER,name:'Synthetic collection customer',note:'SYN-K32 preserve'});
  data.projects.push({id:PROJECT,customer:CUSTOMER,customerName:'Synthetic collection customer',name:'Synthetic collection project',
    defaultInvoiceChoice:'invoice_required',defaultTaxMode:'未稅',defaultRetentionMode:'none',defaultRetentionRate:0,
    defaultRetentionBase:'taxIncluded',defaultPricingMode:'lump_sum',defaultCommissionBasis:'preTax',
    createdAt:'2026-11-29T00:00:00.000Z',updatedAt:'2026-11-29T00:00:00.000Z'},
    {id:PROJECT+'-OTHER',customer:CUSTOMER,name:'Synthetic other project',defaultPricingMode:'actual',note:'SYN-K32 must not backfill'});
  data.quotations.push({id:QUOTE,number:'SYN-K32-COLLECTION-QUOTE',customer:CUSTOMER,project:PROJECT,
    date:'2026-11-29',status:'已確認',pricingMode:'lump_sum',lumpSumTotal:10000,amount:10000,lines:[]});
  return data;
}
function billingInput(patch={}){
  const ref={contractKey:QUOTE+':contract',quotationId:QUOTE,contractAmount:10000,billingAmount:1000};
  return {date:'2026-11-29',number:'SYN-K32-COLLECTION-BILL',customer:CUSTOMER,customerName:'Synthetic collection customer',
    project:PROJECT,projectName:'Synthetic collection project',taxMode:'未稅',invoiceStatus:'invoice_pending',
    retentionMode:'5',retentionBase:'preTax',sourceContractRefs:[ref],
    lines:[{item:'Synthetic contract claim',date:'2026-11-29',unit:'式',pricingType:'lump_sum',qty:1,price:1000,sourceContractRefs:[ref]}],...patch};
}
function billingEditInput(row,patch={}){
  return {date:row.date,number:row.number,billingMonth:row.billingMonth,periodStart:row.periodStart,periodEnd:row.periodEnd,
    taxMode:row.taxMode,retentionMode:row.retentionMode,retentionRate:row.retentionRate,retentionBase:row.retentionBase,
    invoiceStatus:row.invoiceStatus,invoiceNo:row.invoiceNo,invoiceDate:row.invoiceDate,note:row.note,
    lines:row.lines.map(line=>({id:line.id||'',date:line.date||'',item:line.item,unit:line.unit||'',qty:line.qty,price:line.price,
      contractKey:line.sourceContractRefs?.[0]?.contractKey||'',billingAmount:line.price})),...patch};
}
function financialFields(row){
  return Object.fromEntries(['amount','tax','grossTotal','preTaxAmount','taxAmount','taxIncludedAmount','retention',
    'retentionAmount','retentionRate','retentionBase','retentionEnabled','retentionReceived','remainingRetention',
    'retentionStatus','total','received','sourceContractRefs'].filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
}
function projectInput(state,patch={}){
  const row=state.projects.find(row=>row.id===PROJECT);
  return {name:row.name,customer:row.customer,address:row.address||'',startDate:row.startDate||'',
    expectedEndDate:row.expectedEndDate||'',actualEndDate:row.actualEndDate||'',status:row.status||'進行中',
    contractAmount:row.contractAmount||0,note:row.note||'',...patch};
}
async function boot(data=fixture()){
  const writes=[],commits=[],network=[],storageValues=new Map();
  let failCommit=false,version=1;
  const storage={getItem:key=>storageValues.get(key)??null,
    setItem:(key,value)=>{writes.push(key);storageValues.set(key,String(value));},
    removeItem:key=>{writes.push(key);storageValues.delete(key);},get length(){return storageValues.size;}};
  const env={console,
    Blob,TextEncoder,TextDecoder,URL,structuredClone,crypto:crypto.webcrypto,setTimeout,clearTimeout,AbortController,
    localStorage:storage,sessionStorage:storage,navigator:{},location:{hostname:'127.0.0.1'},
    dispatchEvent(){},addEventListener(){},removeEventListener(){},CustomEvent:class{constructor(type,options){this.type=type;Object.assign(this,options);}},
    KUSHE_PHASE1_CONFIG:{},KusheAuthGate:{session:()=>({access_token:'SYN-K32-COLLECTION-ONLY'}),user:()=>({id:OWNER}),
      companyContext:()=>({userId:OWNER,companyId:'SYN-K32-COLLECTION-COMPANY',role:'owner',status:'active',shadowVerified:true})},
    KusheCloudSync:{commitTemporarySnapshot:async(data,options)=>{
      if(failCommit)throw new Error('SYN-K32 simulated transport rejection');
      commits.push({data:normal(data),options:normal(options)});report.syntheticTransportCommits++;
      return {data:normal(data),syncVersion:++version,updatedAt:'2026-11-29T00:00:00.000Z',fingerprint:'SYN-K32-VERIFIED'};
    }},fetch:(...args)=>{network.push(String(args[0]));throw new Error('SYN-K32 network forbidden');}};
  env.window=env;const context=vm.createContext(env);vm.runInContext(source,context,{filename:'assets/js/erp-store.js',timeout:5000});
  // Cross-realm objects are rejected by the Store's source-reference validator.
  // Browser inputs share its realm; marshal writer arguments through that same
  // realm's JSON parser without changing or bypassing the production writer.
  const rawStore=env.KuSheERPStore;
  const store={...rawStore};
  for(const name of ['createBilling','updateBilling','saveProject'])store[name]=(...args)=>{
    env.__syntheticWriterArgs=JSON.stringify(args);
    const nativeArgs=vm.runInContext('JSON.parse(__syntheticWriterArgs)',context);
    delete env.__syntheticWriterArgs;
    return rawStore[name](...nativeArgs);
  };
  const before=JSON.stringify(data);
  await store.loadEphemeralSnapshot(data,{userId:OWNER,syncVersion:1});
  equal(JSON.stringify(data),before,'load leaves caller input byte-equivalent');
  equal(writes.length,0,'ephemeral load performs no storage write');
  return {store,data,writes,commits,network,rejectTransport:()=>{failCommit=true;},finish:()=>{
    report.storageWrites+=writes.length;report.networkRequests+=network.length;
    equal(writes.length,0,'synthetic ephemeral cases never touch browser storage');equal(network.length,0,'no live network used');
  }};
}
function preserveHistory(before,after,exclusions={}){
  for(const [key,rows] of Object.entries(before)){
    if(!Array.isArray(rows)||key==='audit')continue;
    const allowed=new Set(exclusions[key]||[]),old=rows.filter(row=>!allowed.has(row?.id));
    if(old.every(row=>row&&typeof row==='object'&&row.id)){
      const actual=new Map((after[key]||[]).map(row=>[row.id,row]));
      equal(old.map(row=>JSON.stringify(actual.get(row.id))),old.map(row=>JSON.stringify(row)),`${key}: existing records byte-equivalent`);
    }else equal(after[key],normal(rows),`${key}: existing array byte-equivalent`);
  }
  equal(after.settings,normal(before.settings),'settings preserved');
  for(const [key,value] of Object.entries(before.meta)){
    if(['updatedAt','businessSnapshotRevision','receiptCommitVersion','localCommitToken'].includes(key))continue;
    equal(after.meta[key],normal(value),`meta.${key} preserved`);
  }
}
function committed(context,operation,count=1){
  equal(context.commits.length,count,operation+': expected synthetic cloud commits');
  const commit=context.commits.at(-1);
  equal(commit.options.operationType,operation,operation+': real coordinator operation type');
  equal(commit.options.userId,OWNER,operation+': authenticated source principal');
  ok(commit.options.operationId&&commit.options.expectedMemoryBaseline,operation+': concurrency provenance present');
  equal(commit.data,normal(context.store.getState()),operation+': acknowledged serial snapshot equals published state');
  equal(context.store.getLastStoreTransactionResult().status,'COMMITTED',operation+': transaction committed');
  equal(context.store.getLastStoreTransactionResult().ephemeral,true,operation+': verified ephemeral transaction path');
}
async function rejectWriter(context,name,args,match){
  const before=JSON.stringify(context.store.getState()),commits=context.commits.length;
  report.checks++;await assert.rejects(context.store[name](...args),match,name+': invalid input rejected');
  equal(JSON.stringify(context.store.getState()),before,name+': complete published snapshot unchanged after rejection');
  equal(context.commits.length,commits,name+': invalid input never submitted');
  equal(context.store.getLastStoreTransactionResult().status,'REJECTED',name+': coordinator records rejection');
}
(async()=>{
  let c=await boot();const s=c.store,readBefore=JSON.stringify(s.getState());
  equal(s.billingCollectionDefaults(),{defaultPaymentDays:'',defaultPaymentTerms:''},'absent defaults stay blank');
  equal(s.billingCollectionDefaults({defaultPaymentDays:'0',defaultPaymentTerms:'  匯款前請通知  '}),{defaultPaymentDays:0,defaultPaymentTerms:'匯款前請通知'},'zero days and trimmed terms');
  equal(s.billingCollectionDefaults({defaultPaymentDays:3650,defaultPaymentTerms:'a'.repeat(1000)}),{defaultPaymentDays:3650,defaultPaymentTerms:'a'.repeat(1000)},'upper supported bounds');
  for(const value of [NaN,Infinity,-1,1.5,'NaN','1.5','-1','1e2','  ',3651,true,[],{}])
    throws(()=>s.billingCollectionDefaults({defaultPaymentDays:value}),/0～3650/,'invalid payment days rejected');
  for(const value of [123,true,[],{},'a'.repeat(1001)])
    throws(()=>s.billingCollectionDefaults({defaultPaymentTerms:value}),/1000/,'invalid payment terms rejected');
  equal(JSON.stringify(s.getState()),readBefore,'default readers do not backfill historical fields');
  equal(c.commits.length,0,'readers do not commit');scenario('optional-defaults-validation');
  const dates=[
    [0,'2026-11-29','2026-11-29'],[30,'2026-11-29','2026-12-29'],[1,'2028-02-28','2028-02-29'],
    [1,'2028-02-29','2028-03-01'],[1,'2026-02-28','2026-03-01'],[1,'2026-12-31','2027-01-01'],
    [1,'2000-02-28','2000-02-29'],[1,'2100-02-28','2100-03-01'],[31,'2026-01-31','2026-03-03']];
  for(const [days,date,dueDate] of dates)
    equal(s.planBillingCollection({defaultPaymentDays:days,defaultPaymentTerms:'  月末核對  '},date),{dueDate,paymentTerms:'月末核對'},date+': UTC calendar plan');
  equal(s.planBillingCollection({defaultPaymentDays:'',defaultPaymentTerms:'依實際約定'},''),{dueDate:'',paymentTerms:'依實際約定'},'unknown collection date is never guessed');
  for(const date of ['2026-02-29','1900-02-29','2100-02-29','2026-04-31','2026-13-01','2026-00-01','2026-01-00','0000-01-01','2026-1-1','2026-11-29T00:00:00Z','',123])
    throws(()=>s.planBillingCollection({defaultPaymentDays:1},date),/有效日期/,'invalid calendar date rejected');
  throws(()=>s.planBillingCollection({defaultPaymentDays:1},'9999-12-31'),/有效範圍/,'date overflow rejected');
  equal(JSON.stringify(s.getState()),readBefore,'date planning is read-only');scenario('calendar-leap-year-month-rollover-and-blank');c.finish();

  // Future bill snapshots: only new bill/AR/invoice rows and transaction audit may appear.
  c=await boot();let before=normal(c.store.getState());
  let row=await c.store.createBilling(billingInput({dueDate:'2026-12-29',paymentTerms:'  請款後 30 天匯款  '}));
  let after=c.store.getState(),ar=after.receivables.find(item=>item.billingId===row.id);
  equal({date:row.dueDate,terms:row.paymentTerms},{date:'2026-12-29',terms:'請款後 30 天匯款'},'new bill saves confirmed collection snapshot');
  equal({date:ar.dueDate,terms:ar.paymentTerms},{date:'2026-12-29',terms:'請款後 30 天匯款'},'new AR receives same collection snapshot');
  equal({untaxed:row.amount,tax:row.tax,gross:row.grossTotal,retention:row.retention,receivable:row.total},
    {untaxed:1000,tax:50,gross:1050,retention:50,receivable:1000},'terms do not change money or retention');
  preserveHistory(before,after);committed(c,'createBilling');scenario('new-bill-and-ar-collection-snapshot-preserves-old-history');c.finish();

  c=await boot();before=normal(c.store.getState());row=await c.store.createBilling(billingInput());after=c.store.getState();ar=after.receivables.find(item=>item.billingId===row.id);
  equal(Object.hasOwn(row,'dueDate'),false,'old API caller does not acquire billing dueDate field');
  equal(Object.hasOwn(row,'paymentTerms'),false,'old API caller does not acquire billing paymentTerms field');
  equal(ar.dueDate,'','old API caller retains existing empty AR date behavior');
  equal(Object.hasOwn(ar,'paymentTerms'),false,'old API caller retains absent AR terms');
  preserveHistory(before,after);committed(c,'createBilling');scenario('legacy-create-api-with-absent-fields');c.finish();

  c=await boot();row=await c.store.createBilling(billingInput({dueDate:'',paymentTerms:''}));ar=c.store.getState().receivables.find(item=>item.billingId===row.id);
  equal({bill:row.dueDate,ar:ar.dueDate,billTerms:row.paymentTerms,arTerms:ar.paymentTerms},{bill:'',ar:'',billTerms:'',arTerms:''},'explicit unknown terms stay blank');
  committed(c,'createBilling');scenario('explicit-blank-collection-fields');c.finish();

  c=await boot();before=normal(c.store.getState());
  for(const dueDate of ['2026-11-28','2026-02-29','2026-04-31','2026-13-01','0000-01-01','2026-12-1','2026-12-01T00:00:00Z',123,{}])
    await rejectWriter(c,'createBilling',[billingInput({dueDate,paymentTerms:'SYN-K32 invalid date test'})],/預計收款日/);
  await rejectWriter(c,'createBilling',[billingInput({date:'2026-02-29',dueDate:'2026-03-01'})],/請款日期/);
  await rejectWriter(c,'createBilling',[billingInput({dueDate:'2026-12-01',paymentTerms:'a'.repeat(1001)})],/付款條件/);
  preserveHistory(before,c.store.getState());scenario('invalid-billing-collection-dates-and-terms-atomic-rejection');c.finish();

  c=await boot();row=await c.store.createBilling(billingInput({date:'2028-02-29',dueDate:'2028-02-29',paymentTerms:'當日收款'}));
  equal(row.dueDate,'2028-02-29','valid leap day and zero-day collection accepted');
  committed(c,'createBilling');scenario('same-day-leap-year-collection');c.finish();

  c=await boot();before=normal(c.store.getState());c.rejectTransport();
  await rejectWriter(c,'createBilling',[billingInput({dueDate:'2026-12-29',paymentTerms:'SYN-K32 reject transport'})],/transport rejection/);
  preserveHistory(before,c.store.getState());scenario('transport-rejection-keeps-entire-original-ledger');c.finish();

  c=await boot();before=normal(c.store.getState());
  row=await c.store.saveProject(projectInput(before,{defaultPaymentDays:'30',defaultPaymentTerms:'  匯款並附明細  '}),PROJECT);
  after=c.store.getState();let customer=after.customers.find(item=>item.id===CUSTOMER);
  equal({days:row.defaultPaymentDays,terms:row.defaultPaymentTerms},{days:30,terms:'匯款並附明細'},'explicit project settings saved');
  equal({days:customer.defaultPaymentDays,terms:customer.defaultPaymentTerms},{days:30,terms:'匯款並附明細'},'company future defaults saved');
  equal(c.store.companyProjectDefaults(customer).defaultPaymentDays,30,'company reader returns stored payment days');
  equal(c.store.companyProjectDefaults(customer).defaultPaymentTerms,'匯款並附明細','company reader returns stored terms');
  equal(Object.hasOwn(after.projects.find(item=>item.id===PROJECT+'-OTHER'),'defaultPaymentDays'),false,'other existing project not backfilled');
  preserveHistory(before,after,{projects:[PROJECT],customers:[CUSTOMER]});committed(c,'saveProject');
  scenario('explicit-project-defaults-affect-selected-project-and-company-only');c.finish();

  let data=fixture();Object.assign(data.customers.find(item=>item.id===CUSTOMER),{projectDefaultsConfigured:true,defaultPaymentDays:14,defaultPaymentTerms:'SYN-K32 inherited'});
  c=await boot(data);before=normal(c.store.getState());row=await c.store.saveProject({name:'Synthetic newly created project',customer:CUSTOMER});
  equal({days:row.defaultPaymentDays,terms:row.defaultPaymentTerms},{days:14,terms:'SYN-K32 inherited'},'new project inherits future company defaults');
  preserveHistory(before,c.store.getState(),{customers:[CUSTOMER]});committed(c,'saveProject');scenario('new-project-inherits-company-defaults-only');c.finish();

  data=fixture();Object.assign(data.projects.find(item=>item.id===PROJECT),{defaultPaymentDays:7,defaultPaymentTerms:'SYN-K32 preserved project terms'});
  Object.assign(data.customers.find(item=>item.id===CUSTOMER),{projectDefaultsConfigured:true,defaultPaymentDays:30,defaultPaymentTerms:'SYN-K32 different company terms'});
  c=await boot(data);before=normal(c.store.getState());row=await c.store.saveProject(projectInput(before,{note:'SYN-K32 explicit note edit'}),PROJECT);
  equal({days:row.defaultPaymentDays,terms:row.paymentTerms||row.defaultPaymentTerms},{days:7,terms:'SYN-K32 preserved project terms'},'existing project field omission preserves its settings');
  customer=c.store.getState().customers.find(item=>item.id===CUSTOMER);
  equal({days:customer.defaultPaymentDays,terms:customer.defaultPaymentTerms},{days:30,terms:'SYN-K32 different company terms'},'unrelated project edit does not replace different company collection defaults');
  preserveHistory(before,c.store.getState(),{projects:[PROJECT],customers:[CUSTOMER]});committed(c,'saveProject');scenario('editing-existing-project-without-collection-fields-preserves-values');c.finish();

  data=fixture();Object.assign(data.customers.find(item=>item.id===CUSTOMER),{projectDefaultsConfigured:true,defaultPaymentDays:30,defaultPaymentTerms:'SYN-K32 company only'});
  c=await boot(data);before=normal(c.store.getState());row=await c.store.saveProject(projectInput(before,{note:'SYN-K32 old project note edit'}),PROJECT);
  equal(Object.hasOwn(row,'defaultPaymentDays'),false,'existing project absent days stays absent');
  equal(Object.hasOwn(row,'defaultPaymentTerms'),false,'existing project absent terms stays absent');
  customer=c.store.getState().customers.find(item=>item.id===CUSTOMER);
  equal({days:customer.defaultPaymentDays,terms:customer.defaultPaymentTerms},{days:30,terms:'SYN-K32 company only'},'unprovided absent project fields do not erase company defaults');
  preserveHistory(before,c.store.getState(),{projects:[PROJECT],customers:[CUSTOMER]});committed(c,'saveProject');scenario('editing-legacy-project-does-not-inherit-or-backfill-absent-fields');c.finish();

  data=fixture();Object.assign(data.projects.find(item=>item.id===PROJECT),{defaultPaymentDays:30,defaultPaymentTerms:'SYN-K32 old terms'});
  c=await boot(data);before=normal(c.store.getState());row=await c.store.saveProject(projectInput(before,{defaultPaymentDays:'',defaultPaymentTerms:''}),PROJECT);
  equal({days:row.defaultPaymentDays,terms:row.defaultPaymentTerms},{days:'',terms:''},'explicit clearing is respected');
  customer=c.store.getState().customers.find(item=>item.id===CUSTOMER);
  equal({days:customer.defaultPaymentDays,terms:customer.defaultPaymentTerms},{days:'',terms:''},'explicit clearing reaches future defaults');
  preserveHistory(before,c.store.getState(),{projects:[PROJECT],customers:[CUSTOMER]});committed(c,'saveProject');scenario('explicit-clear-optional-settings');c.finish();

  c=await boot();before=normal(c.store.getState());
  for(const days of [-1,1.5,'NaN',3651,true])
    await rejectWriter(c,'saveProject',[projectInput(before,{defaultPaymentDays:days}),PROJECT],/0～3650/);
  await rejectWriter(c,'saveProject',[projectInput(before,{defaultPaymentTerms:'a'.repeat(1001)}),PROJECT],/付款條件/);
  preserveHistory(before,c.store.getState());scenario('invalid-project-defaults-atomic-rejection');c.finish();
  // A saved but unlocked new bill can explicitly correct collection planning;
  // the regular edit path still enforces all prior locks and amount rules.
  c=await boot();row=await c.store.createBilling(billingInput({dueDate:'2026-12-29',paymentTerms:'SYN-K32 original terms'}));
  before=normal(c.store.getState());const originalBill=normal(row),originalAr=before.receivables.find(item=>item.billingId===row.id);
  const invoiceIds=before.invoices.filter(item=>item.billingId===row.id||item.sourceId===row.id).map(item=>item.id);
  row=await c.store.updateBilling(row.id,billingEditInput(row,{dueDate:'2027-01-05',paymentTerms:'  SYN-K32 revised collection terms  '}));
  after=c.store.getState();ar=after.receivables.find(item=>item.billingId===row.id);
  equal({dueDate:row.dueDate,paymentTerms:row.paymentTerms},{dueDate:'2027-01-05',paymentTerms:'SYN-K32 revised collection terms'},'explicit bill collection edit');
  equal({dueDate:ar.dueDate,paymentTerms:ar.paymentTerms},{dueDate:'2027-01-05',paymentTerms:'SYN-K32 revised collection terms'},'explicit AR collection edit stays synchronized');
  equal(financialFields(row),financialFields(originalBill),'bill collection edit preserves every original financial field');
  equal(financialFields(ar),financialFields(originalAr),'AR collection edit preserves every original financial field');
  equal(row.lines.map(line=>[line.qty,line.price,line.subtotal]),originalBill.lines.map(line=>[line.qty,line.price,line.subtotal]),'collection edit preserves original line money');
  for(const id of invoiceIds){const old=before.invoices.find(item=>item.id===id),current=after.invoices.find(item=>item.id===id);
    equal(financialFields(current),financialFields(old),'collection edit preserves linked invoice financial fields');}
  preserveHistory(before,after,{billings:[row.id],receivables:[ar.id],invoices:invoiceIds});committed(c,'updateBilling',2);
  scenario('explicit-unlocked-bill-collection-edit-preserves-finances-and-other-history');c.finish();

  c=await boot();row=await c.store.createBilling(billingInput({dueDate:'2026-12-29',paymentTerms:'SYN-K32 unchanged'}));
  before=normal(c.store.getState());
  await rejectWriter(c,'updateBilling',[row.id,billingEditInput(row,{dueDate:'2026-11-28'})],/預計收款日/);
  await rejectWriter(c,'updateBilling',[row.id,billingEditInput(row,{dueDate:'2026-02-29'})],/預計收款日/);
  await rejectWriter(c,'updateBilling',[row.id,billingEditInput(row,{date:'2027-01-15'})],/預計收款日/);
  await rejectWriter(c,'updateBilling',[row.id,billingEditInput(row,{paymentTerms:'a'.repeat(1001)})],/付款條件/);
  preserveHistory(before,c.store.getState());scenario('invalid-edited-due-date-or-moved-bill-date-rejected-atomically');c.finish();

  c=await boot();row=await c.store.createBilling(billingInput({dueDate:'2026-12-29',paymentTerms:'SYN-K32 preserved'}));
  row=await c.store.updateBilling(row.id,billingEditInput(row,{note:'SYN-K32 note-only edit'}));
  ar=c.store.getState().receivables.find(item=>item.billingId===row.id);
  equal({billDate:row.dueDate,arDate:ar.dueDate,billTerms:row.paymentTerms,arTerms:ar.paymentTerms},
    {billDate:'2026-12-29',arDate:'2026-12-29',billTerms:'SYN-K32 preserved',arTerms:'SYN-K32 preserved'},'edit omitting new keys preserves existing collection snapshot');
  committed(c,'updateBilling',2);scenario('existing-collection-fields-survive-old-edit-api');c.finish();

  c=await boot();row=await c.store.createBilling(billingInput());
  before=normal(c.store.getState());row=await c.store.updateBilling(row.id,billingEditInput(row,{note:'SYN-K32 legacy note edit'}));
  ar=c.store.getState().receivables.find(item=>item.billingId===row.id);
  equal(Object.hasOwn(row,'dueDate'),false,'legacy edited bill keeps absent dueDate key');
  equal(Object.hasOwn(row,'paymentTerms'),false,'legacy edited bill keeps absent terms key');
  equal(ar.dueDate,'','legacy edited AR retains blank date');
  equal(Object.hasOwn(ar,'paymentTerms'),false,'legacy edited AR keeps absent terms key');
  committed(c,'updateBilling',2);scenario('legacy-edit-api-preserves-collection-field-presence');c.finish();

  c=await boot();row=await c.store.createBilling(billingInput({dueDate:'2026-12-29',paymentTerms:'SYN-K32 clear explicitly'}));
  row=await c.store.updateBilling(row.id,billingEditInput(row,{dueDate:'',paymentTerms:''}));ar=c.store.getState().receivables.find(item=>item.billingId===row.id);
  equal({billDate:row.dueDate,arDate:ar.dueDate,billTerms:row.paymentTerms,arTerms:ar.paymentTerms},
    {billDate:'',arDate:'',billTerms:'',arTerms:''},'explicit cleared date and terms stay cleared on both records');
  committed(c,'updateBilling',2);scenario('explicit-collection-clear-on-unlocked-bill');c.finish();
  report.status='PASS';console.log(JSON.stringify(report,null,2));
})().catch(error=>{report.status='FAIL';report.error={message:error.message,stack:error.stack};console.log(JSON.stringify(report,null,2));process.exitCode=1;});
