'use strict';
// Synthetic-only contract for full customer totals, independent of dashboard task windows.
const assert=require('node:assert/strict');
const payment=name=>require('../assets/js/payment-'+name+'.js');
const cal=payment('calendar-k50'),reality=payment('reality-k57'),day=payment('day-k58');
const coverage=payment('coverage-k59'),review=payment('review-k62'),priority=payment('priority-k63');
const evidence=require('../assets/js/collection-evidence-k74.js');
const today='2026-12-19';
const db={customers:[{id:'c1',name:'同名測試'},{id:'c2',name:'同名測試'},
  {id:'c3',name:'<img src=test>',paymentCalendar:{enabled:true,cutoffs:'26',payments:'28',monthOffset:1}}],
  projects:['c1','c1','c2','c3'].map((customer,i)=>({id:'p'+i,name:'案場'+i,customer})),
  billings:[],receivables:[],receipts:[],bankTransactions:[],invoices:[]};
function add(no,site,amount,dueDate='',retention=0){
  const p=db.projects[site],id='ar-'+no,billingId='bill-'+no;
  const base={customer:p.customer,project:p.id,date:'2026-12-05',dueDate,retention};
  const ar={...base,id,billingId,sourceNo:no,amount,received:0,retentionReceived:0};
  db.receivables.push(ar);
  db.billings.push({...base,id:billingId,number:no,receivableId:id,total:amount,grossTotal:amount+retention});
  return ar;
}
function paid(ar,cash){
  const id='rc-'+ar.id;
  ar.received=cash;
  db.receipts.push({id,receivableId:ar.id,bankTransactionId:'tx-'+id,amount:cash,fee:0,netAmount:cash});
  db.bankTransactions.push({id:'tx-'+id,sourceType:'receipt',sourceId:id,amount:cash,direction:'in'});
}
const hasInvoice=add('open',0,10.01,'',1.21);
Object.assign(db.billings[0],{invoiceStatus:'invoiced',invoiceNo:'TEST01',hasInvoice:true});
db.invoices.push({id:'iv',sourceId:hasInvoice.billingId,sourceType:'billing',number:'TEST01',status:'issued',
  type:'銷項',total:11.22,sourceNo:'open'});
add('second',1,0.29);
add('future',1,50,'2027-01-12');
paid(add('part',0,40,'2026-12-18'),10);
paid(add('retention',0,100,'',8),100);
add('peer',2,24.01);
add('estimate',3,121);
Object.assign(add('review',1,53),{received:41,legacyReceived:41});
const settled=add('closed',3,77);
paid(settled,77);db.billings.pop();delete settled.billingId;
const bad=add('unknown',3,99);
bad.received=99;
function project(input){
  const rows=reality.project(input,cal,{today});
  const verified=day.summarize(rows),groups=coverage.summarize(rows);
  const before=structuredClone([rows,verified,groups]);
  const queue=review.summarize(verified,groups,rows,today,evidence.createLookup(input));
  assert.deepEqual([rows,verified,groups],before);
  return {rows,verified,groups,queue};
}
const original=structuredClone(db);
const {rows,verified,groups,queue}=project(db),view=queue.customers;
assert.equal(view.count,6);
assert.equal(view.total,'NT$235.31');
assert.deepEqual(view.groups.map(x=>[x.key,x.amount,x.missing]),[
 ['c3','NT$121',''],['c1','NT$90.3','NT$10.3'],['c2','NT$24.01','NT$24.01']]);
assert.equal(view.groups[0].items[0].kind,'estimated');
assert.equal(view.groups[0].items[0].due,'2027-01-28');
assert.deepEqual(view.groups.flatMap(x=>x.items.map(i=>i.sourceNo)).sort(),
  ['estimate','future','open','part','peer','second']);
assert.equal(view.groups[1].items.find(x=>x.sourceNo==='open').invoice,'已登錄發票號碼');
assert.equal(queue.totals.missing,3431);
assert.equal(queue.retention.amount,'NT$9.21');
assert.equal(queue.totals.review,0);
assert.equal(priority.summarize(queue).totalKnown,6431);
assert.deepEqual(queue.lists.review.map(r=>r.reviewState).sort(),['partial','settled','unknown']);
assert.ok(queue.lists.review.every(r=>!('amountCents' in r)));
const html=review.markup(queue);
assert.ok(!html.includes('TEST01')&&!html.includes('<img')&&html.includes('已登錄發票號碼'));
assert.ok(!html.split('data-k62-view="review"')[1].split('</section>')[0].includes('NT$'));
assert.throws(()=>{view.groups[1].items[0].amount='555';});
assert.deepEqual(db,original);
const contaminated=structuredClone(verified);
contaminated.review.find(x=>x.bucket==='missing').billingId='wrong';
assert.equal(review.summarize(contaminated,groups,rows,today).customers,null);
const stale=structuredClone(groups);
stale.groups.flatMap(g=>g.rows).find(t=>t.bucket==='missing').sourceNo='wrong';
assert.equal(review.summarize(verified,stale,rows,today).customers,null);
const copy=structuredClone(db);
copy.invoices.push({...copy.invoices[0],id:'duplicate'});
const changed=project(copy).queue;
assert.equal(changed.customers.total,view.total);
assert.equal(changed.lists.missing.find(x=>x.sourceNo==='open').invoice,'發票待核對');
const orphan=structuredClone(db);
orphan.billings=orphan.billings.filter(x=>x.number!=='open');
assert.equal(project(orphan).queue.customers.total,'NT$225.3');
assert.equal(project({}).queue.customers.groups.length,0);
assert.deepEqual(db,original);
console.log('PASS K74 customer identity, verified full-period balance, review isolation and immutable amounts');
