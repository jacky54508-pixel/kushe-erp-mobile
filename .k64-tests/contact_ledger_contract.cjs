'use strict';
const assert=require('node:assert/strict');
const k64=require('../assets/js/collection-contact-k64.js');
let checks=0;
function ok(label,condition){assert.ok(Boolean(condition),label);checks++;}
function rejects(label,fn,error){assert.throws(fn,error);checks++;}
const source={id:'SYN-AR-001',billingId:'SYN-B-001',customerId:'SYN-C-001',
  projectId:'SYN-P-001',sourceNo:'SYN-20261209-001',status:'本期未收',issues:[]};
const source2={id:'SYN-AR-002',billingId:'SYN-B-002',customerId:'SYN-C-002',
  projectId:'SYN-P-002',sourceNo:'SYN-20261209-002',status:'本期部分收款',issues:[]};
const originalSource=JSON.stringify(source);
const baseline=k64.empty(),baselineCopy=JSON.stringify(baseline);
function draft(id='k64-syntheticevent000001'){
 return {id,occurredAt:'2026-12-09T08:15:00+08:00',
  createdAt:'2026-12-09T08:17:00+08:00',createdBy:'SYN-OPERATOR-001',
  channel:'phone',outcome:'promised',contactPerson:'虛構建商窗口甲',
  memo:'此為隔離虛構資料，不代表已聯絡任何真實建商。',
  promiseDate:'2026-12-30',nextFollowUpDate:'2026-12-12'};
}
function append(ledger,d,s=source,revision=ledger.revision){
 return k64.append(ledger,d,s,{expectedRevision:revision,today:'2026-12-09'});
}
ok('initial ledger revision empty',baseline.revision===0&&baseline.records.length===0);
ok('schema version stable',baseline.schema===k64.SCHEMA);
ok('source original keys intact',k64.origin(source).receivableId===source.id);
const first=append(baseline,draft());
ok('new record only in returned ledger',first.revision===1&&first.records.length===1);
ok('prior ledger absolutely immutable',JSON.stringify(baseline)===baselineCopy);
ok('real/source input untouched',JSON.stringify(source)===originalSource);
ok('record has exact original ids',first.records[0].origin.billingId===source.billingId&&
  first.records[0].origin.projectId===source.projectId);
ok('promise date is stored separately',first.records[0].promiseDate==='2026-12-30');
ok('no bank, received, bill amount, invoice fields in record',
  !['amount','dueDate','bank','received','invoiceNo'].some(key=>key in first.records[0]));
ok('standalone append-only ledger validates',k64.validateLedger(first)===true);
const second=append(first,{
 ...draft('k64-syntheticevent000002'),occurredAt:'2026-12-09T09:15:00+08:00',
 createdAt:'2026-12-09T09:16:00+08:00',channel:'line',outcome:'answered',
 promiseDate:'',nextFollowUpDate:'2026-12-15'
});
ok('second event is append only, old preserved',
 second.revision===2&&second.records[0].id===first.records[0].id);
ok('first response remains original',first.revision===1&&first.records.length===1);
ok('history returns newest first',k64.history(second,source)[0].id==='k64-syntheticevent000002');
ok('history does not show another invoice',k64.history(second,source2).length===0);
const history=k64.history(second,source);history[0].memo='tampering';
ok('history is returned as clone',second.records[1].memo!==history[0].memo);
ok('follow-up from latest actual contact only',
 k64.nextFollowUps(second,[source],'2026-12-09')[0].nextFollowUpDate==='2026-12-15');
ok('future follow-up classified upcoming',
 k64.nextFollowUps(second,[source],'2026-12-09')[0].bucket==='future');
ok('today follow-up classified today',
 k64.nextFollowUps(second,[source],'2026-12-15')[0].bucket==='today');
ok('past follow-up classified past',
 k64.nextFollowUps(second,[source],'2026-12-16')[0].bucket==='past');
