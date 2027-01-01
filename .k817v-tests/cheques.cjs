'use strict';
// Synthetic K81.7U year boundary. The parent flag demonstrates the original
// failures on K81.7T. No site, storage, network or real ledger is involved.
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,boot,seed,record,ar,tickets,ticket,deposit,save,clear,cancel,summary,unchanged}
  =require(process.cwd()+'/.k817t-tests/fixture.cjs');
const {source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const end='2026-12-31',first='2027-01-01',today='2027-01-02',future='2027-01-03',shortYear='0027-01-01';
const clock=`{const D=Date,t=D.parse('2027-01-02T00:00:00+08:00');
  globalThis.Date=class extends D{constructor(...a){super(...(a.length?a:[t]))}static now(){return t}}}\n`;
const problem=/支票|日期|核對|票面|到期日|兌現|收票|年份/;
const stats={earlyCredits:0,shortYearCredits:0,cleanCredits:0,blocked:0,invalidRows:0,bankAlerts:0};
const paid=p=>p==='current'?[400,0,20395,5000,1]:[0,400,20395,5000,1];
const firstTicket=s=>tickets(s)[0];
const cash=(h,date=today)=>deposit(h,'settle',{date,fee:5});
async function open(s){
  const h=await boot(s,clock+source);
  assert.equal(h.call('businessDate'),today);
  assert.deepEqual(h.state(),s);assert.equal(h.commits.length,0);assert.deepEqual(h.prohibited,[]);
  return h;
}
async function reject(h,fn,pattern=problem){
  await unchanged(h,fn,pattern);stats.blocked++;
}
function invalid(h,id){
  const issue=h.call('receivableChequeIssue',ar,id);
  assert.match(issue,problem);
  const row=h.call('receivableChequeRows',ar).find(q=>q.id===id);
  assert.deepEqual([row.issue,row.reminderState,row.days],[issue,'invalid',null]);
  stats.invalidRows++;
}
function bankView(h,month,alert){
  const data=h.state(),store={getState:()=>data};
  for(const name of ['num','businessDate','receivableChequeRows','receivableChequeIssue',
      'receiptCashAmount','receiptSettlementAmount','employeeCashCollectionDate','employeeCashRecordIssue'])
    store[name]=(...a)=>h.call(name,...a);
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register(){}}};
  vm.runInNewContext(fs.readFileSync('assets/js/banks.js','utf8'),
    {window,document:{addEventListener(){}},console},{timeout:3000});
  const banks=window.KusheBanks,review=banks.receiptReview(data);
  assert.equal(review.chequeIssues.length,Number(alert));
  assert.equal(!!banks.periodNotice(review,month),alert);
  assert.equal(banks.periodNotice(review,'2026-11'),'');
  assert.deepEqual(data,h.state());
  if(alert)stats.bankAlerts++;
}
async function invalidYear(purpose){
  const h=await open(seed());
  const spec=ticket(h,purpose,'year',{receivedDate:shortYear,dueDate:shortYear});
  if(baseline){
    const q=await save(h,spec);
    await clear(h,q.id,cash(h,shortYear));
    assert.deepEqual(summary(h.state()),paid(purpose));stats.shortYearCredits++;
  }else{
    await reject(h,()=>save(h,spec));
    // An old pending ticket with the same date on both fields cannot be posted either.
    const q=await save(h,ticket(h,purpose,'year',{receivedDate:end,dueDate:first}));
    const copy=h.state();
    firstTicket(copy).receivedDate=firstTicket(copy).dueDate=shortYear;
    const z=await open(copy);
    invalid(z,q.id);
    await reject(z,()=>clear(z,q.id,cash(z,shortYear)));
    assert.deepEqual(z.state(),copy);
  }
}
async function dates(purpose){
  await invalidYear(purpose);
  // Each date can be the later one. Receiving a cheque after its face date is valid.
  for(const field of ['receivedDate','dueDate']){
    for(const value of ['2027-02-29','2027-01-00',shortYear]){
      const h=await open(seed()),spec=ticket(h,purpose,'input',{[field]:value});
      if(baseline&&value===shortYear)await save(h,spec);
      else await reject(h,()=>save(h,spec));
    }
    const h=await open(seed()),spec=ticket(h,purpose,'register',{receivedDate:end,dueDate:end,[field]:today});
    const {id}=await save(h,spec),pending=h.state();
    assert.deepEqual(summary(pending),[0,0,20000,5000,0]);
    if(field==='dueDate'){
      for(const [day,state,days] of [[end,'pending',2],[first,'upcoming',1],[today,'today',0],[future,'overdue',-1]]){
        const row=h.call('receivableChequeRows',ar,day)[0];
        assert.deepEqual([row.issue,row.reminderState,row.days],['',state,days]);
      }
    }
    for(const d of [end,first,' '+first,shortYear,future,'2027-02-29'])
      await reject(h,()=>clear(h,id,cash(h,d)));
    await malformedPending(pending,field,purpose,spec);
    const request=cash(h);
    await clear(h,id,request);
    assert.equal(h.commits.length,2);
    const z=await open(h.state());
    await unchanged(z,()=>clear(z,id,request));
    assert.equal(z.call('receivableChequeIssue',ar,id),'');
    assert.deepEqual(summary(z.state()),paid(purpose));
    bankView(z,'2027-01',false);stats.cleanCredits++;
    if(field==='dueDate')await malformedCleared(z,purpose,request);
    assert.deepEqual(h.prohibited,[]);
  }
}
async function malformedPending(pending,field,purpose,spec){
  const {id}=firstTicket(pending);
  for(const bad of [' '+today,today+' ', '\u3000'+today,[today],shortYear,'2027-02-29']){
    const copy=record(pending);firstTicket(copy)[field]=bad;
    const h=await open(copy);
    if(baseline&&bad!=='2027-02-29'){
      assert.equal(h.call('receivableChequeIssue',ar,id),'');
      if(bad===' '+today){
        if(field==='dueDate')assert.ok(Number.isNaN(h.call('receivableChequeRows',ar)[0].days));
        await clear(h,id,cash(h,end));
        const z=await open(h.state());assert.deepEqual(summary(z.state()),paid(purpose));
        bankView(z,'2026-12',false);stats.earlyCredits++;
      }
      continue;
    }
    invalid(h,id);
    await reject(h,()=>clear(h,id,cash(h,end)));
    await reject(h,()=>clear(h,id,cash(h,today)));
    await reject(h,()=>save(h,spec));
    await reject(h,()=>save(h,ticket(h,purpose,'edit'),id));
    await reject(h,()=>cancel(h,id));
    assert.deepEqual(h.state(),copy);assert.equal(h.commits.length,0);
  }
}
async function malformedCleared(h,purpose,request){
  const {id}=firstTicket(h.state());
  // A different bank may issue this same number when the original credit is sound.
  const second=await save(h,ticket(h,purpose,'second',{issuerBank:'合成B行'}));
  assert.equal(h.call('receivableChequeIssue',ar,second.id),'');
  for(const field of ['receivedDate','dueDate','clearedDate']){
    const copy=h.state(),q=firstTicket(copy),t=copy.bankTransactions[0];
    const r=purpose==='current'?copy.receipts[0]:copy.retentionReceipts[0];
    q[field]=' '+q[field];
    // Even matching copies in the receipt and bank cannot certify a malformed date.
    if(field==='dueDate')r.chequeDueDate=t.chequeDueDate=q.dueDate;
    if(field==='receivedDate')r.chequeReceivedDate=q.receivedDate;
    const z=await open(copy);
    if(baseline){
      assert.equal(z.call('receivableChequeIssue',ar,id),'');
      assert.equal(z.call('receivableChequeIssue',ar,second.id),'');
      bankView(z,'2027-01',field==='clearedDate');
    }else{
      invalid(z,id);invalid(z,second.id);
      bankView(z,'2027-01',true);
      await reject(z,()=>clear(z,id,request));
      await reject(z,()=>clear(z,second.id,cash(z)));
    }
    assert.deepEqual(z.state(),copy);assert.equal(z.commits.length,0);
  }
}
(async()=>{
  for(const purpose of ['current','retention'])await dates(purpose);
  assert.equal(stats.cleanCredits,4);
  assert.equal(stats.shortYearCredits,baseline?2:0);
  assert.equal(stats.earlyCredits,baseline?4:0);
  console.log(baseline?'BASELINE year-boundary issues reproduced':'PASS canonical cheque dates and replay checks',stats);
})().catch(e=>{console.error(e);process.exitCode=1});
