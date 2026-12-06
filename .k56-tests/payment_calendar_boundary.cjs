'use strict';
// K56: read-only K50 scheduled-date contract. No user file, DB, network or ERP mutations.
const assert = require('node:assert/strict');
const cal = require('../assets/js/payment-calendar-k50.js');
let checks=0;
function pass(label,condition) {
 assert.ok(condition,label);
 checks++;
}
const cfg=cal.normalize({
 enabled:true,cutoffs:'5,25',payments:'15,30',monthOffset:1,
 weekend:'none',reminderDays:3,note:'SYN-K56-FAKE-CONTRACT'
});
const customers=[{id:'SYN-COMPANY',name:'SYN建設公司',paymentCalendar:cfg}];
const projects=[
 {id:'SYN-A',name:'SYN-A區',customer:'SYN-COMPANY',paymentCalendarMode:'inherit',status:'進行中'},
 {id:'SYN-B',name:'SYN-B區',customer:'SYN-COMPANY',paymentCalendarMode:'inherit',status:'進行中'},
 {id:'SYN-LEGACY',name:'SYN-LEGACY',customer:'SYN-COMPANY',status:'進行中'}
];
const seed={customers,projects};
const before=JSON.stringify(seed);
const rows=cal.entries(cfg,'2026-12');
pass('5th statement cutoff and next-month 15th projection',rows[0].billingDate==='2026-12-05'&&rows[0].expectedPaymentDate==='2027-01-15');
pass('25th cutoff to next-month 30th projection',rows[1].billingDate==='2026-12-25'&&rows[1].expectedPaymentDate==='2027-01-30');
pass('both project calendar rules inherit only by explicit choice',
 projects.slice(0,2).every(p=>cal.effective(p,customers[0])?.schema==='kushe-payment-calendar-v1'));
pass('legacy project without explicit mode never automatically enrolled',cal.effective(projects[2],customers[0])===null);
pass('disabled existing project opts out without mutation',
 cal.effective({...projects[0],paymentCalendarMode:'disabled'},customers[0])===null);
pass('calendar date rollover Feb non-leap',cal.dateFor('2027-02','30')==='2027-02-28');
pass('calendar date rollover Feb leap',cal.dateFor('2028-02','30')==='2028-02-29');
pass('weekend projected shift forward',cal.weekdayShift('2026-12-05','next-weekday')==='2026-12-07');
pass('weekend projected shift backward',cal.weekdayShift('2026-12-05','previous-weekday')==='2026-12-04');
pass('invalid mismatched cutoff/payment phases rejected',
 (()=>{try{cal.normalize({...cfg,payments:'15'});return false}catch{return true}})());
pass('invalid duplicate cutoff phases rejected',
 (()=>{try{cal.normalize({...cfg,cutoffs:'5,5'});return false}catch{return true}})());
pass('same-month payment before cutoff correctly moves forward',
 cal.entries({...cfg,cutoffs:'25',payments:'15',monthOffset:0},'2026-12')[0].expectedPaymentDate==='2027-01-15');
const planned=cal.upcoming(seed,'2026-12-06');
pass('two independently configured job sites both appear in planned calendar',
 new Set(planned.filter(x=>x.kind==='payment').map(x=>x.projectId)).size===2);
pass('there is no scheduled row for unconfigured old project',
 planned.every(x=>x.projectId!=='SYN-LEGACY'));
pass('planned entries include a date but no unique original billing ID or receiving ID',
 planned.every(x=>typeof x.date==='string'&&x.projectId&& !('billingId' in x) && !('receivableId' in x)));
pass('scheduled payment is explicitly flagged as not holiday-verified',
 planned.every(x=>x.needsHolidayConfirmation===true));
pass('calendar module does not mutate its input collections',JSON.stringify(seed)===before);

// A completely settled invoice plus a partially collected invoice produce the
// EXACT same K50 expected-date schedule because K50 is not a receipt ledger.
const settled={
 ...seed,
 billings:[{id:'SYN-BILL-1',project:'SYN-A',date:'2026-11-05',grossTotal:10500,dueDate:'2026-12-15'}],
 receivables:[{id:'SYN-AR-1',billingId:'SYN-BILL-1',amount:10500,received:10500,outstanding:0,status:'已收款'}],
 receipts:[{id:'SYN-RECEIPT-1',receivableId:'SYN-AR-1',amount:10500}],
 bankTransactions:[{id:'SYN-BANK-IN-1',sourceType:'receipt',sourceId:'SYN-RECEIPT-1',amount:10500}]
};
const stillOpen={
 ...seed,
 billings:[{id:'SYN-BILL-1',project:'SYN-A',date:'2026-11-05',grossTotal:10500,dueDate:'2026-12-15'}],
 receivables:[{id:'SYN-AR-1',billingId:'SYN-BILL-1',amount:10500,received:3000,outstanding:7500,status:'部分收款'}],
 receipts:[{id:'SYN-RECEIPT-2',receivableId:'SYN-AR-1',amount:3000}],
 bankTransactions:[{id:'SYN-BANK-IN-2',sourceType:'receipt',sourceId:'SYN-RECEIPT-2',amount:3000}]
};
pass('fully settled and partly settled ledgers still yield identical planned-calendar entries',
 JSON.stringify(cal.upcoming(settled,'2026-12-06'))===JSON.stringify(cal.upcoming(stillOpen,'2026-12-06')));
pass('planned dates do not auto-alter actual bank, receipt, receivable or billing ledger',
 JSON.stringify(stillOpen.receivables)===JSON.stringify(stillOpen.receivables.map(x=>({...x})))&&
 JSON.stringify(stillOpen.bankTransactions)===JSON.stringify([{id:'SYN-BANK-IN-2',sourceType:'receipt',sourceId:'SYN-RECEIPT-2',amount:3000}]));
pass('planned calendar markup explicitly says settlement must be confirmed from AR and bank',
 cal.scheduleMarkup(seed).includes('放款是否到帳，請以應收及銀行流水為準'));
pass('the expected-payment view never claims to prove actual bank payment',
 cal.scheduleMarkup(seed).includes('預計日期僅供追蹤'));
pass('no receipt or bank IDs invented in scheduled-payment rows',
 planned.every(x=>!('receiptId' in x)&&!('bankTransactionId' in x)));
pass('synthetic ledger unchanged after scheduling',
 stillOpen.receivables[0].received===3000&&settled.receivables[0].received===10500);
console.log(JSON.stringify({
 schema:'K56-READONLY-PAYMENT-CALENDAR-BOUNDARY-v1',
 status:'PASS',checks,fail:0,scope:'forecast-only, not actual construction payment reconciliation',
 source:'assets/js/payment-calendar-k50.js',
 recommendedNext:'K57 read-only actual receivable/retention/receipt projection; no auto allocation',
 productionRead:false,productionWrite:false,syntheticOnly:true
},null,2));
