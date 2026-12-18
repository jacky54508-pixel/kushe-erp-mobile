'use strict';
// K70 uses only synthetic, in-memory source rows. No ERP Store or network.
const assert = require('node:assert/strict');
const calendar = require('../assets/js/payment-calendar-k50.js');
const reality = require('../assets/js/payment-reality-k57.js');
const day = require('../assets/js/payment-day-k58.js');
const coverage = require('../assets/js/payment-coverage-k59.js');
const review = require('../assets/js/payment-review-k62.js');
const priority = require('../assets/js/payment-priority-k63.js');
const today = '2026-12-18';
const first='SYN-C1', second='SYN-C2"<&', name='合成同名建商"><img>';
const db={
  customers:[{id:first,name},{id:second,name}],
  projects:[{id:'P1',name:'測試甲',customer:first},{id:'P2',name:'測試乙',customer:first},
    {id:'P3',name:'測試丙',customer:second}],
  billings:[],receivables:[],receipts:[],bankTransactions:[]
};
function add(no, project, amount, linked=true){
  const customer=db.projects.find(p=>p.id===project).customer;
  const ar={id:'AR-'+no,customer,project,sourceNo:no,amount,received:0,retention:0,
    retentionReceived:0,date:'2026-12-01'};
  if(linked){
    ar.billingId='B-'+no;
    db.billings.push({id:ar.billingId,receivableId:ar.id,number:no,customer,project,date:ar.date});
  }
  db.receivables.push(ar);
  return ar;
}
function settle(ar,paid,direction='in'){
  ar.received=paid;
  const rc={id:'R-'+ar.id,receivableId:ar.id,amount:paid,fee:0,netAmount:paid};
  db.receipts.push(rc);
  const tx={id:'T-'+ar.id,sourceType:'receipt',sourceId:rc.id,type:'收入',amount:paid};
  if(direction)tx.direction=direction;
  db.bankTransactions.push(tx);
  return rc;
}
add('A','P1',123.45);
add('B','P2',321);
add('C','P3',50);
add('D','P1',49).dueDate='2026-12-15';
settle(add('VALID','P1',200),200);
settle(add('NOBILL','P1',300,false),300);
const old=add('OLD','P2',400,false);
delete old.sourceNo;
settle(old,400,'');
Object.assign(add('LEGACY','P1',75),{received:60,legacyReceived:60});
add('UNPAID','P2',20,false);
add('ZERO','P2',0,false);
add('ORPHAN','P3',10,false).billingId='absent';
add('UNKEYED','P2',95,false).id='';
add('NOEVIDENCE','P3',105,false).received=105;
settle(add('BAD','P2',55,false),55).settlementAmount=50;
settle(add('DUP1','P2',20,false),20).id='SYN-DUP';
settle(add('DUP2','P3',20,false),20).id='SYN-DUP';
const wrong=add('WRONG','P1',80,false);
wrong.customer=second;
settle(wrong,80);
const before=structuredClone(db);
const rows=reality.project(db,calendar,{today});
const dated=day.summarize(rows), groups=coverage.summarize(rows);
const snapshot=structuredClone([rows,dated,groups]);
const result=review.summarize(dated,groups,rows,today);
assert.deepEqual(result.totals,{confirmedPast:4900,estimatedPast:0,soon:0,missing:49445,review:0});
assert.deepEqual(Object.fromEntries(result.lists.missing.map(r=>[r.sourceNo,r.customerId])),
  {A:first,B:first,C:second});
assert.equal(result.lists.review.length,12);
const state=Object.fromEntries(result.lists.review.map(r=>[r.sourceNo,r.reviewState]));
assert.equal(state.NOBILL,'settled');
assert.equal(state['AR-OLD'],'settled');
assert.equal(state.LEGACY,'partial');
assert.equal(Object.values(state).filter(s=>s==='unknown').length,9);
assert.ok(result.lists.review.every(r=>!('amountCents' in r)));
const html=review.markup(result);
assert.equal((html.match(/data-k70-customer="/g)||[]).length,3);
assert.equal((html.match(/data-k70-customer="SYN-C1"/g)||[]).length,2);
assert.ok(html.includes('data-k70-customer="SYN-C2&quot;&lt;&amp;"'));
assert.ok(html.includes('data-k70-customer-name="合成同名建商&quot;&gt;&lt;img&gt;"'));
assert.ok(!html.includes('<img'));
assert.equal((html.match(/data-k70-review="/g)||[]).length,12);
assert.ok(html.includes('data-k70-review="settled" data-k70-review-label="帳列已收，來源待核對"'));
assert.ok(html.includes('data-k70-review="partial" data-k70-review-label="帳列部分收款，來源待核對"'));
assert.ok(html.includes('data-k70-review="unknown" data-k70-review-label="收款狀態待核對"'));
const reviewHTML=html.split('data-k62-view="review"')[1].split('</section>')[0];
assert.ok(!/NT\$|已入帳|銀行已核對/.test(reviewHTML));
assert.ok(!html.includes('原單 VALID'));
const next=priority.summarize(result);
assert.equal(next.counts.review,12);
assert.equal(next.totals.review,null);
assert.equal(next.totalKnown,54345);
assert.deepEqual(db,before);
assert.deepEqual([rows,dated,groups],snapshot);
assert.throws(()=>review.summarize(dated,groups,[...rows,rows[0]],today),/duplicate K57/);
{
  const stale=structuredClone(groups);
  stale.groups.flatMap(g=>g.rows).find(x=>x.sourceNo==='LEGACY').reasons.push('原單／應收缺少唯一來源');
  const queue=review.summarize(dated,stale,rows,today);
  assert.equal(queue.lists.review.find(x=>x.sourceNo==='LEGACY').reviewState,'unknown');
}
// A stale or internally inconsistent projection must never supply a payment label.
for(const patch of [{received:null},{amount:0},{amount:299},{outstanding:5},
  {received:-1},{customerId:second},{projectId:'P2'},{billingId:'wrong'},
  {issues:['新警示']},{receiptCount:0},{sourceNo:'different'}]){
  const changed=structuredClone(rows);
  Object.assign(changed.find(x=>x.sourceNo==='NOBILL'),patch);
  const queue=review.summarize(dated,groups,changed,today);
  assert.equal(queue.lists.review.find(x=>x.sourceNo==='NOBILL').reviewState,'unknown');
  assert.deepEqual(queue.totals,result.totals);
}
console.log('PASS K70 book-status labels, customer identities, review exclusions and unchanged source data');
