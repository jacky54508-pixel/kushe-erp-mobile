'use strict';
// K63 isolated synthetic collection tracking. No real customers, files or writes.
const assert=require('node:assert/strict');
const k63=require('../assets/js/payment-priority-k63.js');
const clone=o=>structuredClone(o);
let count=0;
function verify(label,truth){assert.ok(Boolean(truth),label);count++;}
function source(){
 const mk=(no,due,amount,confirmed=false,extras={})=>({
  id:'SYN-AR-'+no,sourceNo:'SYN-B-'+no,customerName:'合成建商',
  projectName:'合成案場',billingDate:'2026-11-10',dueDate:due,
  confirmed,amountCents:amount,cycleCutoffDate:extras.cutoff||'',
  cycleNote:extras.note||'',cycleProvisional:extras.provisional===true
 });
 return {today:'2026-12-09',lists:{
  confirmedPast:[
   mk('C1','2026-12-01',300000,true),
   mk('C2','2026-11-30',70000,true)],
  estimatedPast:[
   mk('E1','2026-11-30',55020000,false,
    {cutoff:'2026-11-10',provisional:true,note:'需人工核對建商批次'})],
  soon:[
   mk('S1','2026-12-10',27300000,false,{cutoff:'2026-12-10'}),
   mk('S2','2026-12-16',400000,true)],
  missing:[
   mk('M1','',1200000,false),mk('M2','',900000,false)],
  review:[
   {sourceNo:'SYN-B-R1',customerName:'合成待核對建商',
    projectName:'合成待核對案場',
    reasons:['銀行入帳來源無法驗證']}
  ]},
  totals:{confirmedPast:370000,estimatedPast:55020000,soon:27700000,
    missing:2100000,review:0}
 };
}
const original=source(), before=JSON.stringify(original);
let summary=k63.summarize(original),markup=k63.markup(summary);
verify('all five financial review categories are retained',
 Object.keys(summary.groups).length===5);
verify('no K62 original was lost',
 Object.values(summary.counts).reduce((a,b)=>a+b,0)===8);
verify('no source mutation',JSON.stringify(original)===before);
verify('original confirmed source is older-first',summary.groups.confirmedPast[0].sourceNo==='SYN-B-C2');
verify('age of old contractual due item is derived, not overwritten',
 summary.groups.confirmedPast.find(r=>r.sourceNo==='SYN-B-C1').daysPast===8);
verify('estimate is NEVER contractual overdue',
 !summary.groups.estimatedPast[0].confirmed&&summary.groups.estimatedPast[0].daysPast===9);
verify('contract and estimate money never leak into source review',
 summary.totals.review===null);
verify('total known outstanding sum is integer cents without rounding',
 summary.totalKnown===370000+55020000+27700000+2100000);
verify('review has no amount attached',
 summary.groups.review.every(r=>r.amountCents===null));
verify('no invented calls or records',summary.callsVerified===false&&
 summary.contactLog.includes('不代表未曾聯絡'));
verify('no claims that builder definitely defaulted',
 !markup.includes('確定違約')&&!markup.includes('已確認催款成功'));
verify('estimated source origin trace included',markup.includes('建議請款批次'));
verify('no misleading actual calls or promises',markup.includes('不能確認是否曾聯絡'));
verify('all five priority buttons', (markup.match(/data-k63-category="/g)||[]).length===5);
verify('exact numbers kept per document, no name-based grouping',
 (markup.match(/data-k63-original="/g)||[]).length===8);
verify('source includes K62 original invoice identifiers',
 markup.includes('SYN-B-C1')&&markup.includes('SYN-B-M1'));
verify('no persistent business editors in markup',
 !/<form\b|<input\b|<textarea\b|type="submit"|data-save|data-delete/i.test(markup));
verify('no source terms implying confirmed repayment for expected dates',
 markup.includes('未核定放款日')&&markup.includes('未確認建商違約'));
verify('invalid date rejected safely',
 assert.throws(()=>k63.summarize({...source(),today:'2026-02-30'}))===undefined);
verify('missing source summary must fail closed',
 assert.throws(()=>k63.summarize(null))===undefined);
{
 const x=source();x.lists.estimatedPast[0].confirmed=true;
 verify('estimated source cannot be relabeled as contractual',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.lists.confirmedPast[0].dueDate='2026-12-31';
 verify('future original cannot enter past-due bucket',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.lists.soon[0].dueDate='2026-12-17';
 verify('eight days later excluded from 7-day bucket',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.lists.soon[0].dueDate='2026-12-09';
 verify('today is included in 7-day bucket',
  k63.summarize(x).groups.soon[0].dueDate==='2026-12-09');
}
{
 const x=source();x.lists.missing[0].dueDate='2026-12-31';
 verify('missing-date original cannot secretly have due date',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.totals.missing++;
 verify('source total mismatch halts rather than fabricates',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.lists.soon[0].id=x.lists.confirmedPast[0].id;
 verify('repeated original across categories rejected',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.lists.soon[0].amountCents=1.51;
 verify('unsafe sub-cent amounts rejected',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.lists.review[0].reasons=null;
 verify('unverified source must retain audit explanation',
  assert.throws(()=>k63.summarize(x))===undefined);
}
{
 const x=source();x.lists.estimatedPast[0].customerName='<script>alert(1)</script>';
 let html=k63.markup(k63.summarize(x));
 verify('entity names escaped against injection',
  html.includes('&lt;script&gt;')&&!html.includes('<script>'));
}
{
 const x=source();x.today='2026-12-31';x.lists.soon[0].dueDate='2027-01-07';
 x.lists.soon[1].dueDate='2027-01-01';
 x.lists.confirmedPast[0].dueDate='2026-12-25';
 x.lists.confirmedPast[1].dueDate='2026-12-22';
 x.lists.estimatedPast[0].dueDate='2026-12-26';
 verify('7-day range crosses new year correctly',
  k63.summarize(x).groups.soon[0].dueDate==='2027-01-01');
}
verify('when upstream fails no NT$0 asserted',
 k63.markup(null).includes('已停止推算')&&!k63.markup(null).includes('NT$0'));
verify('UI can navigate original AR without saving',
 markup.includes('data-k63-ar'));
console.log(JSON.stringify({status:'PASS',tests:count,synthetic:true,
 sourceWrites:0,bankWrites:0,realData:0,contactLogWrites:0}));
