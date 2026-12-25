'use strict';
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,boot,seed,record,bank,alt,ar,tickets,ticket,deposit,save,clear,cancel,
  summary,unchanged,reload}=require('./fixture.cjs');
const oct='2026-10',nov='2026-11',dec='2026-12';
const money=text=>String(text).includes('待核對')?NaN:Number(String(text).replace(/[^0-9-]/g,''));
const card=(html,key)=>money(html.split('data-kpi="reports.'+key+'"')[1].match(/<strong>(.*?)<\/strong>/)[1]);

// Run the production UI readers on the same snapshot. Expose private bank
// selectors only in memory to check both month filtering and stored totals.
function ui(h,data){
  const store={getState:()=>data,load:async()=>{}};
  const methods=[
    'num','employeeCashCollectionDate','employeeCashRecordIssue','businessDate','materialLineAmount',
    'monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState',
    'invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost',
    'projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount',
    'receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows'
  ];
  if(!baseline)methods.push('receivableChequeIssue');
  for(const method of methods)store[method]=(...args)=>h.call(method,...args);
  const providers={},nodes=new Map(),document={
    addEventListener(){},querySelectorAll(){return[]},
    querySelector(q){
      if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});
      return nodes.get(q);
    }
  };
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{
    register:(k,v)=>providers[k]=v,attrs:()=>'',
    model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}
  }};
  const ctx=vm.createContext({window,document,console,setInterval(){}});
  for(const file of ['project-history-k36','retention-claims','receivable-cheques','dashboard','payables',
      'banks','projects','billing-allowance-ui','billing','reports']){
    const script=fs.readFileSync('assets/js/'+file+'.js','utf8').replace('window.KusheBanks = {',
      'window.KusheBanks = {bankMonthView,bankReconciliationView,reconciliationVisibleItems,reconciliationFilters,');
    vm.runInContext(script,ctx,{timeout:3000,filename:file+'.js'});
  }
  return {providers,nodes,...window};
}

async function review(h,check){
  const data=h.state(),before=record(data);
  await unchanged(h,async()=>{
    const u=ui(h,data),banks=u.KusheBanks;
    await u.KusheReports.activate();
    const review=banks.receiptReview(data);
    const reconciliation=banks.bankReconciliationView(data,review);
    function read(month){
      u.nodes.get('#reportsMonth').onchange({target:{value:month}});
      const html=u.nodes.get('#reportsApp').innerHTML;
      const snap=u.KusheDashboard.readSnapshot(month);
      const ledger=banks.bankMonthView(data,month);
      const notice=banks.periodNotice(snap.periodReview,month);
      assert.ok(Object.is(card(html,'received'),snap.collected));
      assert.ok(Object.is(card(html,'ar'),snap.outstandingAR));
      if(notice)assert.ok(html.includes(notice));
      else assert.doesNotMatch(html,/data-period-review/);
      assert.equal(!!banks.periodNotice(review,month,true),!!notice);
      banks.reconciliationFilters.month=month;
      const alerts=banks.reconciliationVisibleItems(reconciliation).filter(r=>r.statusGroup==='abnormal');
      return {snap,notice,alerts,ledger:[ledger.monthOpening,ledger.monthIncome,ledger.monthClosing],
        principal:u.providers.reports.read('received').rows,details:u.providers.ar.read('cash',{month}).rows};
    }
    check(read,reconciliation,review);
    assert.deepEqual(data,before);
  });
}

async function normal(h,A,B,company){
  const a=A?1200:0,b=B?400:0,n=A?1200-(company?15:0):0,m=B?400-(company?10:0):0;
  assert.deepEqual(summary(h.state()),[A?1300:0,b,20000+n,5000+m,Number(A)+Number(B)]);
  for(const state of [h,await reload(h)])await review(state,(read,v)=>{
    assert.equal(v.abnormalCount,0);
    assert.equal(v.normalCount,Number(A)+Number(B));
    for(const [month,amount,net,first] of [[nov,a,n,25000],[dec,b,m,25000+n],[nov,a,n,25000]]){
      const {snap,notice,ledger,details,principal}=read(month);
      assert.deepEqual([snap.collected,snap.cash,snap.bank,snap.outstandingAR,notice],
        [amount,net,25000+n+m,A?16700:18000,'']);
      assert.deepEqual(ledger,[first,net,first+net]);
      assert.equal(principal.length,Number(!!amount));
      assert.equal(details.length,Number(!!amount));
      if(amount){
        assert.equal(money(principal[0].cells[5]),amount);
        assert.deepEqual(record(details[0].cells.slice(5).map(money)),[amount,amount,month===nov?100:0,net]);
      }
    }
  });
}

