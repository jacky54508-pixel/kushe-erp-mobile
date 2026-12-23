'use strict';
// Only generated transactions in the in-memory Store. Corrupt copies, never the source.
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require('../.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const bill='SYN-K30-BILL-C',receivableId=bill+'-AR',date='2026-11-30',next='2026-12-07';
const seed=newSeed();
for(const [key,id] of Object.entries({billings:bill,receivables:receivableId,projects:'SYN-K30-PROJECT-C',banks:bank}))
  seed[key]=seed[key].filter(r=>r.id===id);
for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll',
  'commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])seed[key]=[];
seed.meta={};
const common={date,receivableId,feePayer:'company',bankId:bank,paymentMethod:'銀行轉帳'};
const ordinary={...common,amount:500,fee:15,idempotencyKey:'SYN-AR'};
const retention={...common,amount:100,fee:0,idempotencyKey:'SYN-RET'};
const scripts=['dashboard','banks','billing'].map(name=>[name,fs.readFileSync('assets/js/'+name+'.js','utf8')]);
function views(h,data){
  const store={getState:()=>data,load:async()=>{}},providers={};
  for(const fn of ['num','monthlyPayrollGroups','unbilledWork','commissionSourceReviews','receiptCashAmount',
    'receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','customerDisplayName',
    'projectCustomerDeductions','materialLineAmount','billingFinancialState','receivableFinancialState'])
    store[fn]=(...args)=>h.call(fn,...args);
  const window={KuSheERPStore:store,KusheKpi:{attrs:()=>'',register:(k,v)=>{providers[k]=v}},addEventListener(){}};
  const context=vm.createContext({window,document:{addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]}});
  for(const [name,js] of scripts){
    // Expose private readers only inside the VM to check both desktop and mobile history.
    const code=js.replace('window.KusheBanks = {','window.KusheBanks = {bankReconciliationView,')
      .replace('window.KusheBilling={','window.KusheBilling={receivableHistoryPresentation,kpiArRows,');
    vm.runInContext(code,context,{filename:name,timeout:3000});
  }
  return {dashboard:window.KusheDashboard,banks:window.KusheBanks,billing:window.KusheBilling,providers};
}
const nov='2026-11',dec='2026-12';
let checked=0;
function check(h,data,first,second,expected=[],label=''){
  const before=record(data),n=h.commits.length;
  const {dashboard,banks,billing,providers}=views(h,data);
  const summary=banks.bankReconciliationView(data);
  const status=summary.items.map(i=>i.status).sort();
  assert.deepEqual(Array.from(status),expected.slice().sort(),label);
  const history=billing.receivableHistoryPresentation(data,receivableId);
  for(const [month,amount] of [[nov,first],[dec,second],['2027-01',0]]){
    const snap=dashboard.readSnapshot(month),bad=Number.isNaN(amount);
    assert.equal(snap.cash,amount,label+' '+month+' '+JSON.stringify(snap.cashIssues));
    assert.equal(!!snap.cashIssues.length,bad,label);
    assert.equal(snap.attentions.some(a=>a.type==='淨現金流待核對'),bad);
    if(bad)assert.ok(!snap.deltas.cash.text.includes('%'));
  }
  const ar=billing.kpiArRows('cash',{month:nov}).rows;
  const principal=providers.collection.read('month',{month:nov}).rows;
  assert.deepEqual(data,before);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
  checked++;
  return {summary,history,ar,principal,home:dashboard.readSnapshot(nov)};
}
async function transfers(){
  const h=await boot(seed);
  await h.call('addReceipt',ordinary);
  const s=h.state(),tx=s.bankTransactions[0],row=s.receipts[0];
  const normal=check(h,s,485,0,['normal']);
  assert.equal(normal.home.collected,500);
  assert.equal(normal.history.payments[0].values[5],'$485');
  assert.equal(normal.ar[0].cells[8],'$485');
  for(const [key,patch] of Object.entries({
    amount:{amount:500},actual:{actualCredit:486},net:{netAmount:500},gross:{receiptAmount:485},
    fee:{fee:0},payer:{feePayer:'counterparty'},type:{type:'支出'},direction:{direction:'out'},
    bank:{bankId:'other'},source:{sourceId:'other'},ar:{receivableId:'other'},alias:{receiptId:'other'},
    project:{project:'other'},customer:{customer:''},billing:{billingId:''},wrongKind:{sourceType:'retention_receipt'},
    cross:{date:next},noAmount:{amount:null},noDate:{date:''}
  })){
    const bad={...s,bankTransactions:[{...tx,...patch}]};
    const result=check(h,bad,NaN,key==='cross'?NaN:0,[key==='amount'?'mismatch':'conflict'],key);
    assert.equal(result.history.payments[0].values[5],'待核對',key);
    assert.equal(result.ar[0].cells[5],'$500');
    assert.equal(result.ar[0].cells[8],'入帳待核對');
    if(key!=='cross'){
      assert.equal(result.home.collected,500);
      assert.match(result.principal[0].cells[4],/入帳待核對/);
    }
  }
  for(const patch of [{netAmount:500},{cashAmount:600},{bankId:'',bankAccountId:''},{fee:0}]){
    check(h,{...s,receipts:[{...row,...patch}]},NaN,0,[patch.netAmount?'mismatch':'conflict']);
  }
  check(h,{...s,bankTransactions:[]},NaN,0,['missing-bank']);
  check(h,{...s,receipts:[]},NaN,0,['missing-source']);
  check(h,{...s,receipts:[row,{...row}]},NaN,0,['duplicate','duplicate']);
  for(const id of [tx.id,'SYN-SECOND']){
    const dup=check(h,{...s,bankTransactions:[tx,{...tx,id}]},NaN,0,['duplicate']);
    assert.equal(dup.summary.items[0].bankAmount,970);
    assert.equal(dup.home.collected,500);
  }
  check(h,{...s,bankTransactions:[tx,{...tx,id:'other',date:next}]},NaN,NaN,['duplicate']);
  const old={...row,requestFingerprint:'',bankTransactionId:''};
  const legacyTx={id:tx.id,date,bankId:bank,type:'收入',amount:485,sourceType:'receipt',sourceId:row.id};
  check(h,{...s,receipts:[old],bankTransactions:[legacyTx]},485,0,['history-normal']);
  const legacy={...s,receipts:[],receivables:[{...s.receivables[0],legacyReceived:500}]};
  const direct={id:'SYN-HIST',date,bankId:bank,type:'收入',amount:500,sourceType:'receivable',sourceId:receivableId};
  check(h,{...legacy,bankTransactions:[direct]},500,0,['history-normal']);
  check(h,{...legacy,bankTransactions:[direct,{...direct,id:'SYN-HIST-2',date:next}]},NaN,NaN,
    ['duplicate','duplicate']);
  check(h,{...legacy,bankTransactions:[{...direct,amount:200},{...direct,id:'SYN-HIST-2',amount:300}]},
    500,0,['history-pending','history-pending']);
  await h.call('addRetentionReceipt',retention);
  const mix=h.state(),ret=mix.bankTransactions.find(t=>t.id!==tx.id);
  assert.equal(check(h,mix,585,0,['normal','normal']).home.collected,600);
  const missing=check(h,{...mix,bankTransactions:[ret]},NaN,0,['normal','missing-bank']);
  assert.equal(missing.history.payments[0].values[5],'待核對');
  assert.doesNotMatch(missing.history.retentions[0].values[2],/待核對/);
  for(const [status,rows] of [['missing-bank',[tx]],['duplicate',[tx,ret,{...ret,id:'SYN-R'}]],
    ['conflict',[tx,{...ret,retentionReceiptId:'other'}]]]){
    const bad=check(h,{...mix,bankTransactions:rows},NaN,0,['normal',status]);
    assert.match(bad.history.retentions[0].values[2],/入帳待核對/);
    assert.equal(bad.ar[1].cells[8],'入帳待核對');
    assert.equal(bad.history.payments[0].values[5],'$485');
    assert.equal(bad.home.collected,600);
  }
  check(h,{...mix,retentionReceipts:[{...mix.retentionReceipts[0],bankTransactionId:tx.id}]},
    NaN,0,['duplicate','duplicate']);
  await h.call('addReceipt',{...ordinary,idempotencyKey:'SYN-SECOND'});
  check(h,h.state(),1070,0,['normal','normal','normal']);
}
async function exceptions(){
  const h=await boot(seed);
  const deductions=[{category:'清潔費',amount:100}];
  await h.call('addReceipt',{date,receivableId,amount:0,deductions,idempotencyKey:'SYN-DEDUCT'});
  check(h,h.state(),0,0,['normal']);
  await h.call('addReceipt',{...ordinary,deductions,feePayer:'counterparty'});
  check(h,h.state(),500,0,['normal','normal']);
  const emp=await boot(seed);
  const c=await emp.call('addReceipt',{date,receivableId,amount:400,collectionType:'employee_cash',fee:0,
    feePayer:'counterparty',collectorEmployeeId:emp.state().employees[0].id,idempotencyKey:'SYN-CASH'});
  check(emp,emp.state(),0,0,['employee-cash-pending']);
  await emp.call('completeEmployeeCashHandover',c.id,{date:next,bankId:bank});
  const cash=emp.state();
  const done=check(emp,cash,0,400,['normal']);
  assert.match(done.history.payments[0].values[4],/2026-12-07 已繳回/);
  check(emp,{...cash,bankTransactions:[]},0,NaN,['missing-bank']);
  await emp.call('cancelEmployeeCashHandover',c.id);
  check(emp,emp.state(),0,0,['employee-cash-pending']);
}
async function cheque(retained){
  const h=await boot(seed),snapshot=()=>h.call('receivableChequeSnapshot',receivableId);
  const q=await h.call('saveReceivableCheque',receivableId,{...(retained?{purpose:'retention'}:{}),
    number:'00081',amount:400,receivedDate:date,dueDate:next,reminderDays:3,
    idempotencyKey:'SYN-SAVE',expectedSnapshot:snapshot()},'');
  check(h,h.state(),0,0);
  await h.call('clearReceivableCheque',receivableId,q.id,{date:next,bankId:bank,fee:10,
    feePayer:'company',confirmed:true,idempotencyKey:'SYN-CONFIRM',expectedSnapshot:snapshot()});
  const s=h.state();
  check(h,s,0,390,['normal']);
  check(h,{...s,bankTransactions:[]},0,NaN,['missing-bank']);
  check(h,{...s,receipts:[],retentionReceipts:[]},0,NaN,['missing-source']);
  check(h,{...s,receipts:[],retentionReceipts:[],bankTransactions:[]},0,NaN,['missing-source']);
  const broken=record(s);
  broken.receivables[0].receivableCheques[0].clearedDate=date;
  check(h,broken,NaN,NaN,['conflict']);
  check(h,{...s,bankTransactions:[{...s.bankTransactions[0],chequeNumber:'00082'}]},0,NaN,['conflict']);
}
(async()=>{
  await transfers();
  await exceptions();
  await cheque(false);
  await cheque(true);
  console.log('PASS',checked,'synthetic receipt reviews, three months each, no writes during review');
})().catch(e=>{console.error(e);process.exitCode=1});
