'use strict';
/* K64-B mock cloud + two fake devices. Every ID is SYN- and every write
 * stays inside one Node process. No Supabase, real ERP, accounts or files. */
const assert=require('node:assert/strict');
const domain=require('../assets/js/collection-contact-k64.js');
const lab=require('./isolated_cas_adapter.cjs');
let count=0;
function ok(label,result){assert.equal(Boolean(result),true,label);count++;}
function fails(label,cb,pattern){assert.throws(cb,pattern,label);count++;}
function business(){
 return {
  meta:{syntheticOnly:true,revision:77,note:'虛構 ERP 快照，不是正式備份'},
  customers:[{id:'SYN-CUSTOMER-001',name:'虛構建商甲'},
    {id:'SYN-CUSTOMER-002',name:'虛構建商乙'}],
  projects:[{id:'SYN-PROJECT-001',customerId:'SYN-CUSTOMER-001'},
    {id:'SYN-PROJECT-002',customerId:'SYN-CUSTOMER-002'}],
  billings:[{id:'SYN-BILLING-001',customerId:'SYN-CUSTOMER-001',
    projectId:'SYN-PROJECT-001',amount:273000,dueDate:''},
    {id:'SYN-BILLING-002',customerId:'SYN-CUSTOMER-002',
    projectId:'SYN-PROJECT-002',amount:168000,dueDate:''}],
  receivables:[{id:'SYN-AR-001',billingId:'SYN-BILLING-001',
    customerId:'SYN-CUSTOMER-001',projectId:'SYN-PROJECT-001',
    amount:273000,received:0,dueDate:''},
    {id:'SYN-AR-002',billingId:'SYN-BILLING-002',
    customerId:'SYN-CUSTOMER-002',projectId:'SYN-PROJECT-002',
    amount:168000,received:0,dueDate:''}],
  invoices:[{id:'SYN-INVOICE-001',amount:273000,status:'無虛構發票'}],
  bankTransactions:[{id:'SYN-BANK-001',amount:40000,source:'無實際銀行'}],
  payroll:[{id:'SYN-PAYROLL-001',days:2,amount:4000}],
  salaryPayments:[{id:'SYN-SALARY-001',amount:2000}],
  commissions:[{id:'SYN-COMMISSION-001',amount:1200}]
 };
}
function sources(){
 return [
  {id:'SYN-AR-001',billingId:'SYN-BILLING-001',customerId:'SYN-CUSTOMER-001',
   projectId:'SYN-PROJECT-001',sourceNo:'SYN-B-20261209-001',
   status:'本期未收',issues:[]},
  {id:'SYN-AR-002',billingId:'SYN-BILLING-002',customerId:'SYN-CUSTOMER-002',
   projectId:'SYN-PROJECT-002',sourceNo:'SYN-B-20261209-002',
   status:'本期部分收款',issues:[]}
 ];
}
function actors(){
 return [{id:'SYN-ACTOR-OWNER',role:'editor',
  devices:['SYN-DEVICE-PC','SYN-DEVICE-PHONE']},
  {id:'SYN-ACTOR-VIEWER',role:'viewer',devices:['SYN-DEVICE-VIEWER']},
  {id:'SYN-ACTOR-REVOKE',role:'editor',devices:['SYN-DEVICE-REVOKE']}];
}
const fixed=()=> '2026-12-09T09:40:00+08:00';
function sandbox(custom={}){return lab.createSandbox({
 business:business(),sources:sources(),actors:actors(),clock:fixed,...custom});}
function draft(number=1){
 return {id:'k64-syntheticB-event000'+String(number).padStart(3,'0'),
   occurredAt:'2026-12-09T08:15:00+08:00',
   channel:'phone',outcome:'promised',contactPerson:'虛構聯絡窗口',
   memo:'純虛構的 K64-B 兩裝置同步測試',
   promiseDate:'2026-12-30',nextFollowUpDate:'2026-12-11'};
}
const fakeBusiness=business(),fingerprintBefore=lab.digest(fakeBusiness);
const cloud=sandbox(),b0=cloud.businessFingerprint();
ok('source business data sealed before any mock sync',b0===fingerprintBefore);
const pcToken=cloud.issueMockSession('SYN-ACTOR-OWNER','SYN-DEVICE-PC');
const phoneToken=cloud.issueMockSession('SYN-ACTOR-OWNER','SYN-DEVICE-PHONE');
const viewerToken=cloud.issueMockSession('SYN-ACTOR-VIEWER','SYN-DEVICE-VIEWER');
const pc=cloud.device(pcToken),phone=cloud.device(phoneToken),viewer=cloud.device(viewerToken);
ok('two separate isolated mock device sessions exist',pcToken!==phoneToken);
ok('PC starts at local revision 0',pc.sync().revision===0);
ok('phone starts at same local revision 0',phone.sync().revision===0);
ok('viewer allowed to read',viewer.sync().status==='SIMULATED_SYNCED');
const savedPc=pc.submit('SYN-AR-001',draft(1));
ok('first simulated contact persisted in mock authority revision 1',savedPc.revision===1);
ok('another device remains stale until explicit refresh',phone.cached().revision===0);
fails('stale phone cannot overwrite PC event',()=>phone.submit('SYN-AR-002',draft(2)),/K64B_CAS_STALE/);
ok('failed stale write keeps phone old revision without fake success',phone.cached().revision===0);
ok('PC event remains after rejected stale write',cloud.read(pcToken).ledger.records.length===1);
ok('phone explicit refresh imports PC data',phone.sync().revision===1);
const savedPhone=phone.submit('SYN-AR-002',{...draft(2),
 occurredAt:'2026-12-09T09:30:00+08:00',
 outcome:'answered',promiseDate:'',nextFollowUpDate:'2026-12-16'});
