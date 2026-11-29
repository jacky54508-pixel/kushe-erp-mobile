'use strict';
// Public-safe fixtures and the exact production Store, running its real temporary
// transaction coordinator. No live service, private backup or browser storage.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),cp=require('node:child_process');
const crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const source=fs.readFileSync(path.join(root,'assets/js/erp-store.js'),'utf8');
const fixtures=JSON.parse(cp.execFileSync(process.env.PYTHON||(process.platform==='win32'?'python':'python3'),[path.join(root,'.p41-k31-tests/fixture.py')],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}}));
const OWNER='SYN-K33-OWNER',COMPANY='SYN-K33-COMPANY',IDS=fixtures.ids,ARS=IDS.map(id=>id+'-AR');
const report={schema:'p41-k33-retention-plans-v1',status:'RUNNING',checks:0,cases:[],sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),productionDataAccessed:false,productionTransactionCoordinator:true,browserPersistenceTest:false,syntheticTransportCommits:0,storageWrites:0,networkRequests:0};
const normal=value=>JSON.parse(JSON.stringify(value));
function eq(actual,expected,message){report.checks++;assert.deepEqual(normal(actual),normal(expected),message);}
function ok(actual,message){report.checks++;assert.ok(actual,message);}
function scenario(name){report.cases.push({name,status:'PASS'});}
const fixture=kind=>structuredClone(fixtures.states[kind||'standard']);
const ar=(data,i=0)=>data.receivables.find(row=>row.id===ARS[i]);
const bill=(data,i=0)=>data.billings.find(row=>row.id===IDS[i]);
function balance(data,i,paid){
  const retention=bill(data,i).retentionAmount;
  for(const row of [ar(data,i),bill(data,i)]){row.retentionReceived=paid;row.remainingRetention=retention-paid;}
  ar(data,i).legacyRetentionReceived=paid;
  data.retentionReceipts=data.retentionReceipts.filter(row=>row.receivableId!==ARS[i]);
  return data;
}
async function boot(data=fixture(),options={}){
  const storageValues=new Map(),writes=[],commits=[],attempts=[],network=[];
  let failCommit=false,version=1;
  const auth={id:OWNER,companyId:COMPANY,role:'owner',status:'active',shadowVerified:true,token:true};
  const storage={getItem:key=>storageValues.get(key)??null,setItem:(key,value)=>{writes.push(key);storageValues.set(key,String(value));},removeItem:key=>{writes.push(key);storageValues.delete(key);},get length(){return storageValues.size;}};
  const env={console,Blob,TextEncoder,TextDecoder,URL,structuredClone,crypto:crypto.webcrypto,setTimeout,clearTimeout,AbortController,localStorage:storage,sessionStorage:storage,navigator:{},location:{hostname:'127.0.0.1'},
    dispatchEvent(){},addEventListener(){},removeEventListener(){},CustomEvent:class{constructor(type,params){this.type=type;Object.assign(this,params);}},KUSHE_PHASE1_CONFIG:{},
    KusheAuthGate:{session:()=>auth.token?{access_token:'SYN-K33-NOT-A-CREDENTIAL'}:null,user:()=>({id:auth.id}),companyContext:()=>({userId:auth.id,companyId:auth.companyId,role:auth.role,status:auth.status,shadowVerified:auth.shadowVerified})},
    KusheCloudSync:{billingAllowanceWriteReadiness:()=>({ready:true,capability:'billing-allowances-v2'}),commitTemporarySnapshot:async(data,metadata)=>{
      attempts.push(normal(metadata));if(failCommit)throw new Error('SYN-K33 transport rejected');
      commits.push({data:normal(data),metadata:normal(metadata)});report.syntheticTransportCommits++;
      return {data:normal(data),syncVersion:++version,updatedAt:'2026-11-29T00:00:00.000Z',fingerprint:'SYN-K33-VERIFIED'};
    }},fetch:(...args)=>{network.push(String(args[0]));throw new Error('SYN-K33 live network forbidden');}};
  env.window=env;env.__syntheticAuth=auth;
  const context=vm.createContext(env);
  // The optional guard probe merely exposes the unmodified internal guard for
  // adversarial before/after snapshots. Public API scenarios use exact source.
  const code=options.guardProbe?source.replace('  window.KuSheERPStore=Object.freeze(publicStore);','  window.__syntheticRetentionGuard=retentionClaimValidateTransition;\n  window.KuSheERPStore=Object.freeze(publicStore);'):source;
  vm.runInContext(code,context,{filename:'assets/js/erp-store.js',timeout:10000});
  const raw=env.KuSheERPStore,store={...raw};
  for(const name of ['saveRetentionClaimPlan','postBillingAllowance','reverseBillingAllowance','addRetentionReceipt','deleteRetentionReceipt'])store[name]=(...args)=>{
    env.__syntheticArgs=JSON.stringify(args);const local=vm.runInContext('JSON.parse(__syntheticArgs)',context);delete env.__syntheticArgs;return raw[name](...local);
  };
  const original=JSON.stringify(data);await store.loadEphemeralSnapshot(data,{userId:OWNER,syncVersion:1});
  eq(JSON.stringify(data),original,'load does not mutate input');eq(writes.length,0,'load has no browser persistence');
  return {store,raw,env,context,auth,writes,commits,attempts,network,rejectTransport:value=>{failCommit=value;},finish(){
    report.storageWrites+=writes.length;report.networkRequests+=network.length;eq(writes.length,0,'no local/session storage write');eq(network.length,0,'no live network request');
  }};
}
function input(c,id=ARS[0],patch={}){
  return {claimDate:'2026-11-29',conditionNote:'驗收完成，待人工核對憑證',conditionsConfirmed:false,expectedSnapshot:c.store.retentionClaimSnapshot(id),idempotencyKey:'SYN-K33-'+crypto.randomUUID(),...patch};
}
function protectedData(before,after,otherExplicitMeta=[]){
  for(const [key,value] of Object.entries(before))if(key!=='meta'&&key!=='audit')eq(JSON.stringify(after[key]),JSON.stringify(value),key+' remains byte-equivalent');
  for(const [key,value] of Object.entries(before.meta))if(!['retentionClaimPlans','updatedAt','businessSnapshotRevision','receiptCommitVersion','localCommitToken'].includes(key))eq(after.meta[key],value,'existing meta.'+key+' preserved');
  for(const key of Object.keys(after.meta))ok(Object.hasOwn(before.meta,key)||['retentionClaimPlans','updatedAt','businessSnapshotRevision',...otherExplicitMeta].includes(key),'only planning and explicitly exercised coordinator metadata may appear: '+key);
}
async function rejected(c,args,match){
  const before=JSON.stringify(c.store.getState()),commits=c.commits.length;
  report.checks++;await assert.rejects(c.store.saveRetentionClaimPlan(...args),match);
  eq(JSON.stringify(c.store.getState()),before,'rejection keeps entire published snapshot');eq(c.commits.length,commits,'rejected input has no commit');
}
function view(c,id=ARS[0],date='2026-11-29',data){return c.store.retentionClaimRows(id,date,data)[0];}
function invalid(c,data,message,id=ARS[0]){
  const before=JSON.stringify(data),row=view(c,id,'2026-11-29',data);
  eq(row.valid,false,message);eq(row.reminderState,'invalid',message+' state');eq([row.retentionAmount,row.retentionReceived,row.outstanding],[null,null,null],message+' no false zero');
  eq(row.snapshot,'',message+' no writable snapshot');ok(row.issues.length,message+' actionable issue');eq(JSON.stringify(data),before,message+' reader leaves source unchanged');
}
(async()=>{
  let c=await boot(),before=normal(c.store.getState()),original=JSON.stringify(before);
  let row=view(c);eq({total:row.retentionAmount,paid:row.retentionReceived,due:row.outstanding,state:row.reminderState},{total:5000,paid:0,due:5000,state:'unplanned'},'original retention pending');
  row=view(c,ARS[1]);eq([row.retentionAmount,row.retentionReceived,row.outstanding],[4000,1000,3000],'partial gross settlement uses 1000 principal despite 997 bank credit');
  eq(row.hasPlan,false,'legacy data has no implied plan');eq(Object.hasOwn(c.store.getState().meta,'retentionClaimPlans'),false,'no metadata backfill');
  eq(c.store.retentionClaimRows(ARS[0]).length,1,'id reader always returns array');ok(c.store.retentionClaimSnapshot(ARS[0]),'opaque snapshot available');
  const supplied=fixture();ar(supplied).retentionStatus='claimable';eq(view(c,ARS[0],'2026-11-29',supplied).legacyStatus,'claimable','original marker separately visible');eq(view(c,ARS[0],'2026-11-29',supplied).reminderState,'unplanned','old claimable marker never invents date/confirmation');
  for(let n=0;n<3;n++){c.store.retentionClaimRows();c.store.retentionClaimSnapshot(ARS[0]);}
  eq(JSON.stringify(c.store.getState()),original,'all reads leave full source byte-equivalent');eq(c.commits.length,0,'read-only has no commits');
  const otherSource=fixture();ar(otherSource,1).note='SYN-K33 unrelated edit';eq(c.store.retentionClaimSnapshot(ARS[0],otherSource),c.store.retentionClaimSnapshot(ARS[0]),'unrelated AR edit does not invalidate this source snapshot');
  const emptySpec=input(c,ARS[0],{claimDate:'',conditionNote:'',conditionsConfirmed:false});await c.store.saveRetentionClaimPlan(ARS[0],emptySpec);
  eq(JSON.stringify(c.store.getState()),original,'explicit already-empty save is no-op with absent ledger');eq(c.commits.length,0,'no-op save has no transport');scenario('legacy-read-and-empty-save-zero-backfill');c.finish();

  c=await boot();before=normal(c.store.getState());let proposal=input(c),saved=await c.store.saveRetentionClaimPlan(ARS[0],proposal);
  eq(saved.reminderState,'conditions_pending','due date does not imply conditions fulfilled');eq(saved.planRevision,1,'first explicit revision');eq(saved.hasPlan,true,'saved plan exists');
  let after=c.store.getState(),event=after.meta.retentionClaimPlans[0];eq(event.schema,'kushe.retention.claim-plan.v1','independent schema');eq(event.replacesId,'','first revision no predecessor');
  protectedData(before,after);eq(after.audit[0].financialChange,false,'audit says no financial mutation');eq(after.audit[0].bankEntry,false,'audit says no bank entry');
  eq(c.commits[0].metadata.operationType,'saveRetentionClaimPlan','real transaction operation');ok(c.commits[0].metadata.operationId&&c.commits[0].metadata.expectedMemoryBaseline,'real CAS provenance sent');eq(c.commits[0].data,normal(after),'verified remote echo equals published data');
  eq(c.store.getLastStoreTransactionResult().ephemeral,true,'real temporary coordinator');
  eq(view(c,ARS[0],'2026-11-21').reminderState,'scheduled','eight days ahead scheduled');eq(view(c,ARS[0],'2026-11-22').reminderState,'upcoming','seven days inclusive upcoming');
  eq(view(c,ARS[0],'2026-11-28').reminderState,'upcoming','tomorrow upcoming');eq(view(c,ARS[0],'2026-11-29').reminderState,'conditions_pending','today pending');eq(view(c,ARS[0],'2026-11-30').reminderState,'conditions_pending','overdue conditions still pending');
  await c.store.saveRetentionClaimPlan(ARS[0],input(c,ARS[0],{conditionsConfirmed:true}));eq(view(c).reminderState,'claimable','explicit confirmation makes due plan claimable');eq(c.store.getState().meta.retentionClaimPlans[1].replacesId,event.id,'revision appends previous id');eq(c.store.getState().meta.retentionClaimPlans[0],event,'history immutable');
  const confirmed=normal(c.store.getState());await c.store.saveRetentionClaimPlan(ARS[0],input(c,ARS[0],{claimDate:'',conditionNote:'',conditionsConfirmed:false}));
  eq(view(c).reminderState,'unplanned','clear cancels reminder');eq(view(c).planRevision,3,'clear is explicit appended revision');eq(c.store.getState().meta.retentionClaimPlans.length,3,'clear preserves earlier history');protectedData(before,c.store.getState());
  const now=c.commits.length;await c.store.saveRetentionClaimPlan(ARS[0],input(c,ARS[0],{claimDate:'',conditionNote:'',conditionsConfirmed:false}));eq(c.commits.length,now,'unchanged current plan no additional commit');
  invalid(c,{...confirmed,meta:{...confirmed.meta,retentionClaimPlans:confirmed.meta.retentionClaimPlans.map(item=>({...item,companyId:'SYN-OTHER-COMPANY'}))}},'foreign-company plan');
  scenario('explicit-append-clear-and-date-reminder-states');c.finish();

  c=await boot();proposal=input(c);const same=await Promise.all([c.store.saveRetentionClaimPlan(ARS[0],proposal),c.store.saveRetentionClaimPlan(ARS[0],proposal)]);
  eq(c.commits.length,1,'duplicate queued intent commits once');eq(same[1].replayed,true,'same idempotency key replays');
  await rejected(c,[ARS[0],{...proposal,conditionsConfirmed:true}],/儲存識別/);
  await rejected(c,[ARS[1],{...proposal}],/儲存識別/);
  await rejected(c,[ARS[0],{...proposal,idempotencyKey:'SYN-K33-STALE',claimDate:'2026-12-01'}],/已變動/);
  proposal=input(c);const competing=await Promise.allSettled([c.store.saveRetentionClaimPlan(ARS[0],{...proposal,conditionNote:'new first',idempotencyKey:'SYN-K33-RACE-1'}),c.store.saveRetentionClaimPlan(ARS[0],{...proposal,conditionNote:'new second',idempotencyKey:'SYN-K33-RACE-2'})]);
  eq(competing.map(r=>r.status),['fulfilled','rejected'],'competing stale writer rejected after first commit');eq(c.commits.length,2,'two intentional changes only');
  eq(competing[1].reason.code,'RETENTION_CLAIM_STALE','stable stale code');scenario('idempotency-and-concurrent-CAS-snapshot');c.finish();

  c=await boot();before=normal(c.store.getState());proposal=input(c);c.rejectTransport(true);await rejected(c,[ARS[0],proposal],/transport rejected/);eq(c.attempts.length,1,'valid proposal reaches fake transport');
  eq(Object.hasOwn(c.store.getState().meta,'retentionClaimPlans'),false,'transport failure does not publish a plan');c.rejectTransport(false);await c.store.saveRetentionClaimPlan(ARS[0],proposal);eq(c.commits.length,1,'retry after transport failure succeeds once');protectedData(before,c.store.getState());scenario('cloud-acknowledgement-before-publish-and-retry');c.finish();

  c=await boot();proposal=input(c);
  for(const [field,bad] of [['role','employee'],['status','inactive'],['shadowVerified',false],['token',false]]){
    const previous=c.auth[field];c.auth[field]=bad;eq(view(c).canSave,false,'reader exposes denied '+field);await rejected(c,[ARS[0],proposal],/公司擁有者|帳號|登入|工作階段|交易鎖/);c.auth[field]=previous;
  }
  c.auth.companyId='SYN-K33-OTHER';await rejected(c,[ARS[0],proposal],/已變動/);c.auth.companyId=COMPANY;
  // A deterministic accessor changes company membership after entry validation,
  // before the real transaction's preCommitGuard. It is never stored in data.
  c.env.__proposalJSON=JSON.stringify(proposal);const late=vm.runInContext("(()=>{const p=JSON.parse(__proposalJSON),expected=p.expectedSnapshot;Object.defineProperty(p,'expectedSnapshot',{get(){__syntheticAuth.role='employee';return expected}});return p})()",c.context);delete c.env.__proposalJSON;
  before=normal(c.store.getState());report.checks++;await assert.rejects(c.raw.saveRetentionClaimPlan(ARS[0],late),/登入或公司已變更/);eq(c.commits.length,0,'late privilege change blocked before transport');eq(c.store.getState(),before,'late privilege rejection keeps published data');c.auth.role='owner';scenario('owner-company-session-and-precommit-permission');c.finish();

  c=await boot();const invalidDates=['2026-02-29','1900-02-29','2100-02-29','2026-04-31','2026-13-01','2026-00-01','2026-01-00','0000-01-01','2026-1-1','2026-11-29T00:00:00Z',' ',42,null];
  for(const claimDate of invalidDates)await rejected(c,[ARS[0],input(c,ARS[0],{claimDate})],/日期|明確填寫/);
  for(const patch of [{conditionsConfirmed:'true'},{conditionsConfirmed:1},{conditionNote:42},{conditionNote:'x'.repeat(1001)},{idempotencyKey:''},{idempotencyKey:'x'.repeat(161)},{expectedSnapshot:''}])await rejected(c,[ARS[0],input(c,ARS[0],patch)],/明確填寫|1000|識別|已變動/);
  const leap=await c.store.saveRetentionClaimPlan(ARS[0],input(c,ARS[0],{claimDate:'2028-02-29',conditionNote:'  明確約定  ',conditionsConfirmed:true}));eq(leap.claimDate,'2028-02-29','valid leap day accepted');eq(leap.conditionNote,'明確約定','note trimmed');
  eq(view(c,ARS[0],'2028-02-22').reminderState,'upcoming','leap date seven-day window');eq(view(c,ARS[0],'2028-02-29').reminderState,'claimable','leap due date');eq(view(c,ARS[0],'bad').reminderState,'invalid','invalid asOf never produces reminder');scenario('calendar-and-input-validation');c.finish();

  c=await boot();const mutations=[
    ['duplicate AR id',data=>data.receivables.push({...ar(data)})],
    ['two ARs for one billing',data=>data.receivables.push({...ar(data),id:ARS[0]+'-OTHER'})],
    ['billing reference mismatch',data=>{ar(data).billingId='SYN-MISSING';}],
    ['source number mismatch',data=>{ar(data).sourceNo='SYN-MISSING';}],
    ['project mismatch',data=>{ar(data).project='SYN-MISSING';}],
    ['customer mismatch',data=>{ar(data).customer='SYN-MISSING';}],
    ['missing customer master',data=>{data.customers=data.customers.filter(item=>item.id!==ar(data).customer);}],
    ['nonfinite amount',data=>{ar(data).retentionAmount='Infinity';}],
    ['fractional retained dollars',data=>{ar(data).retentionAmount='5000.01';}],
    ['null retained dollars',data=>{ar(data).retentionAmount=null;}],
    ['blank retained dollars',data=>{ar(data).retentionAmount='';}],
    ['negative amount',data=>{ar(data).retentionAmount=-1;}],
    ['conflicting retention aliases',data=>{ar(data).retentionAmount=4999;}],
    ['negative paid legacy',data=>{ar(data).legacyRetentionReceived=-1;}],
    ['inconsistent paid summary',data=>{ar(data).retentionReceived=1;}],
    ['inconsistent outstanding summary',data=>{ar(data).remainingRetention=1;}],
    ['over-settled retention',data=>balance(data,0,5001)],
    ['cancelled source',data=>{bill(data).status='cancelled';}],
    ['malformed planning ledger',data=>{data.meta.retentionClaimPlans={bad:true};}],
  ];
  for(const [name,mutate] of mutations){const data=fixture();mutate(data);invalid(c,data,name);}
  for(const [name,mutate] of [
    ['duplicate retained receipt',data=>data.retentionReceipts.push({...data.retentionReceipts.find(item=>item.receivableId===ARS[1])})],
    ['cross-linked retained receipt',data=>{data.retentionReceipts.find(item=>item.receivableId===ARS[1]).receivableId=ARS[0];}],
    ['zero retained receipt',data=>{data.retentionReceipts.find(item=>item.receivableId===ARS[1]).amount=0;}],
    ['negative retained receipt',data=>{data.retentionReceipts.find(item=>item.receivableId===ARS[1]).amount=-1;}],
  ]){const data=fixture();mutate(data);invalid(c,data,name,ARS[1]);}
  const legacy=balance(fixture(),0,1000);delete ar(legacy).legacyRetentionReceived;
  eq([view(c,ARS[0],'2026-11-29',legacy).retentionReceived,view(c,ARS[0],'2026-11-29',legacy).outstanding],[1000,4000],'summary-only historical receipt read without migration');
  const decimalStrings=fixture();for(const target of [ar(decimalStrings),bill(decimalStrings)])for(const key of ['retention','retentionAmount','retentionReceived','remainingRetention'])target[key]=String(target[key])+'.00';
  eq([view(c,ARS[0],'2026-11-29',decimalStrings).retentionAmount,view(c,ARS[0],'2026-11-29',decimalStrings).outstanding],[5000,5000],'historical integer-dollar decimal strings read without rounding or backfill');
  const oldInvoice=fixtures.states['legacy-consumers'].receivables.find(item=>item.id==='SYN-K30-LEGACY-MISSING-INVOICE-BILL-AR');
  ok(view(c,oldInvoice.id,'2026-11-29',fixtures.states['legacy-consumers']).valid,'legacy missing invoice unrelated to allowance remains readable');
  scenario('financial-identity-invalid-and-legacy-compatibility');c.finish();

  c=await boot(balance(fixture(),0,5000));eq(view(c).reminderState,'settled','fully retained payment settled');eq(view(c).canSave,false,'settled read model does not offer save');await rejected(c,[ARS[0],input(c)],/已收回|沒有未收/);c.finish();
  const zero=fixture();for(const target of [ar(zero),bill(zero)])Object.assign(target,{retention:0,retentionAmount:0,retentionReceived:0,remainingRetention:0,retentionStatus:'no_retention'});
  c=await boot(zero);eq(view(c).reminderState,'settled','explicit zero AR diagnostic settled');ok(!c.store.retentionClaimRows().some(row=>row.receivableId===ARS[0]),'ordinary zero-retention AR not listed');await rejected(c,[ARS[0],input(c)],/已收回|沒有未收/);
  for(const value of ['0.00','0.0']){
    const stringZero=normal(c.store.getState());for(const target of [ar(stringZero),bill(stringZero)])for(const key of ['retention','retentionAmount','retentionReceived','remainingRetention'])target[key]=value;
    ok(!c.store.retentionClaimRows('','2026-11-29',stringZero).some(row=>row.receivableId===ARS[0]),'ordinary historical '+value+' retention excluded');
    eq(view(c,ARS[0],'2026-11-29',stringZero).reminderState,'settled','zero string money reader agrees with relevance');
  }
  const unrelated=normal(c.store.getState());ar(unrelated).project='SYN-BROKEN-NONRETENTION';ok(!c.store.retentionClaimRows('','2026-11-29',unrelated).some(row=>row.receivableId===ARS[0]),'unrelated ordinary AR flaw not pulled into retention queue');
  const orphan=fixture();orphan.receivables=orphan.receivables.filter(item=>item.id!==ARS[0]);const diagnostic=c.store.retentionClaimRows('','2026-11-29',orphan).find(item=>item.orphanBilling&&item.billingId===IDS[0]);ok(diagnostic,'orphan retained billing surfaced');eq([diagnostic.valid,diagnostic.outstanding,diagnostic.snapshot,diagnostic.canSave],[false,null,'',false],'orphan has no false money or writable snapshot');
  orphan.billings.push({...bill(orphan)});const orphanRows=c.store.retentionClaimRows('','2026-11-29',orphan).filter(item=>item.orphanBilling&&item.billingId===IDS[0]);eq(new Set(orphanRows.map(item=>item.receivableId)).size,2,'duplicate orphan billing ids have distinct diagnostic keys');
  const malformed=fixture();malformed.receivables=[];malformed.billings=[];malformed.retentionReceipts=[];malformed.meta.retentionClaimPlans={broken:true};const badLedger=c.store.retentionClaimRows('','2026-11-29',malformed);eq(badLedger.length,1,'orphan malformed ledger remains visible without source rows');eq([badLedger[0].reminderState,badLedger[0].outstanding,badLedger[0].canSave],['invalid',null,false],'malformed ledger global diagnostic is nonfinancial');scenario('settled-zero-and-orphan-retention-sources');c.finish();

  c=await boot();before=normal(c.store.getState());await c.store.saveRetentionClaimPlan(ARS[1],input(c,ARS[1],{conditionsConfirmed:true}));
  const snapshot=c.store.retentionClaimSnapshot(ARS[1]),plan=normal(c.store.getState().meta.retentionClaimPlans),allowance=normal(fixtures.inputs[1]);
  allowance.idempotencyKey='SYN-K33-ALLOWANCE-POST';let preview=c.store.billingAllowancePreview(allowance);ok(preview.allowed,'real allowance preview eligible: '+JSON.stringify(preview.blockers));
  const posted=await c.store.postBillingAllowance({...allowance,expectedSnapshot:preview.snapshot});
  eq([view(c,ARS[1]).retentionAmount,view(c,ARS[1]).retentionReceived,view(c,ARS[1]).outstanding],[3600,1000,2600],'allowance effective retained principal minus actual collected');
  eq(c.store.getState().meta.retentionClaimPlans,plan,'financial allowance leaves existing planning history unchanged');ok(c.store.retentionClaimSnapshot(ARS[1])!==snapshot,'allowance changes planning stale snapshot');
  await rejected(c,[ARS[1],input(c,ARS[1],{expectedSnapshot:snapshot,conditionNote:'stale after allowance'})],/已變動/);
  const reversal={reverseOf:posted.id,date:'2026-11-29',reason:'SYN-K33 reverse',reference:'SYN-K33 reverse evidence',idempotencyKey:'SYN-K33-ALLOWANCE-REVERSE',confirmed:true};
  preview=c.store.billingAllowancePreview(reversal);ok(preview.allowed,'real reversal preview eligible: '+JSON.stringify(preview.blockers));await c.store.reverseBillingAllowance(posted.id,{...reversal,expectedSnapshot:preview.snapshot});
  eq([view(c,ARS[1]).retentionAmount,view(c,ARS[1]).outstanding],[4000,3000],'reversed allowance restores effective retained amount without rewriting original');
  eq(c.store.getState().meta.retentionClaimPlans,plan,'reversal leaves plan unchanged');protectedData(before,c.store.getState(),['billingAllowances']);scenario('allowance-and-reversal-effective-retention');c.finish();

  c=await boot();await c.store.saveRetentionClaimPlan(ARS[0],input(c,ARS[0],{conditionsConfirmed:true}));before=normal(c.store.getState());const beforeReceipt=c.store.retentionClaimSnapshot(ARS[0]);
  const received=await c.store.addRetentionReceipt({receivableId:ARS[0],date:'2026-11-29',amount:5000,fee:3,feePayer:'company',bankId:'SYN-K30-BANK',bankAccountId:'SYN-K30-BANK',paymentMethod:'銀行轉帳',note:'SYN-K33 actual settlement'});
  eq(view(c).reminderState,'settled','actual receipt settles existing plan');eq(view(c).outstanding,0,'actual receipt uses gross principal');eq(c.store.getState().meta.retentionClaimPlans,before.meta.retentionClaimPlans,'actual receipt does not rewrite planning');ok(c.store.retentionClaimSnapshot(ARS[0])!==beforeReceipt,'actual receipt invalidates open plan snapshot');
  await rejected(c,[ARS[0],input(c,ARS[0],{conditionNote:'cannot reschedule collected retention'})],/已收回|沒有未收/);
  await c.store.deleteRetentionReceipt(received.id);eq(view(c).reminderState,'claimable','explicit receipt reversal reveals still-confirmed due plan');eq(view(c).outstanding,5000,'explicit receipt reversal restores remaining principal');eq(c.store.getState().meta.retentionClaimPlans,before.meta.retentionClaimPlans,'reversed receipt preserves plan ledger');scenario('real-receipt-and-explicit-reversal-update-reminder-only');c.finish();

  c=await boot(fixture(),{guardProbe:true});await c.store.saveRetentionClaimPlan(ARS[0],input(c));before=normal(c.store.getState());
  function guardReject(after,operation,match){report.checks++;assert.throws(()=>c.env.__syntheticRetentionGuard(before,after,operation),match);}
  let changed=normal(before);changed.meta.retentionClaimPlans[0].conditionNote='tampered';guardReject(changed,'saveProject',/不可刪除或改寫/);
  changed=normal(before);delete changed.meta.retentionClaimPlans;guardReject(changed,'saveProject',/不可刪除或改寫/);
  const newEvent={...before.meta.retentionClaimPlans[0],id:'SYN-K33-NEXT',revision:2,replacesId:before.meta.retentionClaimPlans[0].id,idempotencyKey:'SYN-K33-NEXT'};
  changed=normal(before);changed.meta.retentionClaimPlans.push(newEvent);guardReject(changed,'saveProject',/正式儲存入口/);
  changed=normal(before);changed.meta.retentionClaimPlans.push(newEvent);ar(changed).amount+=1;guardReject(changed,'saveRetentionClaimPlan',/不得修改原請款/);
  changed=normal(before);changed.meta.retentionClaimPlans.push({...newEvent,id:before.meta.retentionClaimPlans[0].id});guardReject(changed,'saveRetentionClaimPlan',/歷程待核對/);
  changed=normal(before);changed.meta.retentionClaimPlans.push({...newEvent,revision:3});guardReject(changed,'saveRetentionClaimPlan',/歷程待核對/);
  changed=normal(before);changed.meta.retentionClaimPlans.push({...newEvent,idempotencyKey:before.meta.retentionClaimPlans[0].idempotencyKey});guardReject(changed,'saveRetentionClaimPlan',/歷程待核對/);
  eq(c.store.getState(),before,'guard probes cannot mutate production published state');scenario('append-only-writer-guard-and-malformed-history');c.finish();

  const uiFixture=JSON.parse(cp.execFileSync(process.env.PYTHON||(process.platform==='win32'?'python':'python3'),['-c',
    "import importlib.util,json,sys; spec=importlib.util.spec_from_file_location('retention_ui_fixture',sys.argv[1]); module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module); print(json.dumps(module.fixture(),ensure_ascii=False))",
    path.join(root,'.p41-k33-tests/retention_ui_fixture.py')],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}}));
  c=await boot(uiFixture);before=normal(c.store.getState());const uiRows=c.store.retentionClaimRows('','2026-11-29').filter(row=>row.receivableId.startsWith('SYN-K33-UI-'));
  eq(uiRows.length,8,'UI fixture exposes seven named retention sources plus duplicate AR diagnostic');
  for(const uiRow of uiRows){
    const invalidSource=uiRow.receivableId.includes('-INVALID-'),settledSource=uiRow.receivableId.includes('-SETTLED-');
    eq(uiRow.valid,!invalidSource,'UI source validity '+uiRow.receivableId);eq(uiRow.reminderState,invalidSource?'invalid':settledSource?'settled':'unplanned','UI seed classification '+uiRow.receivableId);
    eq(uiRow.hasPlan,false,'UI source does not acquire planning '+uiRow.receivableId);
  }
  eq(uiRows.find(row=>row.receivableId.includes('-SETTLED-')).outstanding,0,'linked historical UI receipt is fully settled');
  eq(c.store.getState(),before,'UI read-model sanity leaves all source layers unchanged');eq(c.commits.length,0,'UI sanity performs no write');scenario('shared-ui-synthetic-fixture-read-model');c.finish();

  const markers=/^  [ \t]*\/\/ K33 RETENTION [^\n]* BEGIN\n[\s\S]*?^  [ \t]*\/\/ K33 RETENTION [^\n]* END\n/gm;
  const stripped=source.replace(markers,'');
  const baseline=cp.execFileSync('git',['show','0426f5b:assets/js/erp-store.js'],{cwd:root,encoding:'utf8',maxBuffer:10*1024*1024});
  eq(stripped,baseline,'removing standalone K33 blocks restores baseline Store byte-for-byte');scenario('baseline-store-preserved-outside-marked-additions');
  report.status='PASS';process.stdout.write(JSON.stringify(report,null,2)+'\n');
})().catch(error=>{report.status='FAIL';report.error={message:error.message,stack:error.stack};process.stdout.write(JSON.stringify(report,null,2)+'\n');process.exitCode=1;});
