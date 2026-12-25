'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
// All actions and damaged copies stay inside the synthetic Store.
const baseline=process.argv.includes('--baseline');
const billingId='SYN-K30-BILL-C',receivableId=billingId+'-AR',projectId='SYN-K30-PROJECT-C';
function seed(){
  const data=newSeed();
  for(const [key,entity] of Object.entries({billings:billingId,receivables:receivableId,projects:projectId,banks:bank}))data[key]=data[key].filter(r=>r.id===entity);
  for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])data[key]=[];
  data.meta={};
  return data;
}
function ui(h){
 const data=h.call('getState');
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','employeeCashCollectionDate','businessDate','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows'])store[fn]=(...args)=>h.call(fn,...args);
 if(!baseline)store.retentionReceiptChangeIssue=(...args)=>h.call('retentionReceiptChangeIssue',...args);
 const providers={},nodes=new Map(),document={createElement(tag){return {tag,children:[],append(...nodes){this.children.push(...nodes)}}},addEventListener(){},querySelectorAll(){return[]},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={messages:[],KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:()=>'',model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}}};
 window.KushePhase1={toast:m=>window.messages.push(m)};
 const ctx=vm.createContext({window,document,console,setInterval(){}});
 for(const file of ['retention-claims','receivable-cheques','dashboard','banks','projects','billing-allowance-ui','billing','reports']){
   const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
    .replace('window.KusheBilling={','window.KusheBilling={receiptDetailMarkup,mobileReceivableSection,receivableHistoryPresentation,openEditRetentionReceipt,');
   vm.runInContext(script,ctx,{timeout:3000,filename:file+'.js'});
 }
 return {data,providers,nodes,...window};
}

function checkHistory(h,id,kind) {
  const {data,KusheBilling:b,messages}=ui(h);
  const html=b.receiptDetailMarkup(receivableId,data);
  const entries=b.receivableHistoryPresentation(data,receivableId).retentions;
  const stack=b.mobileReceivableSection('保留款',entries,[],receivableId,'retention');
  const actions=stack.children[1].children.at(-1).children;
  assert.equal(html.includes('data-edit-retention-receipt="'+id+'"'),kind!=='blocked');
  assert.equal(html.includes('data-delete-retention-receipt="'+id+'"'),kind==='transfer');
  assert.equal(actions.filter(node=>node.tag==='button').length,{transfer:2,cleared:1,blocked:0}[kind]);
  if(kind==='blocked'){
    assert.match(html,/核對票據/);
    assert.match(actions[0].textContent,/核對票據/);
    b.openEditRetentionReceipt(id);
    assert.match(messages.join(' '),/核對票據/);
  }
}

async function refusal(data,op,id,...args){
  const h=await boot(data),before=h.state();
  await assert.rejects(h.call(op,id,...args),/支票|票據/);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,0);
  assert.deepEqual(h.prohibited,[]);
  assert.deepEqual((await boot(h.state())).state(),before);
}

async function run(){
  const data=seed(),other='SYN-B';
  data.banks.push({id:other,name:'合成乙',openingBalance:5000,balance:5000,income:0,expense:0});
  const h=await boot(data),snap=()=>h.call('receivableChequeSnapshot',receivableId);
  const ticket=await h.call('saveReceivableCheque',receivableId,{
    purpose:'retention',number:'000124',amount:500,receivedDate:'2026-11-30',dueDate:'2026-12-01',
    reminderDays:1,idempotencyKey:'SYN-Q',expectedSnapshot:snap()
  },'');
  await h.call('clearReceivableCheque',receivableId,ticket.id,{
    date:'2026-12-02',bankId:other,fee:15,feePayer:'company',confirmed:true,
    idempotencyKey:'SYN-DEP',expectedSnapshot:snap()
  });
  const posted=h.state(),id=posted.retentionReceipts[0].id;
  const edit='updateRetentionReceipt',remove='deleteRetentionReceipt';
  const change={date:'2026-11-30',bankId:bank,fee:10,feePayer:'company',amount:600,paymentMethod:'銀行轉帳'};
  checkHistory(h,id,'cleared');
  await refusal(posted,edit,id,change);
  await refusal(posted,remove,id);
  const strip=row=>{
    for(const k of ['chequeId','chequeNumber','chequeDueDate','chequeReceivedDate'])delete row[k];
    row.paymentMethod='銀行轉帳';
  };
  for(const mode of ['lost-id','orphan','tx-only','receipt-only','reverse-link','bank-link']){
    const s=record(posted),r=s.retentionReceipts[0],tx=s.bankTransactions[0];
    const cheque=s.receivables[0].receivableCheques[0];
    delete r.chequeId;
    if(['orphan','tx-only','receipt-only'].includes(mode))s.receivables[0].receivableCheques=[];
    if(['tx-only','reverse-link','bank-link'].includes(mode))strip(r);
    if(['receipt-only','reverse-link','bank-link'].includes(mode))strip(tx);
    if(mode==='bank-link'){delete cheque.receiptId;delete cheque.retentionReceiptId}
    if(mode==='reverse-link'){delete cheque.receiptId;delete cheque.bankTransactionId}
    const view=await boot(s);
    const args={...change,expectedSnapshot:view.call('receivableChequeSnapshot',receivableId)};
    if(baseline){
      if(mode==='orphan'||mode==='tx-only'){
        await view.call(edit,id,args);
        assert.deepEqual(view.state().banks.map(b=>b.balance),[20590,5000]);
        assert.equal(view.state().bankTransactions[0].chequeNumber,'000124');
        assert.equal(view.state().retentionReceipts[0].paymentMethod,'銀行轉帳');
      }
    }else{
      checkHistory(view,id,'blocked');
      await refusal(s,edit,id,args);
      await refusal(s,remove,id);
    }
    assert.deepEqual(view.prohibited,[]);
  }
  // A distinct transfer on the same receivable still permits editing and reversal.
  const transfer=await h.call('addRetentionReceipt',{...change,receivableId,idempotencyKey:'SYN-RET'});
  await h.call(edit,transfer.id,{...change,amount:350,expectedSnapshot:snap()});
  assert.equal(h.state().receivables[0].retentionReceived,850);
  await h.call(remove,transfer.id);
  assert.deepEqual(h.state().banks.map(b=>b.balance),[20000,5485]);
  assert.deepEqual(h.state().bankTransactions,posted.bankTransactions);
  assert.deepEqual(h.prohibited,[]);
  console.log(baseline?'BASELINE reproduced two retention cheque conflicts':'PASS retention edit and reversal guards, six damaged cheque variants, desktop and mobile actions, independent transfer');
}
run().catch(e=>{console.error(e);process.exitCode=1});
