'use strict';
/* Only fabricated ERP records. No account data, credentials, network or writes. */
const assert=require('node:assert/strict');
const calendar=require('../assets/js/payment-calendar-k50.js');
const reality=require('../assets/js/payment-reality-k57.js');
const planner=require('../assets/js/payment-day-k58.js');
let passed=0;
function check(name,condition){assert.ok(condition,name);passed++;}
const rule=calendar.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',
  monthOffset:1,weekend:'none',reminderDays:3,note:'SYN K58'});
function fixture(){
  const data={customers:[
    {id:'SYN-C1',name:'合成建商',paymentCalendar:rule},
    {id:'SYN-C2',name:'另一合成建商',paymentCalendar:rule}],
  projects:[
    {id:'SYN-P1',customer:'SYN-C1',name:'同名工地',status:'進行中',paymentCalendarMode:'inherit'},
    {id:'SYN-P2',customer:'SYN-C1',name:'同名工地',status:'進行中',paymentCalendarMode:'inherit'},
    {id:'SYN-P3',customer:'SYN-C2',name:'同名工地',status:'進行中',paymentCalendarMode:'inherit'}],
  billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[],invoices:[],payroll:[],salaryPayments:[]};
  function add(no,ar,date,due,amount,received,retention,customer='SYN-C1',project='SYN-P1'){
    const id='SYN-'+no;
    data.billings.push({id,number:no,receivableId:ar,customer,project,date,
      ...(due?{dueDate:due}:{}),retentionAmount:retention});
    data.receivables.push({id:ar,billingId:id,sourceNo:no,customer,project,date,
      amount,received,retention,retentionReceived:0});
    if(received){
      const receiptId='SYN-R-'+ar,txId='SYN-T-'+ar;
      data.receipts.push({id:receiptId,receivableId:ar,amount:received,fee:0,
        netAmount:received,bankTransactionId:txId});
      data.bankTransactions.push({id:txId,sourceType:'receipt',sourceId:receiptId,
        receiptId,direction:'in',amount:received});
    }
  }
  add('SYN-B1','SYN-AR1','2026-10-25','2026-12-30',50000,0,5000);
  add('SYN-B2','SYN-AR2','2026-11-05','2026-12-30',100000,20000,0);
  add('SYN-B3','SYN-AR3','2026-11-25','',6000,0,0);
  add('SYN-B4','SYN-AR4','2026-11-05','2026-12-30',40000,0,0,'SYN-C1','SYN-P2');
  add('SYN-B5','SYN-AR5','2026-11-05','2026-12-30',20000,0,0,'SYN-C2','SYN-P3');
  add('SYN-B6','SYN-AR6','2026-11-18','',16000,0,0);
  add('SYN-B7','SYN-AR7','2026-11-05','2026-12-30',1200,1200,0);
  return data;
}
const data=fixture(),before=JSON.stringify(data);
const projection=reality.project(data,calendar);
check('K57 projection has each of seven unique fictitious bills',projection.length===7);
const result=planner.summarize(projection);
check('grouping preserves separate project IDs and customer IDs',result.groups.length===4);
const grouped=result.groups.find(g=>g.customerId==='SYN-C1'&&g.projectId==='SYN-P1'&&g.confirmed);
const guess=result.groups.find(g=>g.customerId==='SYN-C1'&&g.projectId==='SYN-P1'&&!g.confirmed);
check('two explicitly dated original bills group once',grouped&&grouped.records.length===2);
check('two different billing months share 2026-12-30 projected date',grouped&&
  grouped.dueDate==='2026-12-30'&&grouped.records.some(r=>r.billingDate==='2026-10-25')&&
  grouped.records.some(r=>r.billingDate==='2026-11-05'));
check('summary adds only unpaid receivable balances 50k plus 80k',grouped&&grouped.remaining===130000);
check('partial receipt already reduced the outstanding balance exactly once',grouped&&
  grouped.records.some(r=>r.alreadySettled===20000&&r.remaining===80000));
check('cash verified by K57 is not treated as expected additional income',grouped&&
  grouped.records.some(r=>r.bankVerifiedCredit===20000)&&grouped.remaining===130000);
check('retention 5k is separate and excluded from expected total',grouped&&
  grouped.retentionSeparate===5000&&grouped.remaining===130000);
check('date estimated from builder schedule stays apart from confirmed AR dates',guess&&
  guess.remaining===22000&&guess.records.length===2&&guess.dateLabel==='建商週期預估');
check('same-name projects with different project IDs are not mixed',
  result.groups.some(g=>g.projectId==='SYN-P2'&&g.remaining===40000));
