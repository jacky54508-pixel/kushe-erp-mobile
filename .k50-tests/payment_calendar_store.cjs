'use strict';
const assert=require('node:assert/strict');
const cal=require('../assets/js/payment-calendar-k50.js');
const {boot,newSeed,record}=require('../.k46-tests/store_fixture.cjs');
const terms={enabled:true,cutoffs:'5,25',payments:'15,30',monthOffset:1,weekend:'none',reminderDays:3,note:'SYN-K50'};
const cfg=cal.normalize(terms);
assert.equal(cfg.schema,'kushe-payment-calendar-v1');
assert.deepEqual(cal.entries(cfg,'2026-12').map(x=>[x.billingDate,x.expectedPaymentDate]),
 [['2026-12-05','2027-01-15'],['2026-12-25','2027-01-30']]);
assert.equal(cal.dateFor('2027-02','30'),'2027-02-28');
assert.equal(cal.dateFor('2028-02','30'),'2028-02-29');
assert.equal(cal.weekdayShift('2026-12-05','previous-weekday'),'2026-12-04');
assert.equal(cal.weekdayShift('2026-12-05','next-weekday'),'2026-12-07');
assert.equal(cal.entries(cal.normalize({...terms,cutoffs:'25',payments:'15',monthOffset:0}),'2026-12')[0].expectedPaymentDate,'2027-01-15');
for(const input of [{...terms,cutoffs:'5,25',payments:'15'}, {...terms,cutoffs:'5,5'}, {...terms,monthOffset:-1},
  {...terms,reminderDays:31},{...terms,cutoffs:'32'}])assert.throws(()=>cal.normalize(input));
assert.equal(cal.effective({},{}),null,'legacy project without a customer rule remains unset');
assert.equal(cal.effective({paymentCalendarMode:'disabled'},{paymentCalendar:cfg}),null);
assert(cal.fields({},'project',true).includes('尚未設定（保留舊案場）'),'legacy project UI shows opt-in choice');
const reminders=cal.upcoming({customers:[{id:'C',paymentCalendar:cfg}],
 projects:[{id:'P',customer:'C',name:'SYN-K50',paymentCalendarMode:'inherit',status:'進行中'}]},'2026-12-05');
assert(reminders.some(r=>r.kind==='payment'&&r.date==='2026-12-15'),
  'December must show payment date originating from November billing');
assert.equal(cal.upcoming({customers:[{id:'C',paymentCalendar:cfg}],
 projects:[{id:'P',customer:'C',name:'LEGACY',status:'進行中'}]},'2026-12-05').length,0,
 'legacy project remains without reminders until explicitly configured');
assert.deepEqual(cal.effective({paymentCalendarMode:'inherit'},{paymentCalendar:cfg}),cfg);
assert.equal(cal.scheduleMarkup({customers:[],projects:[]}).includes('尚未設定'),true);

async function run(){
 const seed=newSeed(),customer=record(seed.customers[0]),project=record(seed.projects.find(x=>x.customer===customer.id));
 assert(project,'existing linked synthetic project');
 const c=await boot(seed),original=c.state(),billings=original.billings,receivables=original.receivables;
 const changed=await c.call('saveCustomer',{...customer,paymentCalendarMode:'override',paymentCalendar:cfg},customer.id);
 assert.deepEqual(record(changed.paymentCalendar),cfg);
 const oldProject=c.state().projects.find(x=>x.id===project.id);
 assert.equal(oldProject.paymentCalendarMode,undefined,'existing projects must not be backfilled');
 assert.equal(cal.effective(oldProject,c.state().customers.find(x=>x.id===customer.id)),null,'old project must stay unconfigured');
 assert.deepEqual(c.state().billings,billings,'customer update must not rewrite billing');
 assert.deepEqual(c.state().receivables,receivables,'customer update must not rewrite AR');
 const unchanged=await c.call('saveProject',{...project,paymentCalendarMode:'unset'},project.id);
 assert.equal(Object.prototype.hasOwnProperty.call(unchanged,'paymentCalendarMode'),false,'saving unrelated legacy fields cannot enroll project');
 const saved=await c.call('saveProject',{...project,paymentCalendarMode:'inherit'},project.id);
 assert.equal(saved.paymentCalendarMode,'inherit');
 const now=c.state(),resolved=cal.effective(saved,now.customers.find(x=>x.id===customer.id));
 assert.equal(resolved.cutoffs,'5,25');
 const override=cal.normalize({...terms,cutoffs:'10',payments:'20'});
 await c.call('saveProject',{...saved,paymentCalendarMode:'override',paymentCalendar:override},project.id);
 let current=c.state();
 assert.equal(current.projects.find(x=>x.id===project.id).paymentCalendar.cutoffs,'10');
 assert.deepEqual(current.billings,billings);
 assert.deepEqual(current.receivables,receivables);
 await c.call('saveProject',{...current.projects.find(x=>x.id===project.id),paymentCalendarMode:'disabled'},project.id);
 current=c.state();
 assert.equal(cal.effective(current.projects.find(x=>x.id===project.id),current.customers.find(x=>x.id===customer.id)),null);
 assert.deepEqual(current.salaryPayments,original.salaryPayments);
 assert.deepEqual(current.bankTransactions,original.bankTransactions);
 assert.deepEqual(c.prohibited,[]);
 const reload=await boot(current);
 assert.deepEqual(reload.state(),current);
 console.log(JSON.stringify({status:'PASS',cases:'date rollover, weekend, manual controls, inheritance, override, disable, reload',externalWrites:0}));
}
run().catch(e=>{console.error(e);process.exitCode=1});
