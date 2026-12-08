'use strict';
/* K61: full K50 → K57 → K58 → K59 → K59.2 synthetic-only proof.
   No user backup, real builders, production DB, writers, tokens, or network. */
const assert=require('node:assert/strict');
const cal=require('../assets/js/payment-calendar-k50.js');
const k57=require('../assets/js/payment-reality-k57.js');
const k58=require('../assets/js/payment-day-k58.js');
const k59=require('../assets/js/payment-coverage-k59.js');
const compact=require('../assets/js/payment-compact-k592.js');
let passed=0;
function check(name,condition){assert.ok(Boolean(condition),name);passed++}
const single=cal.normalize({enabled:true,cutoffs:'10',payments:'30',monthOffset:0,
 weekend:'none',reminderDays:3,note:'SYN-K61'});
const alternative=cal.normalize({enabled:true,cutoffs:'25',payments:'15',monthOffset:1,
 weekend:'none',reminderDays:3,note:'SYN-K61-OVERRIDE'});
const legacy={id:'SYN-P-LEGACY',name:'合成舊案場',customer:'SYN-C-MAIN',status:'進行中'};
const inherit={id:'SYN-P-INHERIT',name:'合成沿用案場',customer:'SYN-C-MAIN',
 paymentCalendarMode:'inherit',status:'進行中'};
const over={id:'SYN-P-OVERRIDE',name:'合成自行訂定',customer:'SYN-C-MAIN',
 paymentCalendarMode:'override',paymentCalendar:alternative,status:'進行中'};
const disabled={id:'SYN-P-DISABLED',name:'合成停用案場',customer:'SYN-C-MAIN',
 paymentCalendarMode:'disabled',status:'進行中'};
const unknown={id:'SYN-P-UNKNOWN',name:'合成無設定案場',customer:'SYN-C-NONE',status:'進行中'};
const builder={id:'SYN-C-MAIN',name:'合成建商',paymentCalendar:single};
const noBuilder={id:'SYN-C-NONE',name:'合成無週期建商'};
const suggest=(p=legacy,c=builder,d='2026-12-08')=>cal.propose(p,c,d);

check('legacy project master remains opt-in; effective unchanged',
  !Object.hasOwn(legacy,'paymentCalendarMode')&&cal.effective(legacy,builder)===null);
const proposed=suggest();
check('issue before 10th gives next cutoff 12/10 + same-month payment 12/30',
 proposed.billingDate==='2026-12-10'&&proposed.expectedPaymentDate==='2026-12-30'&&
 proposed.provisional===true&&!proposed.exactCutoff);
check('exact cutoff retains date but never a guaranteed payment',
 suggest(inherit,builder,'2026-12-10').expectedPaymentDate==='2026-12-30'&&
 suggest(inherit,builder,'2026-12-10').provisional===false);
check('after cutoff rolls safely to next January cycle',
 suggest(inherit,builder,'2026-12-11').billingDate==='2027-01-10'&&
 suggest(inherit,builder,'2026-12-11').expectedPaymentDate==='2027-01-30');
check('project override takes precedence over builder calendar',
 suggest(over,builder,'2026-12-08').billingDate==='2026-12-25'&&
 suggest(over,builder,'2026-12-08').expectedPaymentDate==='2027-01-15');
check('explicitly disabled project never receives customer proposal',
 suggest(disabled)===null);
check('explicit unset choice never silently enrolls',
 suggest({...legacy,paymentCalendarMode:'unset'})===null);
check('no builder rule always remains date missing',suggest(unknown,noBuilder)===null);
check('invalid date fails closed without a forecast',suggest(legacy,builder,'2026-02-30')===null);
check('bad customer rule fails closed',suggest(legacy,{...builder,paymentCalendar:{enabled:true,cutoffs:'50',payments:'30',monthOffset:0}})===null);
const unsorted=cal.normalize({enabled:true,cutoffs:'25,5',payments:'30,15',
 monthOffset:1,weekend:'none',reminderDays:3});
check('unsorted configured cutoffs select earliest valid deadline',
 suggest(legacy,{...builder,paymentCalendar:unsorted},'2026-12-02').billingDate==='2026-12-05');
const leap=cal.normalize({enabled:true,cutoffs:'EOM',payments:'EOM',monthOffset:0,
 weekend:'none',reminderDays:3});
check('leap-year end of month remains valid',
 suggest(legacy,{...builder,paymentCalendar:leap},'2028-02-20').expectedPaymentDate==='2028-02-29');

