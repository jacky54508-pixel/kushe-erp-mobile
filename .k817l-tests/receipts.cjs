'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// All actions and damaged copies stay inside the synthetic Store.
const billingId='SYN-K30-BILL-C',receivableId=billingId+'-AR',projectId='SYN-K30-PROJECT-C';
function seed(){
  const data=newSeed();
  for(const [key,entity] of Object.entries({billings:billingId,receivables:receivableId,projects:projectId,banks:bank}))data[key]=data[key].filter(r=>r.id===entity);
  for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])data[key]=[];
  data.meta={};for(const b of [data.billings[0],data.receivables[0]])Object.assign(b,{date:"2025-12-01",billingMonth:"2025-12",dueDate:"2025-12-31",invoiceDate:""});
  return data;
}
function ui(h){
 const data=h.call('getState');
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','employeeCashCollectionDate','businessDate','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows'])store[fn]=(...args)=>h.call(fn,...args);
 if(!baseline)store.receiptChangeIssue=(...args)=>h.call('receiptChangeIssue',...args);
 const providers={},nodes=new Map(),document={createElement(tag){return {tag,children:[],append(...nodes){this.children.push(...nodes)}}},addEventListener(){},querySelectorAll(){return[]},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:()=>'',model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}}};
 const ctx=vm.createContext({window,document,console,setInterval(){}});
 for(const file of ['retention-claims','receivable-cheques','dashboard','banks','projects','billing-allowance-ui','billing','reports']){
   const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
    .replace('window.KusheBilling={','window.KusheBilling={receiptDetailMarkup,mobileReceivableSection,receivableHistoryPresentation,receivableDetailSummary,buildMobileReceivablePresentation,')
    .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,')
    .replace('window.KusheBanks = {','window.KusheBanks = {bankMonthView,bankReconciliationView,');
   vm.runInContext(script,ctx,{timeout:3000,filename:file+'.js'});
 }
 return {data,providers,nodes,...window};
}
const year='2025-12-31',ny='2026-01-01',months=['2025-12','2026-01'];
const input={date:year,receivableId,bankId:bank,feePayer:'company',paymentMethod:'銀行轉帳',fee:15,amount:500,idempotencyKey:'SYN-YEAR'};
const hand={date:year,receivableId,amount:400,fee:0,feePayer:'counterparty',collectionType:'employee_cash',idempotencyKey:'SYN-HAND'};
const baseline=process.argv.includes('--baseline');
let blocked=0,reproduced=0;
async function reject(data,args,pattern){
  const h=await boot(data),before=h.state();
  await assert.rejects(async()=>h.call(...args),pattern);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,0);
  assert.deepEqual(h.prohibited,[]);
  assert.deepEqual((await boot(h.state())).state(),before);
  blocked++;
}
function checkUi(h,id,damaged){
  const before=h.state(),u=ui(h),b=u.KusheBilling;
  const markup=b.receiptDetailMarkup(receivableId,u.data);
  const stack=b.mobileReceivableSection('收款',b.receivableHistoryPresentation(u.data,receivableId).payments,[],receivableId,'payment');
  const actions=stack.children[1].children.at(-1).children;
  const allows=baseline&&damaged;
  assert.equal(markup.includes('data-delete-receipt="'+id+'"'),allows);
  assert.equal(markup.includes('data-edit-receipt="'+id+'"'),allows||!damaged);
  assert.equal(actions.filter(node=>node.tag==='button').length,allows?2:damaged?0:1);
  if(damaged&&!allows){assert.match(actions[0].textContent,/核對票據/);assert.match(markup,/核對票據/)}
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,0);
}
async function checks(){
  const h=await boot(seed()),snap=()=>h.call('receivableChequeSnapshot',receivableId);
  const q=await h.call('saveReceivableCheque',receivableId,{number:'00333',amount:1000,receivedDate:year,dueDate:ny,reminderDays:1,idempotencyKey:'SYN-C',expectedSnapshot:snap()},'');
  await h.call('clearReceivableCheque',receivableId,q.id,{date:ny,bankId:bank,fee:10,feePayer:'company',confirmed:true,idempotencyKey:'SYN-D',expectedSnapshot:snap()});
  const data=h.state(),row=data.receipts[0];
  checkUi(await boot(data),row.id,false);
  await reject(data,['deleteReceipt',row.id],/支票/);
  delete row.chequeId;
  checkUi(await boot(data),row.id,true);
  for(const args of [['deleteReceipt',row.id],['updateReceipt',row.id,{date:'2026-02-02',bankId:bank,amount:800,fee:10,feePayer:'company',paymentMethod:'銀行轉帳'}]]){
    if(!baseline)await reject(data,args,/支票/);
    else{
      const old=await boot(data);await old.call(...args);
      const after=(await boot(old.state())).state();
      assert.equal(after.receivables[0].receivableCheques[0].status,'cleared');
      assert.equal(after.receivables[0].received,args[0]==='deleteReceipt'?0:800);reproduced++;
    }
  }
  const t=await boot(seed());
  const first=await t.call('addReceipt',input),later=await t.call('addReceipt',{...input,date:ny,amount:17500,idempotencyKey:'SYN-Y'});
  for(const front of [true,false]){
    const d=t.state(),s=seed(),b=s.billings[0],ar=s.receivables[0];
    b.id='SYN-OTHER';b.receivableId='SYN-OTHER-AR';ar.id=b.receivableId;ar.billingId=b.id;
    b.lines[0].id='SYN-L-OTHER';d.billings[front?'unshift':'push'](b);d.receivables.push(ar);
    const x=await boot(d),other=x.state().billings.find(b=>b.id==='SYN-OTHER');
    await x.call('deleteReceipt',later.id);
    const after=(await boot(x.state())).state();
    assert.equal(after.receivables[0].received,500);assert.equal(after.banks[0].balance,20485);
    assert.equal(after.billings.find(b=>b.id===billingId).status,baseline&&front?'已收款':'部分收款');
    if(baseline&&front){assert.equal(after.billings[0].status,'部分收款');reproduced++}
    else assert.deepEqual(after.billings.find(b=>b.id==='SYN-OTHER'),other);
    if(!baseline){
      delete d.receivables[0].billingId;
      await reject(d,['deleteReceipt',later.id],/請款單/);
    }
  }
  if(!baseline){
    for(const key of ['receipt','bank']){
      const d=t.state(),tx=d.bankTransactions.find(tx=>tx.sourceId===first.id);
      if(key==='bank')tx.chequeId='SYN-Q';
      else d.receivables[0].receivableCheques=[{id:'SYN-Q',status:'cleared',receiptId:first.id}];
      for(const args of [['deleteReceipt',first.id],['updateReceipt',first.id,{...input,amount:400}]])
        await reject(d,args,/支票/);
    }
    const old=t.state();delete old.receivables[0].billingId;
    const unambiguous=await boot(old);
    await unambiguous.call('deleteReceipt',later.id);
    assert.equal((await boot(unambiguous.state())).state().billings[0].status,'部分收款');
    const bad=t.state();bad.billings[0].receivableId='SYN-WRONG';
    await reject(bad,['deleteReceipt',later.id],/請款單/);
  }
  const e=await boot(seed()),cash=await e.call('addReceipt',{...hand,collectorEmployeeId:e.state().employees[0].id});
  await e.call('completeEmployeeCashHandover',cash.id,{date:ny,bankId:bank});
  for(const damage of [{fee:50},{netAmount:600}]){
    const d=e.state();Object.assign(d.bankTransactions[0],damage);
    if(!baseline){
      await reject(d,['cancelEmployeeCashHandover',cash.id],/手續費|淨額/);
      await reject(d,['deleteReceipt',cash.id],/手續費|淨額/);
    }else{
      const old=await boot(d);await old.call('cancelEmployeeCashHandover',cash.id);
      assert.equal(old.state().banks[0].balance,20000);reproduced++;
    }
  }
  await e.call('cancelEmployeeCashHandover',cash.id);
  assert.equal((await boot(e.state())).state().receivables[0].received,400);
  const base=seed();
  Object.assign(base.receivables[0],{legacyReceived:500,received:500,receiptDate:year,bankId:bank,status:'部分收款'});
  base.billings[0].status='部分收款';
  base.bankTransactions.push({id:'SYN-HIST',sourceId:receivableId,sourceType:'receivable',bankId:bank,date:year,direction:'in',amount:485,fee:15,feePayer:'company'});
  Object.assign(base.banks[0],{balance:20485,income:485});
  const legacy=await boot(base),add=await legacy.call('addReceipt',{...input,date:ny,idempotencyKey:'SYN-X'});
  if(!baseline){
    const bad=legacy.state();bad.bankTransactions.find(tx=>tx.id==='SYN-HIST').fee=20;
    await reject(bad,['deleteReceipt',add.id],/歷史收款/);
  }
  await legacy.call('deleteReceipt',add.id);
  const final=(await boot(legacy.state())).state(),ar=final.receivables[0];
  assert.deepEqual([ar.received,ar.bankId,ar.receiptDate,final.banks[0].balance],[500,baseline?'':bank,baseline?'':year,20485]);
  if(baseline)reproduced++;
  console.log('K81.7L receipts PASS',{baseline,reproduced,blocked});
}
checks().catch(e=>{console.error(e);process.exitCode=1});
