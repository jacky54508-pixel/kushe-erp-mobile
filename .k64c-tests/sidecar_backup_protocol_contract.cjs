'use strict';
/* K64-C synthetic only. No real ERP, Supabase, file, network or device writes. */
const assert=require('node:assert/strict');
const prot=require('./sidecar_backup_protocol.cjs');
const domain=require('../assets/js/collection-contact-k64.js');
const {digest}=require('../.k64b-tests/isolated_cas_adapter.cjs');
let checks=0;
function ok(name,x){assert.equal(Boolean(x),true,name);checks++}
function fails(name,fn,match){assert.throws(fn,match,name);checks++}
const owner='SYN-USER-001';
const e={
 meta:{syntheticOnly:true,production:false,description:'合成ERP，無真實帳務'},
 owner,syncVersion:400,
 businessRevision:{sequence:409,id:'SYN-REV-0409'},
 business:{
  billings:[{id:'SYN-BILL-001',customerId:'SYN-CUSTOMER-001',
   projectId:'SYN-PROJECT-001',amount:273000,retention:0},
   {id:'SYN-BILL-002',customerId:'SYN-CUSTOMER-002',
   projectId:'SYN-PROJECT-002',amount:168000,retention:0}],
  receivables:[{id:'SYN-AR-001',billingId:'SYN-BILL-001',
   customerId:'SYN-CUSTOMER-001',projectId:'SYN-PROJECT-001',
   sourceNo:'SYN-SOURCE-001',amount:273000,received:0,dueDate:''},
   {id:'SYN-AR-002',billingId:'SYN-BILL-002',
   customerId:'SYN-CUSTOMER-002',projectId:'SYN-PROJECT-002',
   sourceNo:'SYN-SOURCE-002',amount:168000,received:0,dueDate:''}],
  bankTransactions:[{id:'SYN-BANK-001',amount:0}],
  invoices:[{id:'SYN-INVOICE-001',amount:0}],
  payroll:[{id:'SYN-PAYROLL-001',amount:2000}],
  salaryPayments:[{id:'SYN-SALARY-001',amount:2000}],
  commissions:[{id:'SYN-COMMISSION-001',amount:100}]
 }
};
const clone=x=>JSON.parse(JSON.stringify(x));
const orig=JSON.stringify(e);
const source={id:'SYN-AR-001',billingId:'SYN-BILL-001',
 customerId:'SYN-CUSTOMER-001',projectId:'SYN-PROJECT-001',
 sourceNo:'SYN-SOURCE-001',status:'本期未收',issues:[]};
let ledger=domain.empty();
function draft(num){
 return {id:'k64-syntheticC-event000'+num,
  occurredAt:'2026-12-09T08:30:00+08:00',
  createdAt:'2026-12-09T08:31:00+08:00',
  createdBy:'SYN-EDITOR-001',channel:'phone',outcome:'promised',
  contactPerson:'虛構對口甲',memo:'合成測試，不曾聯絡真實建商',
  promiseDate:'2026-12-30',nextFollowUpDate:'2026-12-12'};
}
ledger=domain.append(ledger,draft(1),source,{expectedRevision:0,today:'2026-12-09'});
const sidecar={schema:prot.SIDECAR,syntheticOnly:true,owner,revision:1,ledger};
const capture=()=>prot.capture({
 readErp:()=>e,readSidecar:()=>sidecar,
 owner,capturedAt:'2026-12-09T10:00:00+08:00'
});
const saved=capture();
ok('fake ERP JSON passes strict syntax',prot.validateErp(e));
ok('verified contact sidecar passes',prot.validateSidecar(sidecar,e));
ok('package has explicit synthetic marker',saved.manifest.marker===prot.MARKER);
ok('package keeps two distinct revisions, no mixing',
 saved.manifest.versions.erpSyncVersion===400&&
 saved.manifest.versions.businessRevisionSequence===409&&
 saved.manifest.versions.sidecarRevision===1);
ok('manifest contains actual paired hashes',
 saved.manifest.versions.erpSHA256===digest(e)&&
 saved.manifest.versions.sidecarSHA256===digest(sidecar));
