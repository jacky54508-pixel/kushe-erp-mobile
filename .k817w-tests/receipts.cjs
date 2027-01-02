'use strict';
// Synthetic receipts and transfers use the isolated, in-memory Store only.
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,boot,seed,record,bank,ar,summary,unchanged}=require(process.cwd()+'/.k817t-tests/fixture.cjs');
const {source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const dec='2026-12',jan='2027-01',end=dec+'-31',start=jan+'-01';
function clock(day){
  const now=Date.parse(day+'T12:00:00+08:00');
  return `globalThis.Date=class extends Date{
    constructor(...args){super(...(args.length?args:[${now}]))} static now(){return ${now}}
  };\n`;
}
async function open(data,day=start){
  const h=await boot(data,clock(day)+source);
  assert.equal(h.call('businessDate'),day);
  assert.deepEqual(h.state(),data);
  assert.deepEqual(h.prohibited,[]);
  assert.equal(h.commits.length,0);
  return h;
}
async function sample(stage='posted'){
  const s=seed();
  for(const row of [s.billings[0],s.receivables[0]])Object.assign(row,{date:'2026-12-25',dueDate:''});
  s.employees=[{id:'SYN-1',name:'虛構甲'}];
  let h=await open(s,end);
  const r=await h.call('addReceipt',{receivableId:ar,date:end,amount:400,collectionType:'employee_cash',
    collectorEmployeeId:'SYN-1',paymentMethod:'員工現金代收',idempotencyKey:'SYN-collect'});
  assert.deepEqual(h.prohibited,[]);
  if(stage!=='pending'){
    h=await open(h.state());
    await h.call('completeEmployeeCashHandover',r.id,{bankId:bank,date:start});
    if(stage==='cancelled')await h.call('cancelEmployeeCashHandover',r.id);
  }
  assert.deepEqual(h.prohibited,[]);
  assert.deepEqual(summary(h.state()),[400,0,stage==='posted'?20400:20000,5000,Number(stage==='posted')]);
  return h.state();
}
module.exports={sample};

async function inspect(data,check){
  const h=await open(data);
  await unchanged(h,async()=>{
    const state=h.state(),before=record(state);
    const store={getState:()=>state};
    for(const method of ['num','employeeCashCollectionDate','employeeCashRecordIssue','employeeCashIdentity',
      'businessDate','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState',
      'receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows',
      'projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork',
      'dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions',
      'retentionClaimRows','receivableChequeRows','receivableChequeIssue','externalBillingDocumentIndex'])
      store[method]=(...args)=>h.call(method,...args);
    const providers={},document={addEventListener(){},querySelectorAll(){return []},querySelector(){return {}}};
    const window={KuSheERPStore:store,dispatchEvent(){},addEventListener(){},KusheKpi:{register:(k,p)=>providers[k]=p,attrs:()=>''}};
    const ctx=vm.createContext({window,document,console,CustomEvent:class{},setInterval(){}});
    vm.runInContext(clock(start),ctx);
    for(const file of ['billing-groups','dashboard','banks','billing-allowance-ui','billing']){
      let script=fs.readFileSync('assets/js/'+file+'.js','utf8');
      if(file==='billing')script=script.replace('window.KusheBilling={',
        'window.KusheBilling={receivableRows,receivableFilters,employeeCashReceiptRows,employeeCashFilters,buildMobileReceivablePresentation,');
      vm.runInContext(script,ctx,{filename:file+'.js',timeout:3000});
    }
    const api=window.KusheBilling;
    assert.equal('receiptBasis' in api.receivableFilters,!baseline);
    function rows(receiptMonth,receiptBasis='',month=''){
      Object.assign(api.receivableFilters,{view:'all',receiptMonth,receiptBasis,month});
      return api.receivableRows();
    }
    function employee(monthBasis){
      return [dec,jan].map(month=>{
        Object.assign(api.employeeCashFilters,{month,monthBasis});
        return api.employeeCashReceiptRows(state).length;
      });
    }
    const pair=basis=>[dec,jan].map(month=>rows(month,basis).length);
    const principal=[dec,jan].map(month=>providers.ar.read('cash',{month}).rows.length);
    check({rows,pair,employee,principal,api,state,window});
    assert.deepEqual(state,before);
  });
}

async function run(){
  for(const stage of ['pending','posted','cancelled']){
    const posted=stage==='posted',s=await sample(stage);
    await inspect(s,({rows,pair,employee,principal,api,state,window})=>{
      assert.deepEqual(pair(),posted?[0,1]:[1,0]);
      assert.deepEqual(principal,[1,0]);
      assert.deepEqual(employee('collected'),[1,0]);
      assert.deepEqual(employee('handover'),posted?[0,1]:[0,0]);
      const row=rows('')[0],mobile=api.buildMobileReceivablePresentation(row,state).payments[0];
      assert.deepEqual([row.outstanding,mobile.values[0],mobile.deposited,mobile.values[4].includes(start)],
        [17600,end,posted,posted]);
      const snapshots=[dec,jan].map(month=>window.KusheDashboard.readSnapshot(month));
      assert.deepEqual(snapshots.map(x=>x.collected),posted?[0,400]:[400,0]);
      assert.deepEqual(snapshots.map(x=>x.cash),posted?[0,400]:[0,0]);
      if(!baseline){
        assert.deepEqual(pair('collection'),[1,0]);
        assert.deepEqual(pair('bank'),posted?[0,1]:[0,0]);
        assert.equal(rows(jan,'bank',dec).length,Number(posted));
        assert.equal(rows(jan,'bank',jan).length,0);
        assert.equal(rows('','bank').length,1);
      }
    });
  }
  if(baseline){
    console.log('BASELINE cross-year handover moves the only receipt filter from December to January while AR principal stays in December');
    return;
  }
  for(const retention of [false,true]){
    const h=await open(seed());
    await h.call(retention?'addRetentionReceipt':'addReceipt',{receivableId:ar,date:end,
      amount:300,bankId:bank,fee:5,feePayer:'company',paymentMethod:'銀行轉帳',idempotencyKey:'SYN-transfer'});
    await inspect(h.state(),({pair})=>{
      for(const basis of ['','collection','bank'])assert.deepEqual(pair(basis),[1,0]);
    });
  }
  const h=await open(seed());
  await h.call('addReceipt',{receivableId:ar,date:end,amount:0,deductions:[{category:'清潔費',amount:100}],
    idempotencyKey:'SYN-deduct'});
  await inspect(h.state(),({pair})=>{
    assert.deepEqual(pair(),[1,0]);
    assert.deepEqual(pair('collection'),[1,0]);
    assert.deepEqual(pair('bank'),[0,0]);
  });
  const legacy=seed();
  Object.assign(legacy.receivables[0],{legacyReceived:500,received:500,receiptDate:end,bankId:bank,status:'部分收款'});
  legacy.billings[0].status='部分收款';
  legacy.bankTransactions.push({id:'SYN-HIST',sourceId:ar,sourceType:'receivable',bankId:bank,date:end,
    direction:'in',amount:485,fee:15,feePayer:'company'});
  Object.assign(legacy.banks[0],{balance:20485,income:485});
  await inspect(legacy,({pair})=>{
    assert.deepEqual(pair(),[1,0]);
    assert.deepEqual(pair('collection'),[0,0]);
    assert.deepEqual(pair('bank'),[1,0]);
  });
  const posted=await sample('posted');
  for(const change of [
    s=>s.bankTransactions.splice(0),
    s=>s.bankTransactions.push(record(s.bankTransactions[0])),
    s=>s.bankTransactions[0].date='2027-01-32',
    s=>s.bankTransactions[0].date='2027-01-01 ',
    s=>s.bankTransactions[0].amount+=1,
    s=>s.receipts[0].handoverStatus='pending'
  ]){
    const damaged=record(posted);
    change(damaged);
    await inspect(damaged,({pair})=>{
      assert.deepEqual(pair('collection'),[1,0]);
      assert.deepEqual(pair('bank'),[0,0]);
    });
  }
  for(const date of ['2026-12-32','2026-12-31 ','2026-12','0027-01-01','2026-02-29']){
    const s=await sample('pending');
    s.receipts[0].date=s.receipts[0].collectedAt=date;
    await inspect(s,({rows,pair,employee})=>{
      for(const basis of ['','collection','bank'])assert.equal(rows(date.slice(0,7),basis).length,0);
      assert.deepEqual(pair('collection'),[0,0]);
      assert.deepEqual(employee('collected'),[0,0]);
      assert.equal(rows('').length,1);
    });
  }
  console.log('PASS cross-year receipt, bank-only, employee handover, reversal, malformed records, ordinary and retention transfers, unchanged KPIs and no writes');
}
if(require.main===module)run().catch(error=>{console.error(error);process.exitCode=1});
