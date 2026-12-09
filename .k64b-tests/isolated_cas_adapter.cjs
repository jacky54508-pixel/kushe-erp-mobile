/* K64-B isolated two-device CAS + backup/restore laboratory.
 * SYNTHETIC ONLY. No production ERP Store, Supabase, IndexedDB, network or
 * browser storage. Mock authority, sessions and devices exist in this process.
 * Security gates demonstrate behavior, NOT real identity or production readiness.
 */
'use strict';
const crypto=require('node:crypto');
const domain=require('../assets/js/collection-contact-k64.js');
const SYNC_SCHEMA='kushe.synthetic.k64b.cas.v1';
const BACKUP_SCHEMA='kushe.synthetic.k64b.complete-backup.v1';
const MARKER='SYNTHETIC_ONLY_NOT_PRODUCTION_BACKUP';
const forbidKey=new Set(['__proto__','prototype','constructor']);
function canonical(value){
 const walk=(v)=>{
   if(v===null||typeof v==='string'||typeof v==='boolean')return v;
   if(typeof v==='number'){
     if(!Number.isFinite(v))throw Error('K64B_NONFINITE_NUMBER');
     return v;
   }
   if(Array.isArray(v))return v.map(walk);
   if(v&&typeof v==='object'){
     if(Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)
       throw Error('K64B_UNTRUSTED_OBJECT');
     const out=Object.create(null);
     for(const key of Object.keys(v).sort()){
       if(forbidKey.has(key))throw Error('K64B_FORBIDDEN_PROPERTY');
       out[key]=walk(v[key]);
     }
     return out;
   }
   throw Error('K64B_UNSUPPORTED_VALUE');
 };
 return JSON.stringify(walk(value));
}
const clone=v=>JSON.parse(canonical(v));
const digest=value=>crypto.createHash('sha256').update(canonical(value),'utf8').digest('hex');
const assert=(condition,code)=>{if(!condition)throw Error(code);};
const isSyn=value=>typeof value==='string'&&/^SYN-[A-Z0-9_-]{3,100}$/.test(value);
const SOURCE_FIELDS=['id','billingId','customerId','projectId','sourceNo'];
const COLLECTIONS=['billings','receivables','invoices','bankTransactions','payroll','salaryPayments','commissions','customers','projects'];
function validateBusiness(b){
 assert(b&&typeof b==='object'&&!Array.isArray(b),'K64B_BUSINESS_INVALID');
 assert(b.meta?.syntheticOnly===true&&b.meta?.production!==true,'K64B_PRODUCTION_DATA_FORBIDDEN');
 for(const name of COLLECTIONS){
   assert(Array.isArray(b[name]),'K64B_BUSINESS_COLLECTION_MISSING');
   for(const row of b[name]){
     assert(row&&typeof row==='object'&&!Array.isArray(row)&&isSyn(row.id),
       'K64B_REAL_BUSINESS_ID_FORBIDDEN');
   }
 }
 return true;
}
function validateSources(sources,business){
 assert(Array.isArray(sources)&&sources.length>0,'K64B_SOURCES_REQUIRED');
 const known=new Set(business.receivables.map(x=>x.id));
 const other=new Set();
 const references=new Set();
 for(const src of sources){
   const item=domain.origin(src);
   assert(SOURCE_FIELDS.every(k=>{
     const value=k==='id'?src.id:src[k];
     return isSyn(value);
   }),'K64B_REAL_SOURCE_FORBIDDEN');
   assert(known.has(src.id),'K64B_UNKNOWN_SOURCE');
   assert(!other.has(src.id),'K64B_DUPLICATE_SOURCE');
   other.add(src.id);
   const businessRow=business.receivables.find(x=>x.id===src.id);
   assert(businessRow.billingId===src.billingId&&businessRow.customerId===src.customerId&&
     businessRow.projectId===src.projectId,'K64B_SOURCE_INCONSISTENT');
   assert(business.billings.some(b=>b.id===src.billingId&&
     b.customerId===src.customerId&&b.projectId===src.projectId),
     'K64B_BILLING_INCONSISTENT');
   assert(!references.has(item.sourceNo),'K64B_DUPLICATE_BILL_NUMBER');
   references.add(item.sourceNo);
 }
}
function verifyRestoredLedger(ledger,sources){
 domain.validateLedger(ledger);
 const byId=new Map(sources.map(x=>[x.id,x]));
 for(const row of ledger.records){
   const src=byId.get(row.origin.receivableId);
   assert(src,'K64B_RESTORE_UNKNOWN_SOURCE');
   const reference=domain.origin(src);
   assert(Object.keys(reference).every(k=>reference[k]===row.origin[k]),
     'K64B_RESTORE_ORIGIN_MISMATCH');
   assert(isSyn(row.createdBy),'K64B_RESTORE_REAL_ACTOR_FORBIDDEN');
 }
}
const todayOf=clock=>{
 const value=clock();
 assert(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&
   value.endsWith('+08:00'),'K64B_CLOCK_UNTRUSTED');
 return value;
};
function createSandbox({business,sources,actors,clock}){
 const baseline=clone(business),registry=clone(sources);
 validateBusiness(baseline);
 validateSources(registry,baseline);
 assert(typeof clock==='function','K64B_CLOCK_REQUIRED');
 assert(Array.isArray(actors)&&actors.length>0,'K64B_ACTORS_REQUIRED');
 const people=new Map(),tickets=new Map();
 for(const p of actors){
   assert(isSyn(p.id)&&!people.has(p.id)&&['editor','viewer'].includes(p.role) &&
     Array.isArray(p.devices)&&p.devices.length>0&&
     p.devices.every(isSyn),'K64B_INVALID_MOCK_ACTOR');
   people.set(p.id,{id:p.id,role:p.role,devices:new Set(p.devices),active:true});
 }
 const protectedDigest=digest(baseline);
 const sourcesDigest=digest(registry);
 let ledger=domain.empty();
 function checkActor(token,mode='read'){
   const accountId=tickets.get(token);
   assert(accountId,'K64B_SESSION_INVALID');
   const actor=people.get(accountId.actorId);
   assert(actor&&actor.active,'K64B_SESSION_REVOKED');
   assert(actor.devices.has(accountId.deviceId),'K64B_UNTRUSTED_DEVICE');
   if(mode==='write')assert(actor.role==='editor','K64B_READ_ONLY_USER');
   return actor;
 }
 function checkBusiness(){
   assert(digest(baseline)===protectedDigest&&digest(registry)===sourcesDigest,
     'K64B_FINANCE_SNAPSHOT_CHANGED');
 }
 function info(token){
   const actor=checkActor(token);
   checkBusiness();
   verifyRestoredLedger(ledger,registry);
   return {schema:SYNC_SCHEMA,mode:'ISOLATED_SIMULATION',revision:ledger.revision,
     fingerprint:digest(ledger),ledger:clone(ledger),businessFingerprint:protectedDigest,
     principalId:actor.id};
 }
 function issueMockSession(actorId,deviceId){
   const actor=people.get(actorId);
   assert(actor&&actor.active&&actor.devices.has(deviceId),'K64B_TEST_SESSION_DENIED');
   const token='sandbox-'+crypto.randomBytes(24).toString('hex');
   tickets.set(token,{actorId,deviceId});
   return token;
 }
 function commit(token,sourceId,draft,expectedRevision){
   const actor=checkActor(token,'write');
   assert(Number.isSafeInteger(expectedRevision)&&expectedRevision===ledger.revision,
     'K64B_CAS_STALE');
   checkBusiness();
   const source=registry.find(x=>x.id===sourceId);
   assert(source,'K64B_SOURCE_NOT_FOUND');
   assert(['本期未收','本期部分收款'].includes(source.status),
     'K64B_CANNOT_CONTACT_SETTLED');
   assert(draft&&typeof draft==='object'&&!Array.isArray(draft),
     'K64B_INVALID_DRAFT');
   const safeFields=new Set(['id','occurredAt','channel','outcome','contactPerson',
     'memo','promiseDate','nextFollowUpDate']);
   assert(Object.keys(draft).every(k=>safeFields.has(k)),'K64B_UNAUTHORIZED_DRAFT_FIELD');
   const now=todayOf(clock);
   // Fields affecting authorship cannot come from the caller.
   const trusted={...clone(draft),createdAt:now,createdBy:actor.id};
   const next=domain.append(ledger,trusted,source,
     {expectedRevision:ledger.revision,today:now.slice(0,10)});
   verifyRestoredLedger(next,registry);
   const snapshot=digest(next);
   // This assignment is the only "save" in K64-B; purely in-process memory.
   ledger=clone(next);
   checkBusiness();
   return {revision:ledger.revision,fingerprint:snapshot};
 }
 function exportBackup(token){
   checkActor(token,'write');
   checkBusiness();
   verifyRestoredLedger(ledger,registry);
   const snapshot={
     schema:BACKUP_SCHEMA,marker:MARKER,createdAt:todayOf(clock),
     business:clone(baseline),sources:clone(registry),contacts:clone(ledger),
     fingerprints:{business:protectedDigest,sources:sourcesDigest,contacts:digest(ledger)},
     counts:Object.fromEntries(COLLECTIONS.map(x=>[x,baseline[x].length]))
   };
   return {envelope:snapshot,sha256:digest(snapshot)};
 }
 function restoreEmpty(token,backup){
   checkActor(token,'write');
   assert(ledger.revision===0&&ledger.records.length===0,'K64B_RESTORE_NONEMPTY');
   checkBusiness();
   validateBackup(backup);
   const b=backup.envelope;
   assert(b.fingerprints.business===protectedDigest&&
     b.fingerprints.sources===sourcesDigest,'K64B_RESTORE_WRONG_ERP');
   verifyRestoredLedger(b.contacts,registry);
   // No business snapshot is replaced: K64 contacts only, only in memory.
   const next=clone(b.contacts);
   ledger=next;
   checkBusiness();
   return {revision:ledger.revision,fingerprint:digest(ledger)};
 }
 function revoke(actorId){
   const actor=people.get(actorId);
   assert(actor,'K64B_UNKNOWN_ACTOR');
   actor.active=false;
 }
 function device(token){
   let cache=null;
   return Object.freeze({
     sync(){
       cache=info(token);
       return {revision:cache.revision,fingerprint:cache.fingerprint,status:'SIMULATED_SYNCED'};
     },
     cached(){
       return cache?clone(cache):null;
     },
     submit(sourceId,draft){
       assert(cache,'K64B_DEVICE_NOT_SYNCED');
       const result=commit(token,sourceId,draft,cache.revision);
       // If stale: error above; no retry or silent merge and original cache stays.
       cache=info(token);
       return result;
     },
     loseLocal(){
       cache=null;
     }
   });
 }
 return Object.freeze({schema:SYNC_SCHEMA,issueMockSession,device,read:info,
   commit,exportBackup,restoreEmpty,revoke,businessFingerprint:()=>protectedDigest,
   sourcesFingerprint:()=>sourcesDigest,contactFingerprint:()=>digest(ledger)});
}
function validateBackup(backup){
 assert(backup&&typeof backup==='object'&&
   Object.keys(backup).sort().join(',')==='envelope,sha256',
   'K64B_BAD_BACKUP_SHAPE');
 const e=backup.envelope;
 assert(e&&e.schema===BACKUP_SCHEMA&&e.marker===MARKER,
   'K64B_BACKUP_NOT_SYNTHETIC');
 assert(digest(e)===backup.sha256,'K64B_BACKUP_HASH_MISMATCH');
 validateBusiness(e.business);
 validateSources(e.sources,e.business);
 verifyRestoredLedger(e.contacts,e.sources);
 assert(e.fingerprints?.business===digest(e.business)&&
   e.fingerprints?.sources===digest(e.sources)&&
   e.fingerprints?.contacts===digest(e.contacts),
   'K64B_BACKUP_INNER_HASH_MISMATCH');
 for(const name of COLLECTIONS){
   assert(e.counts?.[name]===e.business[name].length,'K64B_BACKUP_COUNT_MISMATCH');
 }
 return true;
}
module.exports=Object.freeze({SYNC_SCHEMA,BACKUP_SCHEMA,MARKER,createSandbox,
  canonical,digest,validateBackup});
