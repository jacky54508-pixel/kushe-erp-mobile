'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require('../.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const bill='SYN-K30-BILL-C', id=bill+'-AR', projectId='SYN-K30-PROJECT-C', d='2026-10-20', next='2026-11-03';
function seed(){
  const data=newSeed();
  for(const [key,entity] of Object.entries({billings:bill,receivables:id,projects:projectId,banks:bank}))data[key]=data[key].filter(r=>r.id===entity);
  for(const key of ['invoices','retentionReceipts','receipts','bankTransactions','salaryPayments','payroll','commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])data[key]=[];
  data.meta={};
  return data;
}
const cash={receivableId:id,feePayer:'company',bankId:bank,date:d,fee:0,paymentMethod:'銀行轉帳'};
function display(snapshot,h) {
  const providers={};
  const KuSheERPStore={getState:()=>snapshot,load:async()=>{}};
  for(const k of ['num','monthlyPayrollGroups','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','customerDisplayName','unbilledWork','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','billingFinancialState','receivableFinancialState','retentionClaimRows','receivableChequeRows'])KuSheERPStore[k]=(...v)=>h.call(k,...v);
  const KusheKpi={attrs:()=>'',register:(name,p)=>{providers[name]=p},model:(name,opt)=>{const [p,a]=name.split('.');return providers[p].read(a,opt)}};
  const month={},root={querySelector:sel=>sel==='#reportsMonth'?month:null};
  const ctx={window:{KusheKpi,KuSheERPStore,addEventListener(){}},document:{querySelector:sel=>sel==='#reportsApp'?root:null,addEventListener(){}},console,setInterval() {}};
  vm.createContext(ctx);
  for(const f of ['project-history-k36','retention-claims','receivable-cheques','dashboard','billing','reports']){
    const file=__dirname+'/../assets/js/'+f+'.js';
    vm.runInContext(fs.readFileSync(file,'utf8'),ctx,{filename:file});
  }
  return {...ctx.window,root,month,providers};
}
const getAmount=s=>Number(s.replace(/[^\d-]/g,''));
async function show(h,stage,ordinary,retention,held=0,cleared=0){
  const snapshot=h.state(),original=record(snapshot);
  const {KusheDashboard:dash,KusheReports:reports,KusheProjectHistoryModel:hist,root,month,providers}=display(snapshot,h);
  const history=hist.build({snapshot,projectId});
  const settlement=h.call('billingFinancialState',bill).settlement;
  const b=snapshot.billings.find(r=>r.id===bill),a=snapshot.receivables.find(r=>r.id===id);
  const events=type=>history.events.filter(e=>e.type===type);
  const label=events('billing')[0].status.label;
  assert.deepEqual(record(history.notices),[]);
  assert.equal(events('receipt').reduce((s,e)=>e.amount+s,0),ordinary);
  assert.equal(events('retention_receipt').reduce((s,e)=>e.amount+s,0),retention);
  assert.equal(events('cheque').filter(e=>e.status.code==='pending').reduce((s,e)=>s+e.amount,0),held);
  assert.equal(events('cheque').filter(e=>e.status.code==='cleared').reduce((s,e)=>s+e.amount,0),cleared);
  assert.equal(settlement.retentionOutstanding,2000-retention);
  assert.equal(settlement.outstanding,18000-ordinary);
  assert.equal(settlement.pendingRetentionReserved,held);
  await reports.activate();
  const collections=[];
  for(const period of ['2026-10','2026-11']){
    month.onchange({target:{value:period}});
    const stats=dash.readSnapshot(period);
    assert.equal(stats.bank,20000+ordinary+retention-(cleared?15:0));
    assert.equal(stats.attentions.filter(r=>r.retentionFilter).reduce((sum,r)=>sum+r.amount,0),2000-retention-held);
    assert.equal(stats.attentions.filter(r=>r.chequeFilter).reduce((sum,r)=>sum+r.amount,0),held);
    const cards=Object.fromEntries([...root.innerHTML.matchAll(/data-kpi="reports\.([a-z]+)"[^>]*><span>(.*?)<\/span><strong>(.*?)<\/strong>/g)].map(m=>[m[1],getAmount(m[3])]));
    const open=providers.reports.read('ar'),pm=providers.reports.read('received'),rr=providers.ar.read('retention');
    assert.equal(cards.ar,stats.outstandingAR);
    assert.equal(cards.received,stats.collected);
    assert.equal(cards.received,period==='2026-10'?ordinary+retention-cleared:cleared);
    assert.equal(cards.ar,18000-ordinary);
    assert.equal(pm.rows.reduce((s,r)=>s+getAmount(r.cells[5]),0),cards.received);
    assert.equal(open.rows.reduce((s,r)=>s+getAmount(r.cells[5]),0),cards.ar);
    assert.equal(rr.rows.reduce((s,r)=>s+getAmount(r.cells[6]),0),2000-retention);
    assert.equal(stats.reportProjects.find(p=>p.id===projectId).received,ordinary);
    collections.push(cards.received);
  }
  assert.deepEqual(original,snapshot);
  assert.deepEqual(h.state(),original);
  assert.deepEqual(h.prohibited,[]);
  const value={stage,label,AR:18000-ordinary,retention:2000-retention,held,cleared,monthlyPrincipal:collections,bank:snapshot.banks.find(x=>x.id===bank).balance,stored:b.status,arStatus:a.status};
  assert.equal(value.bank,20000+ordinary+retention-(cleared?15:0));
  if(ordinary===18000&&retention===2000){
    assert.equal(b.status,'全部收清');
    assert.match(label,/全部收清/);
  }
  return value;
}
async function main(){
  for(const order of [['ar','r'],['r','ar']]){
    let h=await boot(seed()),current=0,retention=0;
    await show(h,'initial',0,0);
    for(const step of order){
      const ordinary=step==='ar';
      const amount=ordinary?18000:2000;
      if(ordinary)current+=amount;else retention+=amount;
      await h.call(ordinary?'addReceipt':'addRetentionReceipt',{...cash,amount,idempotencyKey:'SYN-'+step});
      await show(h,'posted '+step,current,retention);
    }
    h=await boot(h.commits.at(-1));
    await show(h,'reload '+order.join('+'),current,retention);
  }
  for(const ordinaryFirst of [true,false]){
    let h=await boot(seed()),current=0;
    const postAR=async()=>{await h.call('addReceipt',{...cash,amount:18000,idempotencyKey:'SYN-AR'});current=18000};
    if(ordinaryFirst)await postAR();
    await h.call('addRetentionReceipt',{...cash,amount:400,idempotencyKey:'SYN-PART'});
    await show(h,'400 partial',current,400);
    const snapshot=()=>h.call('receivableChequeSnapshot',id);
    const check=await h.call('saveReceivableCheque',id,{purpose:'retention',amount:1600,number:'SYN-002',receivedDate:d,dueDate:next,reminderDays:3,idempotencyKey:'SYN-CHEQUE',expectedSnapshot:snapshot()});
    await show(h,'1600 pending',current,400,1600);
    await h.call('clearReceivableCheque',id,check.id,{date:next,bankId:bank,fee:15,feePayer:'company',confirmed:true,idempotencyKey:'SYN-CLEAR',expectedSnapshot:snapshot()});
    await show(h,'1600 cleared',current,2000,0,1600);
    if(!ordinaryFirst)await postAR();
    h=await boot(h.commits.at(-1));
    await show(h,'reload '+(ordinaryFirst?'ar first':'retention first'),18000,2000,0,1600);
  }
}
main().then(()=>console.log('PASS: 16 cross-period dashboard, project-history and report states')).catch(err=>{console.error(err);process.exitCode=1});
