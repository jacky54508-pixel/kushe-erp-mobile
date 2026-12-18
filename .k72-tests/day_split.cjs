'use strict';
// K72: the same K57 projection drives the K58 date summary and K59/K62 queues.
const assert=require('node:assert/strict');
const calendar=require('../assets/js/payment-calendar-k50.js');
const reality=require('../assets/js/payment-reality-k57.js');
const day=require('../assets/js/payment-day-k58.js');
const coverage=require('../assets/js/payment-coverage-k59.js');
const review=require('../assets/js/payment-review-k62.js');
const today='2026-05-08';
const db={
  projects:[{id:'p',customer:'c',name:'合成測試案場'}],
  customers:[{id:'c',name:'<img src=x>'}],
  receivables:[],billings:[],receipts:[],bankTransactions:[]
};
function add(i,{dated=false,linked=true,number='SYN-'+i}={}){
  const base={customer:'c',project:'p',date:'2026-04-29'};
  const ar={...base,id:'private-ar-'+i,sourceNo:number,amount:100,received:0,
    retention:0,retentionReceived:0};
  if(dated)ar.dueDate='2026-05-09';
  if(linked){
    ar.billingId='private-bill-'+i;
    db.billings.push({...base,id:ar.billingId,number,receivableId:ar.id});
  }
  db.receivables.push(ar);
}
// More than ten excluded items must not be truncated or merged by name.
for(let i=1;i<=12;i++)add(i);
add(13,{linked:false,number:'SYN-<&'});
add(14,{linked:false,number:''});
add(15,{dated:true,number:''});
add(16,{number:'private-bill-16'});
const snapshot=structuredClone(db);
const rows=reality.project(db,calendar,{today}),before=structuredClone(rows);
const summary=day.summarize(rows),cover=coverage.summarize(rows);
const queue=review.summarize(summary,cover,rows,today);
const html=day.markup(summary);
assert.equal(summary.review.length,15);
assert.equal(summary.groups.length,1);
assert.equal(summary.groups[0].remaining,100);
assert.equal(queue.totals.soon,10000);
assert.equal(queue.totals.missing,130000);
assert.equal(queue.totals.review,0);
for(const [key,label,count] of [['missing','待補日期依據 · 13 張',13],['review','來源待核對 · 2 筆',2]]){
  const found=html.split('data-k72-excluded="'+key+'"');
  assert.equal(found.length,2);
  const panel=found[1].split('</details>')[0];
  assert.ok(panel.includes('<summary>'+label+'</summary>'));
  assert.equal(panel.split('<li>').length-1,count);
  assert.ok(!panel.includes('NT$'));
  assert.equal(cover[key],count);
  assert.equal(queue.lists[key].length,count);
  const ids=cover.groups.flatMap(g=>g.rows.filter(r=>r.bucket===key).map(r=>r.id));
  assert.deepEqual(summary.review.filter(r=>r.bucket===key).map(r=>r.id).sort(),ids.sort());
}
for(let i=1;i<=12;i++)assert.equal(html.split('>SYN-'+i+'</strong>').length,2);
assert.ok(!html.includes('private-')&&!html.includes('<img')&&html.includes('&lt;img'));
assert.ok(html.includes('SYN-&lt;&amp;')&&html.includes('原單編號待核對'));
assert.ok(!day.markup(day.summarize([])).includes('data-k72-excluded'));
assert.ok(html.includes('本期款已結清 0 張，保留款另列。'));
assert.ok(!day.markup(day.summarize([])).includes('下方 K57'));
assert.ok(!/NT\$|data-k72-excluded/.test(day.markup(null)));
assert.deepEqual(db,snapshot);
assert.deepEqual(rows,before);
// A bad date flag or conflicting source must not be downgraded to missing.
const row=rows.find(r=>r.sourceNo==='SYN-1');
for(const patch of [{dueConfirmed:true},{isEstimated:false},{dueDate:'2026-02-30'},
    {status:'本期已沖銷'},{issues:['conflict']},{customerId:''}]){
  const sample=[{...row,...patch}];
  assert.equal(coverage.summarize(sample).review,1);
  const result=day.summarize(sample);
  assert.equal(result.review[0].bucket,'review');
  assert.ok(!day.markup(result).includes('data-k72-excluded="missing"'));
}
console.log('PASS K72 K58 date exclusions match K59/K62, no internal fallback keys or extra amounts');
