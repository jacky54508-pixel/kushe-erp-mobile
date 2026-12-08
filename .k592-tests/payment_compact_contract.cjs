'use strict';
/* K59.2 synthetic-only: no real user backups, tokens, network or finance writes. */
const assert=require('node:assert/strict');
const calendar=require('../assets/js/payment-calendar-k50.js');
const k57=require('../assets/js/payment-reality-k57.js');
const k58=require('../assets/js/payment-day-k58.js');
const k59=require('../assets/js/payment-coverage-k59.js');
const compact=require('../assets/js/payment-compact-k592.js');
let passes=0;
function check(name,test){assert.ok(Boolean(test),name);passes++;}
const rule=calendar.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',
  monthOffset:1,weekend:'none',reminderDays:3,note:'SYN-K592'});
function fixture(){
 const data={
 customers:[{id:'SYN-C',name:'虛構建商',paymentCalendar:rule}],
 projects:[{id:'SYN-P',name:'同名工地',customer:'SYN-C',
   paymentCalendarMode:'inherit',status:'進行中'},
   {id:'SYN-Q',name:'同名工地',customer:'SYN-C',
   paymentCalendarMode:'inherit',status:'進行中'}],
 billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[],
 invoices:[],payroll:[],commissions:[],salaryPayments:[]
 };
 function add(no,ar,issued,due,amount,received,project='SYN-P',verified=true){
  const bill='SYN-B-'+no;
  data.billings.push({id:bill,number:no,customer:'SYN-C',project,
    receivableId:ar,date:issued,retentionAmount:0,...(due?{dueDate:due}:{})});
  data.receivables.push({id:ar,billingId:bill,sourceNo:no,
    customer:'SYN-C',project,date:issued,amount,received,retention:0,retentionReceived:0});
  if(received){
    const receipt='SYN-R-'+ar,transaction='SYN-T-'+ar;
    data.receipts.push({id:receipt,receivableId:ar,amount:received,
      netAmount:received,fee:0,...(verified?{bankTransactionId:transaction}:{})});
    if(verified)data.bankTransactions.push({id:transaction,sourceType:'receipt',
      sourceId:receipt,receiptId:receipt,direction:'in',amount:received});
  }
 }
 add('SYN-SOON','SYN-AR1','2026-11-05','2026-12-09',20000,5000);
 add('SYN-OVERDUE','SYN-AR2','2026-11-06','2026-12-02',30000,0);
 add('SYN-CYCLE','SYN-AR3','2026-11-25','',40000,0);
 add('SYN-EST-OLD','SYN-AR4','2026-10-25','',5000,0);
 add('SYN-NODATE','SYN-AR5','2026-11-18','',6000,0);
 add('SYN-REVIEW','SYN-AR6','2026-11-06','2026-12-05',10000,1000,'SYN-P',false);
 add('SYN-SETTLED','SYN-AR7','2026-11-04','2026-12-05',9000,9000);
 add('SYN-SOON-P2','SYN-AR8','2026-11-07','2026-12-08',5000,0,'SYN-Q');
 return data;
}
const data=fixture(),snapshot=JSON.stringify(data);
const rows=k57.project(data,calendar,{today:'2026-12-07'});
const verified=k58.summarize(rows),coverage=k59.summarize(rows);
const s=compact.summarize(verified,coverage,'2026-12-07');
check('eight original fake receivables',rows.length===8);
check('this-month safe due amount including tentative off-cutoff 96000',s.month===9600000);
check('seven-day safe due amount 20000',s.soon===2000000);
check('confirmed overdue amount 30000',s.overdue===3000000);
check('estimated overdue 5000 never appears as confirmed overdue',
 s.overdueGroups.length===1&&s.overdueGroups[0].confirmed===true);
check('pre-cutoff invoice has an estimated date and no longer counts missing',s.missing===0);
check('missing bank-source record stays review',s.review===1);
check('same-name projects distinct by ID',s.soonGroups.length===2);
check('four separately verified source groups in month',s.monthGroups.length===4);
check('full source fixture remains unchanged',JSON.stringify(data)===snapshot);
const html=compact.markup(s);
check('exactly four buttons for four KPI filters',
 (html.match(/data-k592-select=/g)||[]).length===4);
check('expected money formatted only from K58 safe amounts',
 html.includes('NT$96,000')&&html.includes('NT$20,000')&&html.includes('NT$30,000'));
check('original K59.1 full review remains reachable',html.includes('data-k592-original'));
check('date-card drilldown retains original bill numbers',
 html.includes('SYN-SOON')&&html.includes('SYN-OVERDUE')&&html.includes('SYN-NODATE'));
check('unverified source never appears in confirmed money groups',!html.includes('SYN-REVIEW'));
check('K59.2 has no billing or bank writing controls',
 !/<form|<input|type="submit"|data-edit|data-delete/.test(html));
{
 const older=compact.summarize(verified,coverage,'2026-11-30');
 check('older schedule-estimated date never counted overdue',
 older.overdueGroups.every(x=>x.confirmed));
}
{
 const bad=structuredClone(verified);
 bad.groups[0].remaining=Number.MAX_SAFE_INTEGER;
 let stopped=false;try{compact.summarize(bad,coverage,'2026-12-07');}catch(_){stopped=true;}
 check('unsafe money fails closed',stopped);
}
{
 let stopped=false;try{compact.summarize(verified,coverage,'2026-02-30');}catch(_){stopped=true;}
 check('impossible current date fails closed',stopped);
}
{
 const bad=structuredClone(coverage);
 bad.groups[0].rows=bad.groups[0].rows.filter(r=>r.id!=='SYN-AR1');
 let stopped=false;try{compact.summarize(verified,bad,'2026-12-07');}catch(_){stopped=true;}
 check('K57/K58 original mismatch fails closed',stopped);
}
{
 const malicious=fixture();malicious.customers[0].name='<img src=x onerror=alert(1)>';
 const fake=k57.project(malicious,calendar,{today:'2026-12-07'});
 const body=compact.markup(compact.summarize(k58.summarize(fake),k59.summarize(fake),'2026-12-07'));
 check('customer markup escaped',body.includes('&lt;img')&&!body.includes('<img'));
}
check('unavailable verified source never displays fabricated zero',compact.markup(null).includes('停止金額預估')&&!compact.markup(null).includes('NT$0'));
console.log(JSON.stringify({status:'PASS',tests:passes,externalWrites:0,source:'K57/K58/K59 only synthetic input'}));
