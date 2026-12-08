'use strict';
/* K59.1 synthetic-only AR coverage acceptance: no user backup, no network and no writes. */
const assert=require('node:assert/strict');
const cal=require('../assets/js/payment-calendar-k50.js');
const k57=require('../assets/js/payment-reality-k57.js');
const k59=require('../assets/js/payment-coverage-k59.js');
let pass=0;
const ok=(name,test)=>{assert.ok(Boolean(test),name);pass++;};
const rule=cal.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',
  monthOffset:1,weekend:'none',reminderDays:3,note:'SYN-K59-ONLY'});
function fixture(){
  const data={
    customers:[{id:'SYN-C1',name:'虛構建商',paymentCalendar:rule}],
    projects:[
      {id:'SYN-P1',name:'虛構一區',customer:'SYN-C1',paymentCalendarMode:'inherit',status:'進行中'},
      {id:'SYN-P2',name:'虛構一區',customer:'SYN-C1',paymentCalendarMode:'inherit',status:'進行中'}
    ],
    billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[],
    invoices:[],payroll:[],commissions:[],audit:[]
  };
  function add(no,ar,date,due,amount,received,project='SYN-P1',hasBank=true){
    const billId='SYN-B-'+no;
    data.billings.push({id:billId,number:no,receivableId:ar,customer:'SYN-C1',
      project,date,...(due?{dueDate:due}:{}),retentionAmount:0});
    data.receivables.push({id:ar,billingId:billId,sourceNo:no,customer:'SYN-C1',
      project,date,amount,received,retention:0,retentionReceived:0});
    if(received){
      const id='SYN-R-'+ar,tid='SYN-T-'+ar;
      data.receipts.push({id,receivableId:ar,amount:received,fee:0,netAmount:received,
        ...(hasBank?{bankTransactionId:tid}:{})});
      if(hasBank)data.bankTransactions.push({id:tid,sourceType:'receipt',sourceId:id,
        receiptId:id,direction:'in',amount:received});
    }
  }
  add('SYN-EXPLICIT','SYN-AR1','2026-11-05','2026-12-16',10000,0);
  add('SYN-ESTIMATE','SYN-AR2','2026-11-25','',8000,0);
  add('SYN-MISSING','SYN-AR3','2026-11-18','',6000,0);
  add('SYN-REVIEW','SYN-AR4','2026-11-05','2026-12-16',5000,1000,'SYN-P1',false);
  add('SYN-SETTLED','SYN-AR5','2026-11-05','2026-12-16',5000,5000);
  add('SYN-OTHER-P','SYN-AR6','2026-11-05','2026-12-16',2000,0,'SYN-P2');
  return data;
}
const data=fixture(),snapshot=JSON.stringify(data);
const rows=k57.project(data,cal,{today:'2026-12-07'});
const result=k59.summarize(rows);
ok('six original synthetic receivables still exist',rows.length===6);
ok('confirmed dates includes two independent projects',result.confirmed===2);
ok('builder cutoff and pre-cutoff invoice both remain estimated',result.estimated===2);
ok('off-cutoff bill with active schedule proposes an unconfirmed date',result.missing===0);
ok('incomplete receipt-bank source stays review even with dueDate',result.review===1);
ok('settled AR is excluded from upcoming collection',result.settled===1);
ok('four eligible sources all dated as confirmed or explicitly estimated',
   result.eligibleUnpaid===4&&result.withDate===4&&result.coveragePercent===100);
ok('two identically named projects with distinct IDs are isolated',result.groups.length===2);
ok('all categories retain original bill identifiers',
   ['SYN-EXPLICIT','SYN-ESTIMATE','SYN-MISSING','SYN-REVIEW','SYN-OTHER-P']
     .every(n=>result.groups.some(g=>g.rows.some(row=>row.sourceNo===n))));
ok('no amounts or any fixture data were changed',JSON.stringify(data)===snapshot);
ok('unverified payment is excluded from coverage percent',result.review===1&&result.withDate===4);
const output=k59.markup(result);
ok('visible labels distinguish confirmed, estimated, undated, review',
   ['原單約定日期','建商週期預估','日期待設定','來源待核對'].every(x=>output.includes(x)));
ok('original source numbers and date are retained in markup',output.includes('SYN-EXPLICIT')&&output.includes('2026-12-16'));
ok('HTML contains only read-only navigation, no editing or submit',
   output.includes('data-k59-ar-open')&&!/type="submit"|<form|<input|<textarea/.test(output));
ok('no money totals leak into coverage count banner',!output.includes('NT$'));
{
  const x=fixture();x.projects[0].paymentCalendarMode='unset';
  const values=k59.summarize(k57.project(x,cal));
  ok('non-opted-in legacy project never inherits a builder schedule',
     values.estimated===0&&values.missing===2);
}
{
  const x=fixture();x.receivables.push({...x.receivables[0]});
  const values=k59.summarize(k57.project(x,cal));
  ok('duplicate AR cannot inflate confirmed coverage',
    values.confirmed===1&&values.review>=2);
}
{
  const r=rows.map(x=>({...x,issues:[...x.issues]}));
  const item=r.find(x=>x.id==='SYN-AR1');item.dueDate='2026-02-30';
  const values=k59.summarize(r);
  ok('impossible due date is source review, not a valid confirmed date',
    values.review===2&&values.confirmed===1);
}
{
  const r=rows.map(x=>({...x,issues:[...x.issues]}));
  const item=r.find(x=>x.id==='SYN-AR1');
  item.dueConfirmed=true;item.isEstimated=true;
  const values=k59.summarize(r);
  ok('mismatched date provenance fails closed instead of confirming',
    values.review===2&&values.confirmed===1);
}
{
  const r=rows.map(x=>({...x,issues:[...x.issues]}));
  const item=r.find(x=>x.id==='SYN-AR3');item.amount=999;
  const values=k59.summarize(r);
  ok('unbalanced receivable is not counted in coverage denominator',
    values.review===2&&values.missing===0&&values.eligibleUnpaid===3);
}
{
  const r=rows.map(x=>({...x,issues:[...x.issues]}));
  const item=r.find(x=>x.id==='SYN-AR3');item.outstanding=null;
  const values=k59.summarize(r);
  ok('unknown outstanding is explicit review outside denominator',
    values.unknownBalance===1&&values.review===2&&values.eligibleUnpaid===3);
}
{
  const x=fixture();x.customers[0].name='<img src=x onerror=alert(1)>';
  const rendered=k59.markup(k59.summarize(k57.project(x,cal)));
  ok('escaped untrusted customer text cannot inject HTML markup',
    rendered.includes('&lt;img src=x onerror=alert(1)&gt;')&&!rendered.includes('<img src=x'));
}
{
  const values=k59.summarize([]);
  ok('empty dataset does not fabricate 100% coverage',
    values.coveragePercent===null&&values.withDate===0&&values.groups.length===0);
}
{
  let threw=false;
  try{k59.summarize(null);}catch(_){threw=true;}
  ok('missing K57 source raises an explicit error rather than publishing fake numbers',threw);
}
console.log(JSON.stringify({status:'PASS',count:pass,
  source:'K57 actual projection + fully fabricated records',externalWrites:0}));
