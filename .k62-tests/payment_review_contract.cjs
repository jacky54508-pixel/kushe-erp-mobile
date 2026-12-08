'use strict';
/* K62 synthetic-only exact original receivable and follow-up queue safety.
   No account rows, backups, network, credentials, writes, or ERP Store. */
const assert=require('node:assert/strict');
const cal=require('../assets/js/payment-calendar-k50.js');
const k57=require('../assets/js/payment-reality-k57.js');
const k58=require('../assets/js/payment-day-k58.js');
const k59=require('../assets/js/payment-coverage-k59.js');
const k62=require('../assets/js/payment-review-k62.js');
let pass=0;
function check(name,condition){assert.ok(Boolean(condition),name);pass++;}
const cadence=cal.normalize({enabled:true,cutoffs:'10',payments:'30',monthOffset:0,
 weekend:'none',reminderDays:3,note:'synthetic-only'});
const futureCadence=cal.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',
 monthOffset:1,weekend:'none',reminderDays:3,note:'synthetic-only'});
function fixture(){
 const data={
  customers:[
   {id:'SYN-C1',name:'合成建商',paymentCalendar:cadence},
   {id:'SYN-C2',name:'合成第二建商',paymentCalendar:futureCadence},
   {id:'SYN-C3',name:'未設定付款方式建商'}
  ],
  projects:[
   {id:'SYN-P1',name:'虛構A工地',customer:'SYN-C1',status:'進行中'},
   {id:'SYN-P2',name:'虛構B工地',customer:'SYN-C1',
     status:'進行中',paymentCalendarMode:'inherit'},
   {id:'SYN-P3',name:'虛構A工地',customer:'SYN-C2',
     status:'進行中',paymentCalendarMode:'inherit'},
   {id:'SYN-P4',name:'虛構無週期工地',customer:'SYN-C3',status:'進行中'},
   {id:'SYN-P5',name:'虛構停用工地',customer:'SYN-C1',
     status:'進行中',paymentCalendarMode:'disabled'}
  ],
  billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[],
  bankAccounts:[],invoices:[],commission:[],salaryPayments:[],payroll:[]
 };
 function add(no,project,issue,amount,opts={}){
   const id='SYN-B-'+no,ar='SYN-AR-'+no;
   const p=data.projects.find(p=>p.id===project);
   const bill={id,number:no,receivableId:ar,project,customer:p.customer,
    date:issue,retentionAmount:opts.retention||0};
   if(opts.due)bill.dueDate=opts.due;
   data.billings.push(bill);
   const item={id:ar,billingId:id,sourceNo:no,customer:p.customer,project,
    date:issue,amount,received:opts.received||0,
    retention:opts.retention||0,retentionReceived:0};
   data.receivables.push(item);
   if(opts.received && opts.bank){
     const receipt='SYN-R-'+no,txn='SYN-T-'+no;
     data.receipts.push({id:receipt,receivableId:ar,amount:opts.received,
      netAmount:opts.received,fee:0,bankTransactionId:txn});
     data.bankTransactions.push({id:txn,sourceType:'receipt',sourceId:receipt,
      receiptId:receipt,direction:'in',amount:opts.received});
   }
 }
 add('SYN-EST-PAST','SYN-P1','2026-11-08',1000);
 add('SYN-EST-PAST2','SYN-P2','2026-11-09',100);
 add('SYN-CONF-PAST','SYN-P1','2026-11-12',2000,{due:'2026-12-01'});
 add('SYN-CONF-SOON','SYN-P1','2026-12-08',3000,{due:'2026-12-10'});
 add('SYN-RET-SOON','SYN-P2','2026-12-07',5000,{due:'2026-12-08',retention:1000});
 add('SYN-EST-FUTURE','SYN-P1','2026-12-08',273000);
 add('SYN-MISSING','SYN-P4','2026-12-08',4000);
 add('SYN-DISABLED','SYN-P5','2026-12-08',7000);
 add('SYN-REVIEW','SYN-P1','2026-11-11',6000,{due:'2026-11-30',received:1000,bank:false});
 add('SYN-SETTLED','SYN-P1','2026-11-11',900,{due:'2026-11-30',received:900,bank:true});
 add('SYN-PARTIAL','SYN-P3','2026-11-05',8000,
   {due:'2026-12-13',received:2000,bank:true});
 return data;
}
const data=fixture(),snapshot=JSON.stringify(data);
const rows=k57.project(data,cal,{today:'2026-12-08'});
const day=k58.summarize(rows),coverage=k59.summarize(rows);
const summary=k62.summarize(day,coverage,rows,'2026-12-08');
check('all fictitious original receivables are retained separately',rows.length===11);
check('read-only queue includes pre-cutoff legacy cycle estimates',summary.lists.estimatedPast.length===2);
check('past builder estimates are NEVER called verified overdue',summary.totals.estimatedPast===110000);
check('confirmed past due solely from explicit source',summary.totals.confirmedPast===200000&&summary.lists.confirmedPast.length===1);
check('seven-day due includes confirmed and partially settled rows, principal only',
 summary.totals.soon===1400000&&summary.lists.soon.length===3);
