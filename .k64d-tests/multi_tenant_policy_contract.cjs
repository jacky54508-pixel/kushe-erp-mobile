'use strict';
/* Only fictional source IDs. These tests model intended policy semantics;
 * PostgreSQL RLS, SQL RPC and real Supabase Auth are NOT tested here. */
const assert=require('node:assert/strict');
const {createMockServer}=require('./multi_tenant_mock.cjs');
let checks=0;
const yes=(name,value)=>{assert.ok(value,name);checks++};
const fail=(name,fn,code)=>{assert.throws(fn,code,name);checks++};
const srcA={id:'SYN-AR-0001',billingId:'SYN-BILL-0001',
 customerId:'SYN-CUSTOMER-0001',projectId:'SYN-PROJECT-0001',
 sourceNo:'SYN-SOURCE-0001',status:'本期未收',issues:[]};
const srcB={id:'SYN-AR-0002',billingId:'SYN-BILL-0002',
 customerId:'SYN-CUSTOMER-0002',projectId:'SYN-PROJECT-0002',
 sourceNo:'SYN-SOURCE-0002',status:'本期未收',issues:[]};
const ownerA='SYN-OWNER-0001',ownerB='SYN-OWNER-0002';
const accounts=[
 {owner:ownerA,sources:[srcA]},
 {owner:ownerB,sources:[srcB]}
];
const principals=[
 {id:'SYN-USER-EDITORA',owner:ownerA,role:'editor',devices:['SYN-DEVICE-A-PC','SYN-DEVICE-A-PHONE']},
 {id:'SYN-USER-VIEWERA',owner:ownerA,role:'viewer',devices:['SYN-DEVICE-A-VIEW']},
 {id:'SYN-USER-EDITORB',owner:ownerB,role:'editor',devices:['SYN-DEVICE-B-PC']},
 {id:'SYN-USER-REVOKE',owner:ownerA,role:'editor',devices:['SYN-DEVICE-A-OLD']}
];
let time='2026-12-09T10:00:00+08:00';
const server=createMockServer({accounts,principals,clock:()=>time});
const pc=server.register('SYN-USER-EDITORA','SYN-DEVICE-A-PC');
const phone=server.register('SYN-USER-EDITORA','SYN-DEVICE-A-PHONE');
const viewer=server.register('SYN-USER-VIEWERA','SYN-DEVICE-A-VIEW');
const pcB=server.register('SYN-USER-EDITORB','SYN-DEVICE-B-PC');
const revoked=server.register('SYN-USER-REVOKE','SYN-DEVICE-A-OLD');
const draft=(n=1)=>({
 id:'k64-syntheticD-event'+String(n).padStart(6,'0'),
 occurredAt:'2026-12-09T08:10:00+08:00',
 channel:'phone',outcome:'promised',contactPerson:'虛構建商窗口甲',
 memo:'僅為測試，未與真實建商聯繫。',
 promiseDate:'2026-12-30',nextFollowUpDate:'2026-12-12'
});
yes('empty tenant A revision zero',server.state(pc,ownerA).revision===0);
yes('empty tenant B revision zero',server.state(pcB,ownerB).revision===0);
fail('anonymous read denied',()=>server.state('anonymous',ownerA),/NOT_AUTHENTICATED/);
fail('anonymous write denied',()=>server.submit('anonymous',ownerA,srcA.id,draft(),0),/NOT_AUTHENTICATED/);
fail('session A cannot inspect B',()=>server.state(pc,ownerB),/CROSS_TENANT_DENIED/);
fail('session B cannot inspect A',()=>server.state(pcB,ownerA),/CROSS_TENANT_DENIED/);
fail('viewer cannot create contact',()=>server.submit(viewer,ownerA,srcA.id,draft(),0),/VIEWER_WRITE_DENIED/);
yes('viewer can read its own owner only',server.state(viewer,ownerA).ledger.records.length===0);
fail('untrusted device denied session',()=>server.register('SYN-USER-EDITORA','SYN-DEVICE-OTHER'),/SESSION_CREATION_DENIED/);
fail('fake role from unknown actor denied',()=>server.register('SYN-UNKNOWN','SYN-DEVICE-A-PC'),/SESSION_CREATION_DENIED/);
const devicePC=server.mockDevice(pc,ownerA);
const devicePhone=server.mockDevice(phone,ownerA);
yes('PC starts with explicit sync',devicePC.refresh().revision===0);
yes('phone starts with explicit sync',devicePhone.refresh().revision===0);
const first=devicePC.submit(srcA.id,draft(1));
yes('trusted PC event appends to tenant A',first.revision===1&&first.sequence===1);
yes('A author is server-side, not user input',server.state(pc,ownerA).ledger.records[0].createdBy==='SYN-USER-EDITORA');
yes('createdAt uses mock server clock',server.state(pc,ownerA).ledger.records[0].createdAt===time);
yes('tenant B remains empty',server.state(pcB,ownerB).revision===0);
yes('phone remains stale until manual refresh',devicePhone.cache().revision===0);
fail('simultaneous stale phone write blocked',()=>devicePhone.submit(srcA.id,draft(2)),/CAS_CONFLICT/);
yes('failed CAS never erases first PC event',server.state(pc,ownerA).ledger.records.length===1);
yes('failed CAS does not auto-sync phone',devicePhone.cache().revision===0);
yes('manual phone refresh works',devicePhone.refresh().revision===1);
const second=devicePhone.submit(srcA.id,{
 ...draft(2),occurredAt:'2026-12-09T09:50:00+08:00',
 outcome:'answered',promiseDate:'',nextFollowUpDate:'2026-12-15'
});
yes('second event append increments only A',second.revision===2);
yes('two events remain in order',server.state(pc,ownerA).ledger.records.map(r=>r.sequence).join(',')==='1,2');
yes('original business source is not modified',srcA.status==='本期未收'&&!Object.hasOwn(srcA,'dueDate'));
const replay=server.submit(pc,ownerA,srcA.id,draft(1),0);
yes('same event+payload replay idempotently accepted',replay.replayed===true&&replay.sequence===1);
yes('idempotent replay does not grow events',server.state(pc,ownerA).ledger.records.length===2);
fail('same event different payload rejected',()=>server.submit(pc,ownerA,srcA.id,{
 ...draft(1),memo:'改變既有證據'
},2),/IDEMPOTENCY_PAYLOAD_MISMATCH/);
fail('missing client revision rejected',()=>server.submit(pc,ownerA,srcA.id,draft(3)),/CAS_CONFLICT/);
fail('writer cannot supply createdBy',()=>server.submit(pc,ownerA,srcA.id,{
 ...draft(3),createdBy:'SYN-OWNER-0001'
},2),/FORBIDDEN_CLIENT_FIELD/);
fail('writer cannot supply server timestamp',()=>server.submit(pc,ownerA,srcA.id,{
 ...draft(3),createdAt:'2026-12-09T09:00:00+08:00'
},2),/FORBIDDEN_CLIENT_FIELD/);
fail('writer cannot alter invoice amount',()=>server.submit(pc,ownerA,srcA.id,{
 ...draft(3),amount:273000
},2),/FORBIDDEN_CLIENT_FIELD/);
fail('writer cannot change dueDate',()=>server.submit(pc,ownerA,srcA.id,{
 ...draft(3),dueDate:'2026-12-30'
},2),/FORBIDDEN_CLIENT_FIELD/);
fail('writer A cannot link tenant B receivable',()=>server.submit(pc,ownerA,srcB.id,draft(3),2),/ORIGINAL_NOT_OWNED/);
fail('writer B cannot link tenant A receivable',()=>server.submit(pcB,ownerB,srcA.id,draft(1),0),/ORIGINAL_NOT_OWNED/);
yes('tenant B can append independent event ID under its own account',
 server.submit(pcB,ownerB,srcB.id,draft(1),0).revision===1);