function fixture(){
 const data={
   customers:[builder,noBuilder],projects:[legacy,inherit,over,disabled,unknown],
   billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[],
   payroll:[],salaryPayments:[],invoices:[],audit:[],bankAccounts:[]
 };
 function add(number,project,issued,amount,received=0,due=''){
   const bill='SYN-B-'+number,ar='SYN-AR-'+number,
    customer=project.customer;
   data.billings.push({id:bill,number,receivableId:ar,date:issued,
     project:project.id,customer,retentionAmount:0,...due?{dueDate:due}:{}});
   data.receivables.push({id:ar,billingId:bill,sourceNo:number,date:issued,
     project:project.id,customer,amount,received,retention:0,retentionReceived:0});
   return {bill,ar};
 }
 add('SYN-LEGACY',legacy,'2026-12-08',273000);
 add('SYN-CONTRACT',legacy,'2026-12-08',12000,0,'2026-12-26');
 add('SYN-INHERIT',inherit,'2026-12-11',8000);
 add('SYN-OVERRIDE',over,'2026-12-08',9000);
 add('SYN-DISABLED',disabled,'2026-12-08',1000);
 add('SYN-UNKNOWN',unknown,'2026-12-08',7000);
 add('SYN-REVIEW',inherit,'2026-12-08',5000,1000);
 const settled=add('SYN-SETTLED',inherit,'2026-12-08',500,500,'2026-12-30');
 data.receipts.push({id:'SYN-R-S',receivableId:settled.ar,amount:500,
   netAmount:500,fee:0,bankTransactionId:'SYN-T-S'});
 data.bankTransactions.push({id:'SYN-T-S',sourceType:'receipt',sourceId:'SYN-R-S',
   receiptId:'SYN-R-S',direction:'in',amount:500});
 return data;
}
const data=fixture(),original=JSON.stringify(data);
const rows=k57.project(data,cal,{today:'2026-12-08'});
const byNo=(no)=>rows.find(r=>r.sourceNo===no);
check('each original bill produces independent K57 row',rows.length===8);
const invoice=byNo('SYN-LEGACY');
check('previously missing 273k bill has projected Dec 30, not written to the bill',
 invoice.outstanding===273000&&invoice.dueDate==='2026-12-30'&&
 invoice.cycleCutoffDate==='2026-12-10'&&invoice.cycleProvisional&&
 invoice.dueKind==='建商週期預估'&&!invoice.dueConfirmed);
check('legacy record still has neither dueDate nor calendar mode in source data',
 !Object.hasOwn(data.billings[0],'dueDate')&&!Object.hasOwn(legacy,'paymentCalendarMode'));
const contract=byNo('SYN-CONTRACT');
check('manual source due date always overrides proposal',
 contract.dueConfirmed&&contract.dueDate==='2026-12-26'&&
 contract.cycleCutoffDate===''&&contract.cycleNote==='');
check('inherited next-month estimate and override remain distinct',
 byNo('SYN-INHERIT').dueDate==='2027-01-30'&&
 byNo('SYN-OVERRIDE').dueDate==='2027-01-15');
check('disabled and unconfigured unknown remain date-missing',
 byNo('SYN-DISABLED').dueDate===''&&byNo('SYN-UNKNOWN').dueDate==='');
check('unverified receipt source is reviewed, never counted as bank cash',
 byNo('SYN-REVIEW').status==='待核對');
const verified=k58.summarize(rows),coverage=k59.summarize(rows);
const summary=compact.summarize(verified,coverage,'2026-12-08');
check('month KPI includes only verified uncollected 273k + 12k, never other months',
 summary.month===28500000);
check('no duplicate or retention counted in this-month KPI',summary.monthGroups.length===2);
check('confirmed overdue remains zero despite projected date info',summary.overdue===0);
check('actual bank-settled bill is excluded from future due totals',
 verified.settled.some(r=>r.sourceNo==='SYN-SETTLED'));
check('unconfirmed builder estimate excluded from confirmed overdue',
 verified.groups.filter(r=>r.confirmed).every(r=>r.remaining!==273000));
check('unknown dates still count as missing, unverified amount as review',
 coverage.missing===2&&coverage.review===1&&coverage.settled===1);
check('K58/K59 reflect the same 8 original financial sources',
 verified.groups.flatMap(g=>g.records).some(r=>r.sourceNo==='SYN-LEGACY')&&
 coverage.groups.flatMap(g=>g.rows).some(r=>r.sourceNo==='SYN-LEGACY'));
check('K57/K58/K59/K59.2 identify cutoff suggestion in each drilldown',
 [k57.markup(data,cal,{today:'2026-12-08'}),k58.markup(verified),
  k59.markup(coverage),compact.markup(summary)]
 .every(html=>html.includes('建議請款批次')&&html.includes('2026-12-10')));
const preview=cal.scheduleMarkup(data);
check('K50 displays legacy project opt-in review without adding configured reminders',
 preview.includes('合成舊案場')&&preview.includes('尚未確認沿用建商週期'));
check('original K50 upcoming enrollment remains opt-in only',
 cal.upcoming({customers:[builder],projects:[legacy]},'2026-12-08').length===0);
check('no business state mutated anywhere in K50 → K59.2 pipeline',JSON.stringify(data)===original);
check('no HTML forms submit payments or bank writes from K61 views',
 ![k57.markup(data,cal),k58.markup(verified),k59.markup(coverage),
  compact.markup(summary)].some(h=>/<form\b|type="submit"|data-delete|data-save/.test(h)));

console.log(JSON.stringify({status:'PASS',tests:passed,revision:'synthetic-only',network:0,
  actualDataReads:0,storeWrites:0,expectedLegacyForecast:'2026-12-30',
  safeMonthlyAmount:summary.month/100}));