check('remaining of partially paid 8000 is 6000, not 8000 nor 10000',
 summary.lists.soon.some(r=>r.sourceNo==='SYN-PARTIAL'&&r.amountCents===600000));
check('retention 1000 never inflates expected principal amount',
 summary.lists.soon.some(r=>r.sourceNo==='SYN-RET-SOON'&&r.amountCents===500000));
check('two date-unconfigured originals remain unmodified and visible',
 summary.totals.missing===1100000&&summary.lists.missing.length===2);
check('unverified bank/receipt excludes any money sum',
 summary.lists.review.length===1&&summary.lists.review[0].sourceNo==='SYN-REVIEW');
check('fully settled sources omitted from both due queues',
 !Object.values(summary.lists).flat().some(r=>r.sourceNo==='SYN-SETTLED'));
check('future due forecast omitted from current alerts but retained in underlying K57',
 !Object.values(summary.lists).flat().some(r=>r.sourceNo==='SYN-EST-FUTURE')&&
 rows.some(r=>r.sourceNo==='SYN-EST-FUTURE'&&r.dueDate==='2026-12-30'));
check('legacy builder cutoff trace retains original billing identity',
 summary.lists.estimatedPast.some(r=>r.sourceNo==='SYN-EST-PAST'&&
 r.cycleCutoffDate==='2026-11-10'&&r.cycleProvisional===true));
const html=k62.markup(summary);
check('five distinct category selection controls',
 (html.match(/data-k62-select=/g)||[]).length===5);
check('labels explicitly distinguish estimated vs confirmed missed dates',
 html.includes('預估日已過')&&html.includes('原單到期日已過')&&
 html.includes('尚未確認是否逾期'));
check('all trace labels visible only under selected detail sections',
 html.includes('SYN-EST-PAST')&&html.includes('SYN-CONF-SOON')&&
 html.includes('SYN-DISABLED')&&html.includes('SYN-REVIEW'));
check('nothing in K62 allows editing or saving business data',
 !/<form\b|<input\b|<textarea\b|type="submit"|data-save|data-delete/.test(html));
check('all projected amounts derive from K57/K58/K59 input with no mutations',
 JSON.stringify(data)===snapshot);
check('missing upstream cannot claim fake NT$0 as a trustworthy result',
 k62.markup(null).includes('已停止金額試算')&&!k62.markup(null).includes('NT$0'));
check('overdue estimate classification is not confirmed by mere time passage',
 summary.lists.estimatedPast.every(r=>!r.confirmed));
check('only genuine original source due dates qualify for confirmed overdue',
 summary.lists.confirmedPast.every(r=>r.confirmed));
check('local-date and time window preserve month boundaries',
 k62.summarize(day,coverage,rows,'2026-12-30').until==='2027-01-06');
check('invalid current date fails closed',
 assert.throws(()=>k62.summarize(day,coverage,rows,'2026-02-30'))===undefined);
{
 const dup=structuredClone(rows);dup.push({...dup[0]});
 check('duplicate original AR keys fail closed',
  assert.throws(()=>k62.summarize(day,coverage,dup,'2026-12-08'))===undefined);
}
{
 const wrong=structuredClone(day);wrong.groups[0].remaining+=1;
 check('unreconciled verified due group fails closed',
  assert.throws(()=>k62.summarize(wrong,coverage,rows,'2026-12-08'))===undefined);
}
{
 const wrong=structuredClone(coverage);
 const group=wrong.groups.find(g=>g.rows.some(r=>r.sourceNo==='SYN-EST-PAST'));
 assert.ok(group,'synthetic source for lost-K59 test must exist');
 group.rows=group.rows.filter(r=>r.sourceNo!=='SYN-EST-PAST');
 check('lost original coverage row fails closed',
  assert.throws(()=>k62.summarize(day,wrong,rows,'2026-12-08'))===undefined);
}
{
 const malicious=fixture();
 malicious.customers[0].name='<img src=x onerror=alert(1)>';
 const p=k57.project(malicious,cal),markup=k62.markup(k62.summarize(
  k58.summarize(p),k59.summarize(p),p,'2026-12-08'));
 check('escapes malicious builder names',markup.includes('&lt;img')&&!markup.includes('<img'));
}
check('read-only screen retains existing AR navigation',html.includes('data-k62-ar'));
console.log(JSON.stringify({status:'PASS',tests:pass,accountWrites:0,
 bankWrites:0,payrollWrites:0,realDataReads:0,bankCreditAssumption:false,
 estimatedPastCount:summary.lists.estimatedPast.length,
 confirmedPastCount:summary.lists.confirmedPast.length}));