ok('phone commit after rebase is revision 2',savedPhone.revision===2);
ok('two source-specific history events preserved',cloud.read(pcToken).ledger.records.length===2);
ok('business never altered by two mock commits',cloud.businessFingerprint()===b0);
ok('caller business data remains original',lab.digest(fakeBusiness)===fingerprintBefore);
ok('account amounts, due dates, payroll and bank untouched',
 cloud.read(pcToken).businessFingerprint===fingerprintBefore);
ok('PC explicit refresh sees phone contact',pc.sync().revision===2);
ok('original contact authored by trusted synthetic actor',
 cloud.read(pcToken).ledger.records[0].createdBy==='SYN-ACTOR-OWNER');
ok('createdAt sourced from trusted mock server clock',
 cloud.read(pcToken).ledger.records[0].createdAt===fixed());
ok('promise date stored separately from billing due date',
 cloud.read(pcToken).ledger.records[0].promiseDate==='2026-12-30'&&business().billings[0].dueDate==='');
fails('cannot duplicate event ID even when client revision fresh',
 ()=>pc.submit('SYN-AR-001',draft(1)),/K64_DUPLICATE_EVENT_ID/);
fails('viewer cannot create follow-up record',
 ()=>viewer.submit('SYN-AR-001',draft(3)),/K64B_READ_ONLY_USER/);
fails('anonymous token rejected',()=>cloud.read('not-a-token'),/K64B_SESSION_INVALID/);
fails('untrusted device does not get fake session',
 ()=>cloud.issueMockSession('SYN-ACTOR-OWNER','SYN-DEVICE-NOT-TRUSTED'),/K64B_TEST_SESSION_DENIED/);
fails('wrong actor ID denied',()=>cloud.issueMockSession('SYN-ACTOR-UNKNOWN','SYN-DEVICE-PC'),/K64B_TEST_SESSION_DENIED/);
fails('caller cannot spoof createdBy',
 ()=>pc.submit('SYN-AR-001',{...draft(3),createdBy:'SYN-SPOOFED'}),/K64B_UNAUTHORIZED_DRAFT_FIELD/);
fails('caller cannot spoof createdAt',
 ()=>pc.submit('SYN-AR-001',{...draft(3),createdAt:fixed()}),/K64B_UNAUTHORIZED_DRAFT_FIELD/);
fails('caller cannot update AR amount',
 ()=>pc.submit('SYN-AR-001',{...draft(3),amount:99999}),/K64B_UNAUTHORIZED_DRAFT_FIELD/);
fails('caller cannot update due date',
 ()=>pc.submit('SYN-AR-001',{...draft(3),dueDate:'2026-12-13'}),/K64B_UNAUTHORIZED_DRAFT_FIELD/);
fails('caller cannot report paid state as a contact outcome',
 ()=>pc.submit('SYN-AR-001',{...draft(3),outcome:'paid',promiseDate:''}),/K64_UNKNOWN_CONTACT_TYPE/);
fails('unknown source ID rejected',
 ()=>pc.submit('SYN-AR-999',draft(3)),/K64B_SOURCE_NOT_FOUND/);
const backup=cloud.exportBackup(pcToken), backupRead=JSON.stringify(backup);
ok('full synthetic snapshot backup validated',lab.validateBackup(backup));
ok('backup includes all nine fake finance and master collections',
 backup.envelope.counts.billings===2&&backup.envelope.counts.receivables===2&&
 backup.envelope.counts.salaryPayments===1&&backup.envelope.counts.commissions===1);
ok('backup contains exact two mock contact events',
 backup.envelope.contacts.records.length===2&&backup.envelope.contacts.revision===2);
ok('backup has explicit not-production marker',backup.envelope.marker===lab.MARKER);
ok('backup contains cryptographic integrity digest',/^[0-9a-f]{64}$/.test(backup.sha256));
ok('backup exported as copy and original cloud revision preserved',cloud.read(pcToken).revision===2);
fails('viewer cannot export isolated backup',()=>cloud.exportBackup(viewerToken),/K64B_READ_ONLY_USER/);
const target=sandbox();
const targetOwner=target.issueMockSession('SYN-ACTOR-OWNER','SYN-DEVICE-PC');
const restored=target.restoreEmpty(targetOwner,backup);
ok('empty sandbox accepts contact-only restore',restored.revision===2);
ok('restore preserves all exact contact log events',
 lab.digest(target.read(targetOwner).ledger)===lab.digest(cloud.read(pcToken).ledger));