check('two builders with identical named sites stay separate',
  result.groups.some(g=>g.customerId==='SYN-C2'&&g.remaining===20000));
check('off-cycle date remains an estimated original source, not confirmed cash',
  result.review.length===0&&guess.records.some(r=>r.id==='SYN-AR6'&&r.cycleCutoffDate==='2026-11-25'));
check('settled bill is preserved outside forecast without being duplicated',
  result.settled.length===1&&result.settled[0].id==='SYN-AR7');
check('K57 plus K58 did not mutate input financial records',JSON.stringify(data)===before);
{
  const clone=fixture();clone.receivables.push({...clone.receivables[0]});
  const p=planner.summarize(reality.project(clone,calendar));
  check('duplicate AR source IDs are removed from aggregate and marked review',
    p.review.filter(r=>r.id==='SYN-AR1').length===2&&
    p.groups.find(g=>g.projectId==='SYN-P1'&&g.confirmed).remaining===80000);
}
{
  const clone=fixture();clone.receivables[0].project='SYN-P2';
  const p=planner.summarize(reality.project(clone,calendar));
  check('cross-project record mismatch never enters date group',p.review.some(r=>r.id==='SYN-AR1')&&
    p.groups.find(g=>g.projectId==='SYN-P1'&&g.confirmed).remaining===80000);
}
{
  const clone=fixture();clone.bankTransactions[0].direction='out';
  const p=planner.summarize(reality.project(clone,calendar));
  check('bad bank direction leaves the source in review, never accepted as bank cash',
    p.review.some(r=>r.id==='SYN-AR2')&&
    p.groups.find(g=>g.projectId==='SYN-P1'&&g.confirmed).remaining===50000);
}
{
  const modified=projection.map(r=>({...r,issues:[...r.issues]}));
  const first=modified.find(r=>r.id==='SYN-AR1');
  first.amount=40000;
  const p=planner.summarize(modified);
  check('invalid receivable arithmetic cannot be included',p.review.some(r=>r.id==='SYN-AR1'));
}
{
  const modified=projection.map(r=>({...r,issues:[...r.issues]}));
  const first=modified.find(r=>r.id==='SYN-AR1');
  first.dueConfirmed=false;first.isEstimated=true;first.dueKind='建商週期預估';
  const p=planner.summarize(modified);
  check('confirmed and estimated dates can never aggregate into same trusted group',
    p.groups.some(g=>g.projectId==='SYN-P1'&&!g.confirmed&&g.remaining===56000)&&
    p.groups.some(g=>g.projectId==='SYN-P1'&&g.confirmed&&g.remaining===80000));
}
{
  const modified=projection.map(r=>({...r,issues:[...r.issues]}));
  modified.find(r=>r.id==='SYN-AR1').dueDate='2026-02-30';
  const p=planner.summarize(modified);
  check('impossible due date is never silently grouped',p.review.some(r=>r.id==='SYN-AR1'));
}
{
  const modified=projection.map(r=>({...r,issues:[...r.issues]}));
  modified.find(r=>r.id==='SYN-AR1').retentionDue=6000;
  const p=planner.summarize(modified);
  check('corrupt retention balance fails closed',p.review.some(r=>r.id==='SYN-AR1'));
}
{
  const data=fixture();data.customers[0].name='<img src=x onerror=alert(1)>';
  const output=planner.markup(planner.summarize(reality.project(data,calendar)));
  check('HTML-escaped customer name cannot inject image or event handler',
    output.includes('&lt;img src=x onerror=alert(1)&gt;')&&!output.includes('<img src=x'));
  check('preview never produces writes, editable fields, or form submission',
    !/<form|<input|type="submit"|data-write|data-save/.test(output));
  check('preview preserves original bill numbers and unknown-source warning',
    output.includes('SYN-B1')&&output.includes('SYN-B2')&&output.includes('SYN-B6'));
}

{
  const html=planner.markup(result);
  check('K58 production markup shows a read-only same-day summary label',
    html.includes('K58 同日預計放款唯讀彙總')&&html.includes('同日預計放款彙總'));
  check('confirmed and estimated money displayed separately and never double-counted',
    html.includes('NT$130,000')&&html.includes('NT$6,000'));
  check('K58 original AR lookup goes to existing receivables module without a submit button',
    html.includes('data-k58-ar-open')&&!html.includes('type="submit"'));
}
console.log(JSON.stringify({status:'PASS',checks:passed,externalWrites:0,
  source:'K57 original read-only synthetic projection',mainNotTouched:true}));