ok('package contains full synthetic ERP snapshot',saved.erpSnapshot.business.billings.length===2);
ok('sidecar stored separately from synthetic ERP JSON',
 !Object.hasOwn(saved.erpSnapshot,'contacts')&&
 saved.sidecarSnapshot.ledger.records.length===1);
ok('package verifier succeeds',prot.validatePackage(saved));
ok('input ERP has zero mutations',JSON.stringify(e)===orig);
ok('new contact does not become bank credit',
 saved.erpSnapshot.business.receivables[0].received===0&&
 saved.erpSnapshot.business.bankTransactions[0].amount===0);
ok('K64 promise date never replaces original AR dueDate',
 saved.sidecarSnapshot.ledger.records[0].promiseDate==='2026-12-30'&&
 saved.erpSnapshot.business.receivables[0].dueDate==='');
ok('same-owner unchanged empty sidecar restore dry-run allowed',
 prot.previewRestore({pkg:saved,targetErp:e,targetSidecar:{
 schema:prot.SIDECAR,syntheticOnly:true,owner,revision:0,ledger:domain.empty()
 },owner}).allowedForSimulation);
ok('restore plan cannot apply real writes',
 prot.previewRestore({pkg:saved,targetErp:e,targetSidecar:{
 schema:prot.SIDECAR,syntheticOnly:true,owner,revision:0,ledger:domain.empty()
 },owner}).productionWrites===0);
ok('restore preview does not mutate original ERP',JSON.stringify(e)===orig);
fails('different owner rejected from capture',()=>prot.capture({
 readErp:()=>e,readSidecar:()=>sidecar,
 owner:'SYN-USER-002',capturedAt:'2026-12-09T10:00:00+08:00'
}),/K64C_CROSS_OWNER/);
fails('production user ID rejected',
 ()=>prot.capture({readErp:()=>e,readSidecar:()=>sidecar,
 owner:'a1b2c3-real-uuid',capturedAt:'2026-12-09T10:00:00+08:00'}),
 /K64C_OWNER_REQUIRED/);
fails('production flag rejected',()=>prot.validateErp({
 ...e,meta:{syntheticOnly:false,production:true}}),/K64C_REAL_ERP_FORBIDDEN/);
fails('ERP source business drift between reads rejected',()=>{
 let n=0;
 prot.capture({readErp:()=>{n++;let next=clone(e);
   if(n===2)next.business.receivables[0].amount=999999;
   return next;},readSidecar:()=>sidecar,owner,
 capturedAt:'2026-12-09T10:00:00+08:00'});
},/K64C_NONATOMIC_PAIR_CHANGED/);
fails('ERP sync revision drift between reads rejected',()=>{
 let n=0;
 prot.capture({readErp:()=>{n++;return {...e,syncVersion:400+(n===2?1:0)}},
 readSidecar:()=>sidecar,owner,capturedAt:'2026-12-09T10:00:00+08:00'});
},/K64C_NONATOMIC_PAIR_CHANGED/);
fails('ERP business snapshot revision drift between reads rejected',()=>{
 let n=0;prot.capture({readErp:()=>{
   n++;return {...e,businessRevision:{...e.businessRevision,
     sequence:409+(n===2?1:0)}};},
 readSidecar:()=>sidecar,owner,capturedAt:'2026-12-09T10:00:00+08:00'});
},/K64C_NONATOMIC_PAIR_CHANGED/);
fails('sidecar event race between first and second read rejected',()=>{
 let n=0;
 const secondLedger=domain.append(ledger,{...draft(2),occurredAt:'2026-12-09T09:30:00+08:00'},
   source,{expectedRevision:1,today:'2026-12-09'});
 prot.capture({readErp:()=>e,readSidecar:()=>{
   n++;return n===1?sidecar:{...sidecar,revision:2,ledger:secondLedger};},
 owner,capturedAt:'2026-12-09T10:00:00+08:00'});
},/K64C_NONATOMIC_PAIR_CHANGED/);
fails('sidecar changes contents without rev change rejected',()=>{
 let n=0;
 prot.capture({readErp:()=>e,readSidecar:()=>{
   n++;const copy=clone(sidecar);
   if(n===2)copy.ledger.records[0].memo='內容改了';
   return copy;},owner,capturedAt:'2026-12-09T10:00:00+08:00'});
},/K64C_NONATOMIC_PAIR_CHANGED/);
fails('different sidecar owner denied',
 ()=>prot.validateSidecar({...sidecar,owner:'SYN-USER-002'},e),
 /K64C_CROSS_OWNER_BLOCKED/);