async function damaged(full,index){
  const cases=[
    ['late receipt date',q=>{q.receivedDate='2026-12-12'}],
    ['receipt alias',(q,r)=>{r.chequeReceivedDate='2026-12-12'}],
    ['late face date',(q,r,t)=>{q.dueDate=r.chequeDueDate=t.chequeDueDate='2026-12-10'}],
    ['payment method',(q,r,t)=>{t.paymentMethod='銀行轉帳'}],
    ['invalid confirmation',q=>{q.clearFingerprint='{'}],
    ['missing cheque and IDs',(q,r,t,s)=>{tickets(s).splice(index,1);delete r.chequeId;delete t.chequeId}],
    ['pending despite posting',(q,r,t)=>{q.status='pending';delete r.chequeId;delete t.chequeId}],
    ['cross-month',(q,r,t)=>{q.clearedDate=r.date=t.date=index?'2026-11-28':'2026-12-04'}]
  ];
  if(!index)cases.push(['deduction',q=>{q.deductions[0].amount=200;q.reservedAmount=1400}]);
  for(const [label,change] of cases){
    const s=record(full),q=tickets(s)[index],r=index?s.retentionReceipts[0]:s.receipts[0];
    const tx=s.bankTransactions.find(t=>t.chequeId===q.id);
    change(q,r,tx,s);
    const h=await boot(s);
    await review(h,(read,v,review)=>{
      assert.equal(v.abnormalCount,baseline?0:1,label);
      assert.equal(v.normalCount,baseline?2:1,label);
      const cross=label==='cross-month';
      const first=cross?(index?1575:0):1185;
      const amount=cross?(index?1600:0):1200;
      if(!baseline)assert.equal(review.chequeIssues.length,1,label);
      for(const month of [oct,nov,dec]){
        const {snap,notice,alerts,ledger}=read(month);
        const affected=!baseline && month!==oct && (cross||month===(index?dec:nov));
        assert.equal(alerts.length,Number(affected),label);
        assert.equal(!!notice,affected,label);
        if(affected)assert.match(notice,/支票入帳待核對/);
        assert.equal(snap.bank,26575);
        assert.equal(snap.collected,month===oct?0:month===nov?amount:1600-amount);
        const net=month===oct?0:month===nov?first:1575-first;
        assert.equal(snap.cash,affected?NaN:net,label);
        const opening=25000+(month===dec?first:0);
        assert.deepEqual(ledger,[opening,net,opening+net]);
      }
    });
  }
}

async function orphaned(pending,paid,index,removeNumber,removeDue=false){
  const s=record(pending);
  const tx=paid.bankTransactions.find(t=>t.chequeId===tickets(s)[index].id);
  s.bankTransactions=[record(tx)];
  s.banks=s.banks.map(b=>b.id===tx.bankId?record(paid.banks.find(p=>p.id===b.id)):b);
  for(const key of ['sourceType','sourceId','receiptId','retentionReceiptId','chequeId'])delete s.bankTransactions[0][key];
  if(removeNumber)delete s.bankTransactions[0].chequeNumber;
  if(removeDue)delete s.bankTransactions[0].chequeDueDate;
  const h=await boot(s);
  await review(h,(read,v)=>{
    assert.equal(v.abnormalCount,baseline?0:1);
    assert.equal(v.attentionCount,baseline?1:0);
    const {snap,notice,ledger}=read(index?dec:nov);
    assert.equal(snap.collected,0);
    assert.equal(snap.bank,25000+tx.amount);
    assert.equal(ledger[1],tx.amount);
    assert.equal(snap.cash,baseline?tx.amount:NaN);
    assert.equal(!!notice,!baseline);
  });
}

async function run(){
  let full;
  for(const feePayer of ['company','counterparty']){
    const h=await boot(seed()),company=feePayer==='company';
    await normal(h,false,false,company);
    const x=await save(h,ticket(h,'current','ordinary',{number:'SYN-001',amount:1200,receivedDate:'2026-11-20',
      dueDate:'2026-11-29',deductions:[{amount:100,category:'清潔費',note:'SYN'}]}));
    const y=await save(h,ticket(h,'retention','retained',{number:'SYN-002',receivedDate:'2026-11-20',dueDate:'2026-12-02'}));
    const pending=await reload(h);
    await normal(h,false,false,company);
    await unchanged(h,clear(h,y.id,deposit(h,'early',{date:'2026-11-28',bankId:alt,fee:10,feePayer})),/早於/);
    await clear(h,x.id,deposit(h,'first',{bankId:bank,fee:15,feePayer}));
    await normal(h,true,false,company);
    await clear(h,y.id,deposit(h,'second',{date:'2026-12-04',bankId:alt,fee:10,feePayer}));
    await normal(h,true,true,company);
    if(company){
      full=h.state();
      for(const index of [0,1]){
        await orphaned(pending.state(),full,index,false);
        await orphaned(pending.state(),full,index,true);
        await orphaned(pending.state(),full,index,true,true);
      }
    }
    for(const q of [x,y])await cancel(pending,q.id);
    await normal(pending,false,false,company);
  }
  // A historical payment method by itself does not imply a missing ticket.
  const old=record(full);
  delete old.receivables[0].receivableCheques;
  for(const row of [...old.receipts,...old.retentionReceipts,...old.bankTransactions]){
    for(const key of ['chequeId','chequeNumber','chequeDueDate','chequeReceivedDate','idempotencyKey','requestFingerprint'])
      delete row[key];
  }
  await normal(await boot(old),true,true,true);
  await damaged(full,0);
  await damaged(full,1);
  console.log(baseline?'BASELINE reproduced 17 silent conflicts and 6 unclassified orphan cheque credits':
    'PASS two banks, two fee payers, original monthly balances, reloads, historical controls and 23 cheque warnings');
}
run().catch(e=>{console.error(e);process.exitCode=1});
