'use strict';
// Synthetic ledgers only. Use the production source and task classifiers.
const assert=require('node:assert/strict');
const api=name=>require('../assets/js/'+name+'.js');
const calendar=api('payment-calendar-k50'),reality=api('payment-reality-k57');
const day=api('payment-day-k58'),coverage=api('payment-coverage-k59');
const review=api('payment-review-k62'),source=api('collection-source-k77');
const today='2026-12-19';
function fixture(){
  const db={customers:[],projects:[],receivables:[],billings:[],
    bankTransactions:[],receipts:[],retentionReceipts:[]};
  for(const key of ['a','b','c']){
    const ref={customer:'c'+key,project:'p'+key,date:'2026-11-01'};
    // Same names, same visible number, three separate pairs of keys.
    db.customers.push({id:ref.customer,name:'虛構同名客戶'});
    db.projects.push({id:ref.project,customer:ref.customer,name:'虛構同名工程'});
    db.receivables.push({...ref,id:key,billingId:'b'+key,sourceNo:'SYN-01',
      amount:1000,received:0,retention:0,retentionReceived:0});
    db.billings.push({...ref,id:'b'+key,receivableId:key,number:'SYN-01',lines:[{item:'工作'+key}]});
  }
  Object.assign(db.receivables[0],{dueDate:'2026-12-18',received:210,retention:150,retentionReceived:50});
  Object.assign(db.receivables[2],{dueDate:'2026-12-21'});
  for(const [kind,amt] of [['receipts',200],['retentionReceipts',50]]){
    const r={id:'r'+kind,billingId:'ba',receivableId:'a',fee:0,netAmount:amt,
      date:'2026-11-30',bankTransactionId:'t'+kind,amount:amt};
    if(kind==='receipts')Object.assign(r,{deductionAmount:10,settlementAmount:210});
    db[kind].push(r);
    db.bankTransactions.push({id:r.bankTransactionId,sourceId:r.id,receivableId:'a',
      sourceType:kind==='receipts'?'receivable_receipt':'retention_receipt',direction:'in',amount:amt});
  }
  return db;
}
function project(db,extra={}){
  const original=structuredClone(db);
  const rows=reality.project(db,calendar,{today,...extra});
  const baseline=structuredClone(rows);
  const lookup=source.createLookup(db,rows);
  const results=['a','b','c'].map(k=>lookup(k));
  assert.deepEqual(db,original);
  assert.deepEqual(rows,baseline);
  return {results,rows,lookup};
}
{
  const db=fixture(),{lookup,results,rows}=project(db);
  const tasks=review.summarize(day.summarize(rows),coverage.summarize(rows),rows,today);
  const ids=items=>items.map(item=>item.id);
  assert.deepEqual(ids(tasks.lists.confirmedPast),['a']);
  assert.deepEqual(ids(tasks.lists.missing),['b']);
  assert.deepEqual(ids(tasks.lists.soon),['c']);
  assert.deepEqual(ids(tasks.retention.items),['a']);
  assert.deepEqual(ids(tasks.customers.groups.flatMap(x=>x.items)).sort(),['a','b','c']);
  assert.deepEqual(results.map(x=>x.bill.lines[0].item),['工作a','工作b','工作c']);
  assert.equal(lookup('SYN-01'),null);
  assert.equal(lookup(''),null);
  const first=results[0];
  assert.deepEqual(first.history.map(x=>[x.kind,x.rec.amount]),[['current',200],['retention',50]]);
  assert.equal(first.row.outstanding,790);
  assert.equal(first.row.received,210);
  assert.equal(first.row.retentionDue,100);
  assert.equal(results[1].history.length,0);
}
for(const [collection,field] of [['receivables','billingId'],['billings','receivableId']]){
  const db=fixture();
  delete db[collection][0][field];
  assert.equal(project(db).results[0].bill.id,'ba');
}
{
  const db=fixture();
  db.billings[2].id=db.receivables[2].billingId=101;
  db.receivables[2].id=db.billings[2].receivableId=102;
  assert.equal(project(db).lookup('102').bill.id,101);
}
const adjusted=project(fixture(),{financeForReceivable:key=>key==='a'?{valid:true,
  effective:{receivable:970,retention:150},settlement:{received:210,outstanding:760,
    retentionReceived:50,retentionOutstanding:100}}:null});
assert.equal(adjusted.results[0].row.outstanding,760);
let rejected=0;
function deny(label,change){
  const db=fixture();change(db);
  const {results}=project(db);
  assert.equal(results[0],null,label);
  assert.equal(results[2].ar.id,'c',label+' hid a valid peer');
  rejected++;
}
deny('absent bill',d=>d.billings.shift());
deny('duplicate bill',d=>d.billings.push({...d.billings[0]}));
deny('duplicate AR',d=>d.receivables.push({...d.receivables[0]}));
deny('mismatched reverse',d=>d.billings[0].receivableId='b');
deny('reverse ambiguity',d=>d.billings[1].receivableId='a');
deny('multiple ARs',d=>d.receivables[1].billingId='ba');
deny('original number disagreement',d=>d.billings[0].number='OTHER');
deny('same name wrong customer',d=>d.billings[0].customer='cb');
deny('same name wrong job',d=>d.receivables[0].project='pb');
deny('wrong collection owner',d=>d.receipts[0].billingId='bb');
deny('wrong retained collection owner',d=>d.retentionReceipts[0].billingId='bb');
deny('unattributed receipt',d=>d.receipts.push({id:'other',billingId:'ba',amount:7}));
deny('receipt project disagreement',d=>d.receipts[0].projectId='pb');
deny('duplicate receipt ID',d=>d.receipts.push({...d.receipts[0]}));
deny('missing receipt evidence',d=>d.receipts=[]);
deny('bank mismatch',d=>d.bankTransactions[0].amount=1);
deny('legacy only',d=>{d.receipts=[];d.receivables[0].legacyReceived=210;});
deny('both links missing',d=>{delete d.billings[0].receivableId;delete d.receivables[0].billingId;});
console.log('PASS K77: identity, payments, deductions, allowances, retention, unchanged sources and '+rejected+' blocked cases');