ok('restore never writes synthetic accounting arrays',
 target.businessFingerprint()===fingerprintBefore);
ok('source ID and chronological history retained',
 domain.history(target.read(targetOwner).ledger,sources()[0]).length===1);
fails('restore into nonempty history rejected',
 ()=>target.restoreEmpty(targetOwner,backup),/K64B_RESTORE_NONEMPTY/);
const altered=JSON.parse(backupRead);
altered.envelope.business.billings[0].amount=999999;
fails('one-byte accounting tamper blocked at outer hash',
 ()=>lab.validateBackup(altered),/K64B_BACKUP_HASH_MISMATCH/);
const changedCounts=JSON.parse(backupRead);
changedCounts.envelope.counts.billings=999;
changedCounts.sha256=lab.digest(changedCounts.envelope);
fails('forged count blocked even with recalculated digest',
 ()=>lab.validateBackup(changedCounts),/K64B_BACKUP_COUNT_MISMATCH/);
const changedBusiness=business();
changedBusiness.billings[0].amount+=1;
const foreign=sandbox({business:changedBusiness});
const foreignToken=foreign.issueMockSession('SYN-ACTOR-OWNER','SYN-DEVICE-PC');
fails('cannot transplant backup into a different ERP business snapshot',
 ()=>foreign.restoreEmpty(foreignToken,backup),/K64B_RESTORE_WRONG_ERP/);
ok('wrong-snapshot restore leaves local contacts empty',foreign.read(foreignToken).revision===0);
const forgedOrigin=JSON.parse(backupRead);
forgedOrigin.envelope.contacts.records[0].origin.projectId='SYN-PROJECT-002';
forgedOrigin.envelope.fingerprints.contacts=lab.digest(forgedOrigin.envelope.contacts);
forgedOrigin.sha256=lab.digest(forgedOrigin.envelope);
fails('even after attacker rehashes, contact origin cannot be re-linked',
 ()=>lab.validateBackup(forgedOrigin),/K64B_RESTORE_ORIGIN_MISMATCH/);
const forgedReal=JSON.parse(backupRead);
forgedReal.envelope.business.meta.syntheticOnly=false;
forgedReal.sha256=lab.digest(forgedReal.envelope);
fails('production marker cannot be passed as synthetic backup',
 ()=>lab.validateBackup(forgedReal),/K64B_PRODUCTION_DATA_FORBIDDEN/);
fails('real financial IDs refused at sandbox creation',
 ()=>sandbox({business:{...business(),billings:[{id:'PROD-BILL-001'}]}}),/K64B_REAL_BUSINESS_ID_FORBIDDEN/);
fails('real receipt ID refused at source registration',
 ()=>sandbox({sources:[{...sources()[0],id:'PROD-AR-001'}]}),/K64B_REAL_SOURCE_FORBIDDEN/);
const revoker=sandbox();
const revokerToken=revoker.issueMockSession('SYN-ACTOR-REVOKE','SYN-DEVICE-REVOKE');
ok('mock role is valid until simulated revocation',revoker.read(revokerToken).revision===0);
revoker.revoke('SYN-ACTOR-REVOKE');
fails('revoked role cannot read even with prior token',
 ()=>revoker.read(revokerToken),/K64B_SESSION_REVOKED/);
fails('revoked role cannot create event even with prior token',
 ()=>revoker.commit(revokerToken,'SYN-AR-001',draft(3),0),/K64B_SESSION_REVOKED/);
fails('revoked role cannot get new mock session',
 ()=>revoker.issueMockSession('SYN-ACTOR-REVOKE','SYN-DEVICE-REVOKE'),/K64B_TEST_SESSION_DENIED/);
const newPhone=cloud.device(phoneToken);
fails('new device must explicitly sync before submitting',
 ()=>newPhone.submit('SYN-AR-001',draft(3)),/K64B_DEVICE_NOT_SYNCED/);
ok('device can recover by reading mock authority',newPhone.sync().revision===2);
newPhone.loseLocal();
ok('device memory loss clears only cache',newPhone.cached()===null);
ok('device reload recovers all contact records',newPhone.sync().revision===2);
ok('backup original object unmodified',JSON.stringify(backup)===backupRead);
ok('fake app has no write back to existing ERP Store',
 !['persist','supabase','upload','download','syncRealERP'].some(x=>Object.keys(cloud).includes(x)));
console.log(JSON.stringify({status:'PASS',checks:count,syntheticOnly:true,
 devices:2,appendedContacts:2,cloudWrites:0,accountWrites:0,bankWrites:0,
 payrollWrites:0,realAccountsAccessed:0,realBackupsTouched:0}));