yes('both owners can reuse event ID without cross-leakage',
 server.state(pc,ownerA).ledger.records[0].id===server.state(pcB,ownerB).ledger.records[0].id);
yes('tenant B read contains no A contact',
 server.state(pcB,ownerB).ledger.records.length===1);
fail('A source cannot claim external owner account',
 ()=>server.submit(pc,ownerB,srcB.id,draft(3),2),/CROSS_TENANT_DENIED/);
const clone=server.state(pc,ownerA);clone.ledger.records[0].memo='我修改副本';
yes('read returns copy, not private mutable data',
 server.state(pc,ownerA).ledger.records[0].memo!=='我修改副本');
yes('viewer sees valid events without write power',
 server.state(viewer,ownerA).ledger.records.length===2);
server.revoke('SYN-USER-REVOKE');
fail('revoked prior token read fails',()=>server.state(revoked,ownerA),/SESSION_REVOKED/);
fail('revoked prior token write fails',()=>server.submit(revoked,ownerA,srcA.id,draft(3),2),/SESSION_REVOKED/);
fail('revoked principal cannot register device',()=>server.register('SYN-USER-REVOKE','SYN-DEVICE-A-OLD'),/SESSION_CREATION_DENIED/);
fail('client cannot record a paid state as an outcome',
 ()=>server.submit(pc,ownerA,srcA.id,{...draft(3),outcome:'paid',promiseDate:''},2),/K64_UNKNOWN_CONTACT_TYPE/);
fail('client promise cannot overwrite AR bank receipt',
 ()=>server.submit(pc,ownerA,srcA.id,{...draft(3),received:273000},2),/FORBIDDEN_CLIENT_FIELD/);
fail('unknown source cannot become new original',
 ()=>server.submit(pc,ownerA,'SYN-AR-NOTFOUND',draft(3),2),/ORIGINAL_NOT_OWNED/);
yes('simulator exports no direct table write or bypass functions',
 !Object.keys(server).some(k=>/table|insert|update|delete|sql|fetch|supabase|persist/i.test(k)));
yes('mock security is not represented as production pass',
 server.state(pc,ownerA).owner.startsWith('SYN-'));
console.log(JSON.stringify({status:'PASS',checks,syntheticOnly:true,
 productionSQLExecuted:0,realContactWrites:0,supabaseWrites:0,realAccountReads:0,
 tenants:2,staleConflictRejected:true,idempotencyTested:true}));
