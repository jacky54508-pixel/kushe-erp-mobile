'use strict';
// Independent in-memory records. Exercise the actual read-only projections and
// keep one valid overdue item in every batch so dropping all rows cannot pass.
const assert = require('node:assert/strict');
const calendar = require('../assets/js/payment-calendar-k50.js');
const reality = require('../assets/js/payment-reality-k57.js');
const day = require('../assets/js/payment-day-k58.js');
const coverage = require('../assets/js/payment-coverage-k59.js');
const compact = require('../assets/js/payment-compact-k592.js');
const review = require('../assets/js/payment-review-k62.js');
const priority = require('../assets/js/payment-priority-k63.js');
const today = '2026-12-18';
function fixture(){
  const db = {customers:[{id:'C',name:'Synthetic'}],projects:[{id:'P',customer:'C',name:'Demo'}],
    billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[]};
  function add(id,amount=250){
    const ar = {id,sourceNo:'SYN-'+id,billingId:'B-'+id,customer:'C',project:'P',
      date:'2026-12-01',dueDate:'2026-12-10',amount,received:0,retention:0,retentionReceived:0};
    db.receivables.push(ar);
    db.billings.push({id:ar.billingId,receivableId:id,customer:'C',project:'P',date:ar.date,number:ar.sourceNo});
    return ar;
  }
  function credit(ar,{held=false,amount=75,fee=0,feePayer='company',net=amount,txId}={}){
    const id = 'SYN-R'+db.bankTransactions.length;
    const receipt = {id,receivableId:ar.id,amount,fee,feePayer,netAmount:net,bankTransactionId:txId||'T-'+id};
    const tx = {id:receipt.bankTransactionId,sourceId:id,sourceType:held?'retention_receipt':'receivable_receipt',
      receivableId:ar.id,direction:'in',amount:net,actualCredit:net};
    if(held){
      ar.retention=175; ar.retentionReceived+=amount;
      db.retentionReceipts.push(receipt);
    }else{
      ar.received+=amount;
      db.receipts.push(receipt);
    }
    db.bankTransactions.push(tx);
    return {receipt,tx};
  }
  add('control',17);
  return {db,add,credit,a:add('A')};
}

function project(db){
  const input=structuredClone(db);
  const rows=reality.project(db,calendar,{today});
  const original=structuredClone(rows);
  const dated=day.summarize(rows), classified=coverage.summarize(rows);
  const kpi=compact.summarize(dated,classified,today);
  const tasks=review.summarize(dated,classified,rows,today);
  const list=priority.summarize(tasks);
  assert.deepEqual(db,input);
  assert.deepEqual(rows,original);
  return {rows,dated,classified,kpi,tasks,list};
}

function reject(name,setup){
  const f=fixture();
  setup(f);
  const {rows,dated,classified,kpi,tasks,list}=project(f.db);
  const bad=f.db.receivables.filter(x=>x.id!=='control');
  for(const {id} of bad){
    const row=rows.find(x=>x.id===id);
    assert.equal(row.status,'待核對',name);
    assert.ok(row.issues.length&&!row.actualOverdue,name);
    assert.equal(row.bankVerifiedCount,0,name);
    assert.equal(row.bankCredit,0,name);
    assert.equal(row.retentionCredit,0,name);
    assert.ok(![row.bankStatus,row.retentionBankStatus].includes('銀行已核對'),name);
  }
  assert.deepEqual(dated.groups.flatMap(g=>g.records.map(r=>r.id)),['control'],name);
  assert.deepEqual(dated.review.map(r=>r.id).sort(),bad.map(r=>r.id).sort(),name);
  assert.equal(classified.review,bad.length,name);
  assert.equal(kpi.review,bad.length,name);
  assert.equal(kpi.month,1700,name);
  assert.equal(kpi.overdue,1700,name);
  assert.deepEqual(tasks.lists.review.map(r=>r.sourceNo).sort(),bad.map(r=>r.sourceNo).sort(),name);
  assert.ok(tasks.lists.review.every(r=>r.reviewState==='unknown'&&!('amountCents' in r)),name);
  assert.equal(tasks.totals.review,0,name);
  assert.deepEqual(tasks.retention.items,[],name);
  assert.equal(list.counts.review,bad.length,name);
  assert.equal(list.totals.review,null,name);
  assert.equal(list.totalKnown,1700,name);
}

