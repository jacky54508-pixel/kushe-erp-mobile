/* K64 isolated contact-ledger domain design, synthetic-only until a separately
 * authorized Store/cloud-sync adapter has been reviewed and released.
 * NO DOM, persistence, accounts, network, Store, PDF or finance mutations.
 * All operations are pure; caller-supplied event IDs & revisions guard CAS.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.KusheContactLedgerK64=api;
})(typeof window!=='undefined'?window:null,function(){
 'use strict';
 const SCHEMA='kushe.collection-followups.v1';
 const MAX_ROWS=5000;
 const REC_KEYS=['schema','type','id','sequence','origin','occurredAt','createdAt',
   'createdBy','channel','outcome','contactPerson','memo','promiseDate','nextFollowUpDate'];
 const CHANNELS=Object.freeze(['phone','line','email','in-person','letter','other']);
 const OUTCOMES=Object.freeze(['answered','promised','no-answer','message-left','disputed','pending','other']);
 const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&
   (Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null);
 const id=(value,max=128)=>{
   if(typeof value!=='string'||!value.trim()||value.trim().length>max||
      /[<>&\u0000-\u001f\u007f]/.test(value))throw Error('K64_INVALID_ID');
   return value.trim();
 };
 const text=(value,max=1000,required=false)=>{
   if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
     throw Error('K64_INVALID_TEXT');
   const clean=value.trim();
   if(required&&!clean)throw Error('K64_REQUIRED_FIELD');
   return clean;
 };
 function date(value,allowEmpty=false){
   if(value===''&&allowEmpty)return '';
   if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('K64_INVALID_DATE');
   const dt=new Date(value+'T12:00:00Z');
   if(!Number.isFinite(dt.getTime())||dt.toISOString().slice(0,10)!==value)throw Error('K64_INVALID_DATE');
   return value;
 }
 function timestamp(value){
   if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value))
     throw Error('K64_INVALID_TIMESTAMP');
   date(value.slice(0,10));
   const ms=Date.parse(value);
   if(!Number.isFinite(ms))throw Error('K64_INVALID_TIMESTAMP');
   return value;
 }
 const immutableCopy=v=>JSON.parse(JSON.stringify(v));
 function origin(source){
   if(!plain(source))throw Error('K64_SOURCE_REQUIRED');
   if(source.status==='待核對'||(Array.isArray(source.issues)&&source.issues.length))
     throw Error('K64_UNVERIFIED_ORIGINAL');
   const o={receivableId:id(source.id),billingId:id(source.billingId),
     customerId:id(source.customerId),projectId:id(source.projectId),
     sourceNo:id(source.sourceNo||source.billingId)};
   if(!['本期未收','本期部分收款','本期已沖銷'].includes(source.status))
     throw Error('K64_UNKNOWN_RECEIVABLE_STATUS');
   return o;
 }
 const ORIGIN_KEYS=['receivableId','billingId','customerId','projectId','sourceNo'];
 function matching(a,b){return ORIGIN_KEYS.every(k=>a[k]===b[k]);}
 function empty(){return {schema:SCHEMA,revision:0,records:[]};}
 function validateLedger(ledger){
   if(!plain(ledger)||ledger.schema!==SCHEMA||
      !Number.isSafeInteger(ledger.revision)||ledger.revision<0||
      !Array.isArray(ledger.records)||ledger.records.length>MAX_ROWS||
      ledger.revision!==ledger.records.length)throw Error('K64_INVALID_LEDGER');
   const seen=new Set();
   for(const record of ledger.records){
     if(!plain(record)||record.schema!==SCHEMA||
       !/^k64-[a-zA-Z0-9_-]{12,80}$/.test(record.id)||
       seen.has(record.id))throw Error('K64_BAD_OR_DUPLICATE_EVENT');
     seen.add(record.id);
     if(record.type!=='contact'||
        Object.keys(record).length!==REC_KEYS.length||
        !REC_KEYS.every(k=>has(record,k))||
        !plain(record.origin)||Object.keys(record.origin).length!==ORIGIN_KEYS.length||
        !ORIGIN_KEYS.every(k=>typeof record.origin[k]==='string'&&record.origin[k].length>0))
       throw Error('K64_INVALID_CONTACT_SOURCE');
     if(!CHANNELS.includes(record.channel)||!OUTCOMES.includes(record.outcome)||
       !Number.isSafeInteger(record.sequence)||record.sequence<1||
       record.sequence>ledger.revision)throw Error('K64_INVALID_CONTACT');
     timestamp(record.occurredAt);
     timestamp(record.createdAt);
     if(!record.occurredAt.endsWith('+08:00')||!record.createdAt.endsWith('+08:00'))
       throw Error('K64_REQUIRE_TAIPEI_OFFSET');
     id(record.createdBy);
     text(record.contactPerson,120,true);
     text(record.memo,1200);
     date(record.promiseDate,true);
     date(record.nextFollowUpDate,true);
     if((record.outcome==='promised')!==Boolean(record.promiseDate)||
       (record.promiseDate&&record.promiseDate<record.occurredAt.slice(0,10))||
       (record.nextFollowUpDate&&record.nextFollowUpDate<record.occurredAt.slice(0,10)))
       throw Error('K64_INVALID_FOLLOWUP_DATES');
   }
   // Sequence order and append-only format must not be ambiguous.
   if(ledger.records.some((r,i)=>r.sequence!==i+1))throw Error('K64_INVALID_SEQUENCE');
   return true;
 }
 function append(ledger,draft,source,{expectedRevision,today}={}){
   validateLedger(ledger);
   if(!Number.isSafeInteger(expectedRevision)||ledger.revision!==expectedRevision)
     throw Error('K64_STALE_REVISION');
   if(ledger.records.length>=MAX_ROWS)throw Error('K64_CAPACITY_REVIEW_REQUIRED');
   const original=origin(source);
   if(!plain(draft))throw Error('K64_INVALID_DRAFT');
   // Deny fields resembling transfers, collection postings or AR modifications.
   const allowed=['id','occurredAt','createdAt','createdBy','channel','outcome',
     'contactPerson','memo','promiseDate','nextFollowUpDate'];
   if(Object.keys(draft).some(k=>!allowed.includes(k)))
     throw Error('K64_UNAUTHORIZED_FIELD');
   const eventId=id(draft.id,84);
   if(!/^k64-[a-zA-Z0-9_-]{12,80}$/.test(eventId))
     throw Error('K64_INVALID_EVENT_ID');
   if(ledger.records.some(x=>x.id===eventId))throw Error('K64_DUPLICATE_EVENT_ID');
   const occurredAt=timestamp(draft.occurredAt);
   const createdAt=timestamp(draft.createdAt);
   const todayDate=date(today);
   const localDay=occurredAt.slice(0,10);
   if(localDay>todayDate)throw Error('K64_FUTURE_CONTACT_NOT_ALLOWED');
   // The timestamp provided must be within the supplied local +08:00 day.
   if(!occurredAt.endsWith('+08:00')||!createdAt.endsWith('+08:00'))
     throw Error('K64_REQUIRE_TAIPEI_OFFSET');
   const channel=text(draft.channel,30,true);
   const outcome=text(draft.outcome,30,true);
   if(!CHANNELS.includes(channel)||!OUTCOMES.includes(outcome))
     throw Error('K64_UNKNOWN_CONTACT_TYPE');
   const contactPerson=text(draft.contactPerson,120,true);
   const memo=text(draft.memo||'',1200);
   const promiseDate=date(draft.promiseDate||'',true);
   const nextFollowUpDate=date(draft.nextFollowUpDate||'',true);
   if(outcome==='promised'&&!promiseDate)
     throw Error('K64_PROMISE_DATE_REQUIRED');
   if(outcome!=='promised'&&promiseDate)
     throw Error('K64_PROMISE_REQUIRES_PROMISED_OUTCOME');
   if(promiseDate&&promiseDate<localDay)
     throw Error('K64_PROMISE_BEFORE_CONTACT');
   if(nextFollowUpDate&&nextFollowUpDate<localDay)
     throw Error('K64_FOLLOWUP_BEFORE_CONTACT');
   const rec={schema:SCHEMA,type:'contact',id:eventId,sequence:ledger.revision+1,
     origin:original,occurredAt,createdAt,createdBy:id(draft.createdBy),
     channel,outcome,contactPerson,memo,promiseDate,nextFollowUpDate};
   const result={schema:SCHEMA,revision:ledger.revision+1,
     records:[...ledger.records,rec]};
   // Caller is required to atomically persist this new value with CAS in a future,
   // separately approved integration. These functions perform no I/O.
   validateLedger(result);
   return immutableCopy(result);
 }
 function history(ledger,source){
   validateLedger(ledger);
   const match=origin(source);
   return ledger.records.filter(r=>matching(r.origin,match))
     .sort((a,b)=>b.occurredAt.localeCompare(a.occurredAt)||
       b.sequence-a.sequence)
     .map(r=>immutableCopy(r));
 }
 function nextFollowUps(ledger,sources,today){
   validateLedger(ledger);
   date(today);
   if(!Array.isArray(sources))throw Error('K64_SOURCE_LIST_REQUIRED');
   const bySource=new Map();
   for(const s of sources){
     const o=origin(s);
     if(bySource.has(o.receivableId))throw Error('K64_DUPLICATE_SOURCE');
     bySource.set(o.receivableId,o);
   }
   const items=[];
   for(const [receivableId,o] of bySource){
     const logs=ledger.records.filter(r=>r.origin.receivableId===receivableId);
     // Never allow another project's record to masquerade as this invoice.
     if(logs.some(r=>!matching(r.origin,o)))throw Error('K64_ORIGIN_MISMATCH');
     // Follow-up reminder comes only from the latest actual contact event.
     const last=logs.sort((a,b)=>b.occurredAt.localeCompare(a.occurredAt)||
       b.sequence-a.sequence)[0];
     if(!last||!last.nextFollowUpDate)continue;
     items.push({receivableId,sourceNo:o.sourceNo,
       nextFollowUpDate:last.nextFollowUpDate,
       bucket:last.nextFollowUpDate<today?'past':last.nextFollowUpDate===today?'today':'future',
       sourceEventId:last.id,channel:last.channel});
   }
   return items.sort((a,b)=>a.nextFollowUpDate.localeCompare(b.nextFollowUpDate)||
     a.sourceNo.localeCompare(b.sourceNo,'zh-Hant'));
 }
 return Object.freeze({SCHEMA,CHANNELS,OUTCOMES,empty,origin,validateLedger,
   append,history,nextFollowUps});
});