fails('fake event associated with wrong project rejected',()=>{
 const bad=clone(sidecar);
 bad.ledger.records[0].origin.projectId='SYN-PROJECT-002';
 prot.validateSidecar(bad,e);
},/K64C_ORIGIN_MISMATCH/);
fails('unknown billing rejected',()=>{
 const bad=clone(sidecar);
 bad.ledger.records[0].origin.billingId='SYN-BILL-999';
 prot.validateSidecar(bad,e);
},/K64C_ORIGIN_NOT_SYNTHETIC/);
fails('contact sidecar revision must equal ledger revision',
 ()=>prot.validateSidecar({...sidecar,revision:2},e),
 /K64C_SIDECAR_LEDGER_REVISION_MISMATCH/);
fails('tampered ERP data detected by paired hash',()=>{
 const bad=clone(saved);
 bad.erpSnapshot.business.bankTransactions[0].amount=273000;
 prot.validatePackage(bad);
},/K64C_PACKAGE_FINGERPRINT_MISMATCH/);
fails('tampered contact memo detected',()=>{
 const bad=clone(saved);
 bad.sidecarSnapshot.ledger.records[0].memo='changed';
 prot.validatePackage(bad);
},/K64C_PACKAGE_FINGERPRINT_MISMATCH/);
fails('tampered manifest detected',()=>{
 const bad=clone(saved);bad.manifest.counts.billings=100;
 prot.validatePackage(bad);
},/K64C_MANIFEST_HASH_MISMATCH/);
fails('missing ERP original row rejected with origin mismatch',()=>{
 const bad=clone(saved);bad.erpSnapshot.business.billings.splice(0,1);
 prot.validatePackage(bad);
},/K64C_ORIGIN_NOT_SYNTHETIC/);
fails('wrong-owner restore rejected',()=>prot.previewRestore({
 pkg:saved,targetErp:e,targetSidecar:{
 schema:prot.SIDECAR,syntheticOnly:true,owner,revision:0,ledger:domain.empty()
 },owner:'SYN-USER-002'
}),/K64C_RESTORE_ACCOUNT_MISMATCH/);
fails('non-empty sidecar restore rejected',
 ()=>prot.previewRestore({pkg:saved,targetErp:e,targetSidecar:sidecar,owner}),
 /K64C_RESTORE_NONEMPTY_HISTORY/);
fails('ERP business changed since backup rejects restore',
 ()=>prot.previewRestore({pkg:saved,targetErp:{
  ...e,business:{...e.business,commissions:[{id:'SYN-COMMISSION-001',amount:10000}]}
 },targetSidecar:{
 schema:prot.SIDECAR,syntheticOnly:true,owner,revision:0,ledger:domain.empty()
 },owner}),/K64C_RESTORE_ERP_CHANGED/);
fails('restore preview requires real manifest verification',
 ()=>prot.previewRestore({pkg:{...saved,manifestSHA256:'0'.repeat(64)},
 targetErp:e,targetSidecar:{
 schema:prot.SIDECAR,syntheticOnly:true,owner,revision:0,ledger:domain.empty()
 },owner}),/K64C_MANIFEST_HASH_MISMATCH/);
ok('no persistence or network capabilities exported',
 Object.keys(prot).every(k=>!['write','persist','upload','download',
 'apply','sql','fetch','mutateErp','restore'].includes(k)));
console.log(JSON.stringify({status:'PASS',checks,syntheticOnly:true,
 erpWrites:0,supabaseWrites:0,realBackupAccess:0,contactWrites:0}));