reject('reused transaction ID across two ARs',({a,add,credit})=>{
  credit(a,{txId:'shared'}); credit(add('B'),{txId:'shared'});
});
reject('reused transaction ID across current and retention',({a,credit})=>{
  credit(a,{txId:'shared'}); credit(a,{held:true,txId:'shared'});
});
reject('two receipts claim one bank row',({db,a,add,credit})=>{
  credit(a,{txId:'shared'}); credit(add('B'),{txId:'shared'}); db.bankTransactions.pop();
});
reject('implicit bank links share a duplicate transaction ID',({a,add,credit})=>{
  for(const ar of [a,add('B')])delete credit(ar,{txId:'shared'}).receipt.bankTransactionId;
});
reject('net agrees with bank but not gross',({a,credit})=>credit(a,{net:50}));
reject('company fee not deducted',({a,credit})=>credit(a,{fee:3}));
reject('counterparty fee charged twice',({a,credit})=>credit(a,{fee:3,feePayer:'counterparty',net:72}));
reject('conflicting bank amount fields',({a,credit})=>{credit(a).tx.actualCredit=74.99;});
reject('ambiguous fee responsibility',({a,credit})=>credit(a,{fee:3,feePayer:''}));
reject('one cent off retention net',({a,credit})=>credit(a,{held:true,fee:1,net:74.01}));
reject('retention paid with no source',({a})=>{a.retention=100; a.retentionReceived=50;});
reject('retention receipt too small on settled AR',({a,credit})=>{
  credit(a,{amount:a.amount}); credit(a,{held:true}); a.retentionReceived=90;
});
reject('retention legacy counted twice',({a,credit})=>{
  credit(a,{held:true}); a.legacyRetentionReceived=75;
});
reject('duplicate retention receipt ID',({a,credit})=>{
  const first=credit(a,{held:true}), second=credit(a,{held:true});
  second.receipt.id=second.tx.sourceId=first.receipt.id;
});
reject('duplicate billing ID on reverse-only link',({a,db})=>{
  delete a.billingId;
  db.billings.push({...db.billings[1],number:'SYN-DUP',receivableId:'absent'});
});
reject('reverse link has no billing ID',({a,db,credit})=>{
  delete a.billingId;
  delete db.billings[1].id;
  credit(a);
});

// Valid combinations must retain the original bank and outstanding amounts.
{
  const {db,a,credit}=fixture();
  delete a.billingId;
  const {receipt}=credit(a,{fee:2.35,net:72.65});
  Object.assign(receipt,{cashAmount:75,deductions:[{amount:5}],deductionAmount:5,settlementAmount:80});
  a.received=80;
  credit(a,{held:true,feePayer:'counterparty',fee:4});
  a.legacyRetentionReceived=10; a.retentionReceived=85;
  const {rows,list,tasks}=project(db),row=rows.find(r=>r.id===a.id);
  assert.deepEqual(row.issues,[]);
  assert.equal(row.bankCredit,72.65);
  assert.equal(row.retentionCredit,75);
  assert.equal(row.retentionDue,90);
  assert.equal(tasks.retention.amount,'NT$90');
  assert.equal(row.outstanding,170);
  assert.equal(list.totalKnown,18700);
  assert.equal(list.counts.review,0);
}
// Pending employee cash is held by the collector, not an incorrect net credit.
{
  const {db,a}=fixture();
  db.receipts.push({id:'SYN-HANDOVER',receivableId:a.id,amount:60,cashAmount:60,
    netAmount:0,fee:0,collectionType:'employee_cash',handoverStatus:'pending'});
  a.received=60;
  const row=project(db).rows.find(r=>r.id===a.id);
  assert.deepEqual(row.issues,[]);
  assert.equal(row.bankCredit,0);
  assert.equal(row.bankStatus,'支票／代收未入帳');
}
// Separate retention across time windows, including a settled principal
// that K59 intentionally omits from its open principal list.
{
  const {db,a,add,credit}=fixture();
  credit(a,{amount:a.amount});
  credit(a,{held:true,amount:50});
  const undated=add('no-date'),future=add('later'),released=add('done');
  delete undated.dueDate;delete db.billings[2].dueDate;
  undated.retention=45.50;
  future.dueDate=db.billings[3].dueDate='2027-02-01';
  future.retention=9.5;
  credit(released,{held:true,amount:175});
  const {tasks,classified}=project(db);
  assert.equal(classified.settled,1);
  assert.equal(tasks.retention.amount,'NT$180');
  assert.deepEqual(tasks.retention.items.map(x=>[x.sourceNo,x.closed,x.due]),
    [['SYN-A',true,12500],['SYN-no-date',false,4550],['SYN-later',false,950]]);
  assert.equal(tasks.totals.missing,25000);
  assert.equal(tasks.totals.confirmedPast,26700);
}
console.log('PASS K72 synthetic receipt integrity, conservative review and independent totals');