ok('unlogged source never called uncontacted',k64.nextFollowUps(first,[source2],'2026-12-09').length===0);
rejects('stale version cannot overwrite',()=>append(first,draft('k64-anotherevent0000001'),source,0),/STALE/);
rejects('duplicate event rejected',()=>append(first,draft()),/DUPLICATE/);
rejects('source missing ID rejected',()=>append(baseline,draft(),{...source,id:''}),/INVALID_ID/);
rejects('unverified K57 source rejected',()=>append(baseline,draft(),{...source,status:'待核對'}),/UNVERIFIED/);
rejects('source financial issues rejected',()=>append(baseline,draft(),{...source,issues:['bank']}),/UNVERIFIED/);
rejects('wrong source status blocked',()=>append(baseline,draft(),{...source,status:'違約'}),/UNKNOWN_RECEIVABLE/);
rejects('bank posting attempt rejected',()=>append(baseline,{...draft(),received:900}),/UNAUTHORIZED_FIELD/);
rejects('invoice mutation attempt rejected',()=>append(baseline,{...draft(),invoiceNo:'SYN001'}),/UNAUTHORIZED_FIELD/);
rejects('original due date mutation attempt rejected',()=>append(baseline,{...draft(),dueDate:'2026-12-20'}),/UNAUTHORIZED_FIELD/);
rejects('unrecognized field rejected',()=>append(baseline,{...draft(),customField:'x'}),/UNAUTHORIZED_FIELD/);
rejects('unknown channel rejected',()=>append(baseline,{...draft(),channel:'telepathy'}),/UNKNOWN_CONTACT/);
rejects('unknown result rejected',()=>append(baseline,{...draft(),outcome:'paid'}),/UNKNOWN_CONTACT/);
rejects('promise needs date',()=>append(baseline,{...draft(),promiseDate:''}),/PROMISE_DATE/);
rejects('promise date only when promised',()=>append(baseline,{...draft(),outcome:'answered'}),/PROMISE_REQUIRES/);
rejects('promise in past blocked',()=>append(baseline,{...draft(),promiseDate:'2026-12-01'}),/PROMISE_BEFORE/);
rejects('follow-up before contact blocked',()=>append(baseline,{...draft(),nextFollowUpDate:'2026-12-08'}),/FOLLOWUP_BEFORE/);
rejects('cannot record future contact',()=>append(baseline,{...draft(),occurredAt:'2026-12-10T08:15:00+08:00'}),/FUTURE_CONTACT/);
rejects('Taipei timezone must be explicit',()=>append(baseline,{...draft(),occurredAt:'2026-12-09T00:15:00Z'}),/TAIPEI_OFFSET/);
rejects('date leap invalid',()=>append(baseline,{...draft(),promiseDate:'2026-02-30'}),/INVALID_DATE/);
rejects('timestamp invalid',()=>append(baseline,{...draft(),occurredAt:'2026-12-09T99:99:00+08:00'}),/INVALID_TIMESTAMP/);
rejects('untrusted contact name cannot be empty',()=>append(baseline,{...draft(),contactPerson:'  '}),/REQUIRED_FIELD/);
rejects('id format must be long random token',()=>append(baseline,{...draft(),id:'k64-short'}),/INVALID_EVENT_ID/);
rejects('origin id stored must be valid',()=>k64.origin({...source,projectId:'<script>'}),/INVALID_ID/);
rejects('duplicate ARs in reminder source cannot be silently merged',
 ()=>k64.nextFollowUps(second,[source,{...source}], '2026-12-09'),/DUPLICATE_SOURCE/);
rejects('changed original customer must fail closed',
 ()=>k64.nextFollowUps(first,[{...source,customerId:'SYN-C-999'}],'2026-12-09'),/ORIGIN_MISMATCH/);
rejects('corrupted ledger count invalid',()=>k64.validateLedger({...first,revision:2}),/INVALID_LEDGER/);
rejects('forged financial field in old record rejected',
 ()=>k64.validateLedger({...first,records:[{...first.records[0],amount:273000}]}),/INVALID_CONTACT_SOURCE/);
rejects('forged saved promise without status rejected',
 ()=>k64.validateLedger({...first,records:[{...first.records[0],outcome:'answered'}]}),/INVALID_FOLLOWUP/);
rejects('forged saved origin cannot be ambiguous',
 ()=>k64.validateLedger({...first,records:[{...first.records[0],origin:{...first.records[0].origin,extra:'x'}}]}),/INVALID_CONTACT_SOURCE/);
rejects('duplicate saved event id rejected',
 ()=>k64.validateLedger({...second,records:[second.records[0],{...second.records[1],id:second.records[0].id}]}),/BAD_OR_DUPLICATE/);
ok('no production ERP adapters exported',
 Object.keys(k64).every(x=>!['save','persist','sync','cloud','update','delete'].includes(x)));
ok('all operations remain independent from real finance source',JSON.stringify(source)===originalSource);
console.log(JSON.stringify({status:'PASS',checks,source:'fictional synthetic-only',
 productionWrites:0,cloudWrites:0,bankWrites:0,invoiceWrites:0,contactWrites:0}));
