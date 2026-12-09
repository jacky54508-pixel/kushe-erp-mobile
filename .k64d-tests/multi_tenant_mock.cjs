'use strict';
/* K64-D in-memory security model, NOT PostgreSQL, Supabase or real RLS.
 * Fail-closed semantic simulation only. No network, storage or ERP readers.
 */
const crypto=require('node:crypto');
const ledgerApi=require('../assets/js/collection-contact-k64.js');
const {canonical,digest}=require('../.k64b-tests/isolated_cas_adapter.cjs');
const synthetic=s=>typeof s==='string'&&/^SYN-[A-Z0-9_-]{3,120}$/.test(s);
const checked=(ok,message)=>{if(!ok)throw Error(message)};
const copy=v=>JSON.parse(canonical(v));
function createMockServer({accounts,principals,clock}){
 checked(typeof clock==='function','K64D_CLOCK_REQUIRED');
 checked(Array.isArray(accounts)&&accounts.length>0&&
   Array.isArray(principals)&&principals.length>0,'K64D_SETUP_REQUIRED');
 const rows=new Map(),people=new Map(),sessions=new Map();
 for(const entry of accounts){
   checked(entry&&synthetic(entry.owner)&&!rows.has(entry.owner)&&
     Array.isArray(entry.sources)&&entry.sources.length,
     'K64D_ACCOUNT_INVALID');
   const ids=new Set();
   const sources=entry.sources.map(s=>{
     const origin=ledgerApi.origin(s);
     for(const v of Object.values(origin))checked(synthetic(v),'K64D_ONLY_SYNTHETIC_ORIGINS');
     checked(!ids.has(origin.receivableId),'K64D_DUPLICATE_ORIGINAL');
     ids.add(origin.receivableId);
     return copy(s);
   });
   rows.set(entry.owner,{sources,ledger:ledgerApi.empty(),idempotency:new Map()});
 }
 for(const actor of principals){
   checked(actor&&synthetic(actor.id)&&synthetic(actor.owner)&&
     rows.has(actor.owner)&&!people.has(actor.id)&&
     ['editor','viewer'].includes(actor.role)&&
     Array.isArray(actor.devices)&&actor.devices.length>0&&
     actor.devices.every(synthetic),'K64D_ACTOR_INVALID');
   people.set(actor.id,{id:actor.id,owner:actor.owner,role:actor.role,
     devices:new Set(actor.devices),active:true});
 }
 const locate=(token,requestedOwner,mode)=>{
   const session=sessions.get(token);
   checked(session,'K64D_NOT_AUTHENTICATED');
   const person=people.get(session.actorId);
   checked(person&&person.active,'K64D_SESSION_REVOKED');
   checked(person.devices.has(session.device),'K64D_DEVICE_REVOKED');
   checked(person.owner===requestedOwner,'K64D_CROSS_TENANT_DENIED');
   if(mode==='write')checked(person.role==='editor','K64D_VIEWER_WRITE_DENIED');
   return person;
 };
 const register=(actorId,device)=>{
   const person=people.get(actorId);
   checked(person&&person.active&&person.devices.has(device),
     'K64D_SESSION_CREATION_DENIED');
   const token='SYN-TOKEN-'+crypto.randomBytes(18).toString('hex');
   sessions.set(token,{actorId,device});
   return token;
 };
 const state=(token,owner)=>{
   locate(token,owner,'read');
   const row=rows.get(owner);
   return {owner,revision:row.ledger.revision,ledger:copy(row.ledger),
     fingerprint:digest(row.ledger)};
 };
 function submit(token,owner,sourceId,payload,expectedRevision){
   const actor=locate(token,owner,'write');
   checked(synthetic(sourceId),'K64D_SOURCE_ID_INVALID');
   checked(payload&&typeof payload==='object'&&!Array.isArray(payload),
     'K64D_DRAFT_INVALID');
   const keys=['id','occurredAt','channel','outcome','contactPerson','memo',
     'promiseDate','nextFollowUpDate'];
   checked(Object.keys(payload).every(k=>keys.includes(k)),
     'K64D_FORBIDDEN_CLIENT_FIELD');
   const row=rows.get(owner);
   const source=row.sources.find(s=>s.id===sourceId);
   checked(source,'K64D_ORIGINAL_NOT_OWNED');
   checked(['本期未收','本期部分收款'].includes(source.status),
     'K64D_ORIGINAL_NOT_ELIGIBLE');
   const eventId=payload.id;
   checked(typeof eventId==='string'&&/^k64-[a-zA-Z0-9_-]{12,80}$/.test(eventId),
     'K64D_INVALID_EVENT');
   const signature=digest({owner,sourceId,payload});
   // Idempotent replay succeeds only for same authenticated owner and bytes.
   const prior=row.idempotency.get(eventId);
   if(prior){
     checked(prior.signature===signature,'K64D_IDEMPOTENCY_PAYLOAD_MISMATCH');
     return {...prior.result,replayed:true};
   }
   checked(expectedRevision===row.ledger.revision,'K64D_CAS_CONFLICT');
   const now=clock();
   checked(typeof now==='string'&&now.endsWith('+08:00'),
     'K64D_UNTRUSTED_SERVER_TIME');
   // Identity and created timestamp can only originate at mock authority.
   const trusted={...copy(payload),createdBy:actor.id,createdAt:now};
   const next=ledgerApi.append(row.ledger,trusted,source,{
     expectedRevision:row.ledger.revision,today:now.slice(0,10)});
   const result={owner,revision:next.revision,sequence:next.revision,
     eventId,fingerprint:digest(next)};
   row.ledger=copy(next);
   row.idempotency.set(eventId,{signature,result});
   return {...result,replayed:false};
 }
 const revoke=actorId=>{
   const actor=people.get(actorId);
   checked(actor,'K64D_UNKNOWN_ACTOR');
   actor.active=false;
 };
 function mockDevice(token,owner){
   let base=null;
   return Object.freeze({
     refresh(){base=state(token,owner);return {revision:base.revision,status:'SYNTHETIC_SYNCED'};},
     submit(sourceId,payload){
       checked(base,'K64D_DEVICE_NOT_SYNCED');
       const result=submit(token,owner,sourceId,payload,base.revision);
       base=state(token,owner);
       return result;
     },
     cache(){return base?copy(base):null;}
   });
 }
 return Object.freeze({register,state,submit,mockDevice,revoke});
}
module.exports=Object.freeze({createMockServer});
