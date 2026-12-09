'use strict';
/* K64-C fictitious-only read-only snapshot/sidecar consistency protocol.
 * It never writes any ledger, account, Store, database, file, localStorage or
 * network. DOES NOT establish a production-atomic backup transaction. */
const {digest,canonical}=require('../.k64b-tests/isolated_cas_adapter.cjs');
const ledgerDomain=require('../assets/js/collection-contact-k64.js');
const PROTOCOL='kushe.synthetic.k64c.pair.v1';
const SIDECAR='kushe.synthetic.k64c.sidecar.v1';
const MARKER='SYNTHETIC_NO_PRODUCTION_BACKUP';
const isSynthetic=v=>typeof v==='string'&&/^SYN-[A-Z0-9_-]{3,120}$/.test(v);
const isNonnegative=v=>Number.isSafeInteger(v)&&v>=0;
const fail=message=>{throw new Error(message)};
const guard=(pass,code)=>{if(!pass)fail(code)};
const clone=value=>JSON.parse(canonical(value));
function validateErp(erp) {
 guard(erp&&typeof erp==='object'&&!Array.isArray(erp)&&
   erp.meta?.syntheticOnly===true&&erp.meta?.production!==true,
   'K64C_REAL_ERP_FORBIDDEN');
 guard(isSynthetic(erp.owner)&&isNonnegative(erp.syncVersion)&&erp.syncVersion>0,
   'K64C_ERP_OWNER_OR_CAS_INVALID');
 const rev=erp.businessRevision;
 guard(rev&&isNonnegative(rev.sequence)&&isSynthetic(rev.id),
   'K64C_ERP_REVISION_INVALID');
 guard(erp.business&&typeof erp.business==='object'&&!Array.isArray(erp.business),
   'K64C_ERP_BUSINESS_INVALID');
 for(const key of ['billings','receivables','bankTransactions','invoices','payroll',
   'salaryPayments','commissions']){
   guard(Array.isArray(erp.business[key])&&erp.business[key].every(x=>
     x&&typeof x==='object'&&isSynthetic(x.id)),
     'K64C_ERP_COLLECTION_INVALID');
 }
 return true;
}
function validateSidecar(sidecar,erp) {
 guard(sidecar&&sidecar.schema===SIDECAR&&sidecar.syntheticOnly===true,
   'K64C_UNKNOWN_SIDECAR_SCHEMA');
 guard(isSynthetic(sidecar.owner)&&sidecar.owner===erp.owner,
   'K64C_CROSS_OWNER_BLOCKED');
 guard(isNonnegative(sidecar.revision), 'K64C_SIDECAR_REVISION_INVALID');
 ledgerDomain.validateLedger(sidecar.ledger);
 guard(sidecar.revision===sidecar.ledger.revision,
   'K64C_SIDECAR_LEDGER_REVISION_MISMATCH');
 const ars=new Map(erp.business.receivables.map(r=>[r.id,r]));
 const bills=new Map(erp.business.billings.map(r=>[r.id,r]));
 const seen=new Set();
 for(const ev of sidecar.ledger.records){
   guard(!seen.has(ev.id),'K64C_DUPLICATE_EVENT');
   seen.add(ev.id);
   const origin=ev.origin,ar=ars.get(origin.receivableId),
     bill=bills.get(origin.billingId);
   guard(ar&&bill&&isSynthetic(origin.receivableId)&&
     isSynthetic(origin.billingId)&&isSynthetic(origin.customerId)&&
     isSynthetic(origin.projectId)&&isSynthetic(origin.sourceNo),
     'K64C_ORIGIN_NOT_SYNTHETIC');
   guard(ar.billingId===origin.billingId&&
     ar.customerId===origin.customerId&&
     ar.projectId===origin.projectId&&
     ar.sourceNo===origin.sourceNo&&
     bill.customerId===origin.customerId&&
     bill.projectId===origin.projectId,'K64C_ORIGIN_MISMATCH');
 }
 return true;
}
function fingerprint(erp,sidecar){
 return {
   erpSyncVersion:erp.syncVersion,
   businessRevisionSequence:erp.businessRevision.sequence,
   businessRevisionId:erp.businessRevision.id,
   erpSHA256:digest(erp),
   sidecarRevision:sidecar.revision,
   sidecarSHA256:digest(sidecar)
 };
}
function capture({readErp,readSidecar,owner,capturedAt}){
 guard(isSynthetic(owner),'K64C_OWNER_REQUIRED');
 guard(typeof readErp==='function'&&typeof readSidecar==='function',
   'K64C_READERS_REQUIRED');
 guard(typeof capturedAt==='string'&&
   /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(capturedAt),
   'K64C_CAPTURE_TIMESTAMP_INVALID');
 // Read both versions, then recheck both. If anything moves fail; this is
 // a detection protocol, NOT proof of true cross-table serializability.
 const firstErp=clone(readErp());
 const firstSidecar=clone(readSidecar());
 validateErp(firstErp);
 validateSidecar(firstSidecar,firstErp);
 guard(firstErp.owner===owner,'K64C_CROSS_OWNER_BLOCKED');
 const before=fingerprint(firstErp,firstSidecar);
 const afterErp=clone(readErp());
 const afterSidecar=clone(readSidecar());
 validateErp(afterErp);
 validateSidecar(afterSidecar,afterErp);
 guard(afterErp.owner===owner,'K64C_CROSS_OWNER_BLOCKED');
 const after=fingerprint(afterErp,afterSidecar);
 guard(canonical(before)===canonical(after),
   'K64C_NONATOMIC_PAIR_CHANGED');
 const manifest={
   schema:PROTOCOL,marker:MARKER,owner,capturedAt,
   coherentAtReadBoundaryOnly:true,versions:before,
   counts:{
     billings:firstErp.business.billings.length,
     receivables:firstErp.business.receivables.length,
     sidecarEvents:firstSidecar.ledger.records.length
   }
 };
 return clone({
   manifest,
   erpSnapshot:firstErp,
   sidecarSnapshot:firstSidecar,
   manifestSHA256:digest(manifest)
 });
}
function validatePackage(pkg){
 guard(pkg&&typeof pkg==='object'&&!Array.isArray(pkg)&&
   Object.keys(pkg).sort().join(',')===
   'erpSnapshot,manifest,manifestSHA256,sidecarSnapshot',
   'K64C_INVALID_BACKUP_SHAPE');
 const {manifest:m,erpSnapshot:erp,sidecarSnapshot:sidecar}=pkg;
 guard(m&&m.schema===PROTOCOL&&m.marker===MARKER&&
   m.coherentAtReadBoundaryOnly===true&&
   isSynthetic(m.owner),'K64C_NO_REAL_BACKUP_ALLOWED');
 guard(pkg.manifestSHA256===digest(m),'K64C_MANIFEST_HASH_MISMATCH');
 validateErp(erp);
 validateSidecar(sidecar,erp);
 guard(erp.owner===m.owner,'K64C_CROSS_OWNER_BLOCKED');
 guard(canonical(m.versions)===canonical(fingerprint(erp,sidecar)),
   'K64C_PACKAGE_FINGERPRINT_MISMATCH');
 guard(m.counts?.billings===erp.business.billings.length&&
   m.counts?.receivables===erp.business.receivables.length&&
   m.counts?.sidecarEvents===sidecar.ledger.records.length,
   'K64C_PACKAGE_COUNTS_MISMATCH');
 return true;
}
function previewRestore({pkg,targetErp,targetSidecar,owner}){
 validatePackage(pkg);
 validateErp(targetErp);
 validateSidecar(targetSidecar,targetErp);
 guard(owner===pkg.manifest.owner&&owner===targetErp.owner,
   'K64C_RESTORE_ACCOUNT_MISMATCH');
 guard(digest(targetErp)===digest(pkg.erpSnapshot),
   'K64C_RESTORE_ERP_CHANGED');
 guard(targetSidecar.revision===0&&targetSidecar.ledger.records.length===0,
   'K64C_RESTORE_NONEMPTY_HISTORY');
 // This return value cannot write. Production restore requires a new RPC/plan.
 return Object.freeze({
   allowedForSimulation:true,productionWrites:0,
   owner,plan:'CONTACT_ONLY_ISOLATED_RESTORE_PREVIEW',
   contactCount:pkg.sidecarSnapshot.ledger.records.length,
   erpUnchanged:true,requiresIndependentAuthorization:true
 });
}
module.exports=Object.freeze({PROTOCOL,SIDECAR,MARKER,validateErp,
  validateSidecar,capture,validatePackage,previewRestore,fingerprint});
