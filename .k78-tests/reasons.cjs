'use strict';
// Synthetic records only. Exercise the same projection chain as the dashboard.
const assert=require('node:assert/strict');
const load=name=>require('../assets/js/payment-'+name+'.js');
const cal=load('calendar-k50'),reality=load('reality-k57'),day=load('day-k58');
const coverage=load('coverage-k59'),review=load('review-k62');
const evidence=require('../assets/js/collection-evidence-k74.js');
const today='2026-12-20';
const db={
  customers:['alpha','beta'].map(id=>({id,name:'同名測試客戶'})),
  projects:['alpha','beta','alpha'].map((customer,i)=>({customer,id:'site-'+i,name:'測試案場'+i})),
  billings:[],receivables:[],receipts:[],bankTransactions:[],invoices:[]
};
db.projects[2].paymentCalendarMode='disabled';
function add(no,site,amount,dueDate='',retention=0){
  const p=db.projects[site],id='ar-'+no,billingId='bill-'+no;
  const base={customer:p.customer,project:p.id,date:'2026-12-05',dueDate,retention};
  const ar={...base,id,billingId,sourceNo:no,amount,received:0,retentionReceived:0};
  db.receivables.push(ar);
  db.billings.push({...base,id:billingId,number:no,receivableId:id,total:amount,grossTotal:amount+retention});
  return ar;
}
const part=add('partial',0,30.11,'',7.15);
part.received=10;
db.receipts.push({id:'receipt',receivableId:part.id,bankTransactionId:'bank',amount:10,fee:0,netAmount:10});
db.bankTransactions.push({id:'bank',sourceType:'receipt',sourceId:'receipt',amount:10,direction:'in'});
add('peer',1,0.29);
add('disabled',2,6.12);
add('dated',0,150,'2026-12-21');
Object.assign(add('review',0,80),{received:20,legacyReceived:20});
const original=structuredClone(db);
const rows=reality.project(db,cal,{today}),verified=day.summarize(rows),cover=coverage.summarize(rows);
const before=structuredClone([rows,verified,cover]);
const lookup=data=>evidence.createLookup(data,{includeReasonCode:true});
const result=review.summarize(verified,cover,rows,today,lookup(db));
const items=result.lists.missing,total=result.totals.missing;
assert.equal(total,2652);
assert.equal(result.retention.amount,'NT$7.15');
assert.equal(result.totals.soon,15000);
assert.equal(result.lists.review.length,1);
const snapshot=structuredClone(items);
const build=review.missingBreakdown,model=build(items,total);
assert.deepEqual(model.codes,items.map(r=>r.sourceNo==='disabled'?'disabled':'unset'));
assert.deepEqual(model.options.map(o=>[o.code,o.count,o.amount]),[
  ['all',3,'NT$26.52'],['unset',2,'NT$20.4'],['disabled',1,'NT$6.12']]);
const [all,unset,disabled]=model.options;
assert.deepEqual(all.forCustomer('alpha'),{count:2,amount:'NT$26.23'});
assert.deepEqual(unset.forCustomer('alpha'),{count:1,amount:'NT$20.11'});
assert.deepEqual(unset.forCustomer('beta'),{count:1,amount:'NT$0.29'});
assert.equal(disabled.forCustomer('beta'),undefined);
assert.throws(()=>{model.codes[0]='other';});
assert.throws(()=>{all.forCustomer('alpha').amount='NT$99';});
assert.throws(()=>{unset.count=1;});
assert.deepEqual(items,snapshot);
assert.deepEqual([rows,verified,cover],before);
assert.deepEqual(db,original);

// Each code must describe the existing source reason without changing its text,
// the legacy lookup contract, a single due date, or the ordering of the rows.
const row=rows.find(r=>r.id===part.id);
function check(code,expected,project={},customer={},bill={},patch={}){
  const data=structuredClone(db),r={...row,...patch};
  Object.assign(data.projects[0],project);
  Object.assign(data.customers[0],customer);
  Object.assign(data.billings[0],bill);
  const before=structuredClone([data,r]);
  const old=evidence.createLookup(data)(r),actual=lookup(data)(r);
  assert.deepEqual(Object.keys(old).sort(),['invoice','reason']);
  assert.match(old.reason,expected);
  assert.deepEqual(actual,{...old,reasonCode:code});
  assert.deepEqual([data,r],before);
  const item={...items[0],reasonCode:code};
  const single=build([item],item.amountCents);
  assert.deepEqual(single.options.map(o=>o.code),['all',code]);
}
check('date',/到期日需核對/,{paymentCalendarMode:'disabled'},{},{dueDate:'2026-02-30'});
check('date',/請款日期需核對/,{paymentCalendarMode:'unset'},{},{},{billingDate:''});
check('disabled',/案場已停用/,{paymentCalendarMode:'disabled'});
check('unset',/案場未選擇/,{paymentCalendarMode:'unset'});
check('unset',/客戶未設定/,{},{paymentCalendar:{enabled:false}});
check('unset',/案場未設定/,{paymentCalendarMode:'override'},{paymentCalendar:{enabled:true}});
check('cycle',/客戶放款週期需核對/,{},{paymentCalendar:{enabled:true}});
check('cycle',/案場放款週期需核對/,{paymentCalendarMode:'override',paymentCalendar:{enabled:true}});
check('other',/核對/,{paymentCalendarMode:'unexpected'});
check('other',/核對/,{},{},{number:'wrong'});
assert.equal(build([],0),null);
assert.equal(build(items,total+1),null);
assert.equal(build(items,total-1),null);
assert.equal(build([...items,items[0]],total+items[0].amountCents),null);
for(const patch of [{amountCents:-1},{amountCents:0},{amountCents:2.5},{amountCents:Infinity},
  {customerId:''},{id:''},{dueDate:today},{confirmed:true}])
  assert.equal(build([{...items[0],...patch},...items.slice(1)],total),null);
const unknown=build(items.map(r=>({...r,reasonCode:'__proto__'})),total);
assert.deepEqual(unknown.options.map(o=>o.code),['all','other']);
assert.deepEqual(db,original);
console.log('PASS K78 five reasons, partial receipts, equal names, exact cents, retention and source integrity');
