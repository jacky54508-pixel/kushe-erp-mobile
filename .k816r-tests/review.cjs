'use strict';
// Report periods use the earned month. All data is synthetic and in memory.
process.env.PYTHONDONTWRITEBYTECODE='1';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {boot,bank,record}=require('../.k46-tests/store_fixture.cjs');
const seeds=JSON.parse(execFileSync(process.execPath,['.k816p-tests/verify.cjs','--seeds'],{encoding:'utf8'}));
const months=['2026-10','2026-11','2026-12'];
const fmt=n=>n===null?'待核對':'$'+n.toLocaleString('en-US');
let cases=0,blocked=0;

async function inspect(label,seed,expected,bankStatus) {
  const h=await boot(seed),baseline=h.state(),store={load:async()=>{}};
  for(const key of ['num','getState','monthlyPayrollGroups','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows',
    'customerDisplayName','subcontractPaymentIssue','commissionSourceReviews','unbilledWork','projectCustomerDeductions',
    'materialLineAmount','payrollPaymentTruth','payrollTransferIssue','billingFinancialState','receivableFinancialState'])
    store[key]=(...args)=>h.call(key,...args);
  const providers={},nodes=new Map(),document={addEventListener(){},querySelector:key=>{
    if(!nodes.has(key))nodes.set(key,{querySelector:document.querySelector});
    return nodes.get(key);
  }};
  const window={KuSheERPStore:store,KusheKpi:{attrs:()=>'',register:(k,p)=>providers[k]=p},addEventListener(){}};
  const context=vm.createContext({window,document});
  for(const name of ['dashboard','payables','banks','reports']){
    const js=fs.readFileSync('assets/js/'+name+'.js','utf8').replace('window.KusheBanks = {','window.KusheBanks = { bankReconciliationView,');
    vm.runInContext(js,context,{filename:name,timeout:3000});
  }
  await window.KusheReports.activate();
  const items=window.KusheBanks.bankReconciliationView(store.getState()).items;
  assert.deepEqual(Array.from(items,x=>x.status),bankStatus,label);
  for(const [i,m] of months.entries()){
    const [total,paid]=expected[i]||[0,0],unpaid=paid===null?null:total-paid;
    nodes.get('#reportsMonth').onchange({target:{value:m}});
    const card=nodes.get('#reportsApp').innerHTML.match(/data-kpi="reports.unpaid"([\s\S]*?)<\/article>/)[1];
    assert.ok(card.includes('<strong>'+fmt(unpaid)+'</strong><small>已付 '+fmt(paid)+'</small>'),label+' '+m);
    for(const mode of ['payroll','unpaid']){
      const rows=providers.reports.read(mode).rows;
      const shown=total && (mode==='payroll'||unpaid!==0);
      assert.deepEqual(record(rows.map(r=>r.cells)),shown?[[m,'合成員工',fmt(total),fmt(paid),fmt(unpaid)]]:[],label);
    }
    const snap=window.KusheDashboard.readSnapshot(m);
    assert.deepEqual([snap.payrollTotal,snap.payrollPaid,snap.payrollOpen],[total,paid??NaN,unpaid??NaN],label);
    assert.equal(snap.attentions.some(r=>r.type==='薪資付款待核對'),paid===null,label);
    if(paid===null){
      const group=h.call('monthlyPayrollGroups',m).find(g=>g.month===m);
      assert.equal(group.paid,null);assert.equal(group.outstanding,null);
      assert.ok(h.call('payrollHistoryLock',group.employeeId,m).locked);
      const plan=h.call('salaryPaymentPlan',group.key,[]);
      assert.equal(plan.allowed,false,label);
      await assert.rejects(h.call('addSalaryPayment',{payrollId:group.primaryPayrollId,date:'2026-12-17',
        amount:100,bankId:bank,feePayer:'company',fee:0,idempotencyKey:'SYN-guard-'+m}),/核對/);
      blocked++;
    }
  }
  assert.deepEqual(h.state(),baseline);assert.deepEqual(h.prohibited,[]);assert.equal(h.commits.length,0);
  cases++;
}

async function run(){
  const valid=[[1600,600],[1300,300]],pending=[[1600,null],[1300,null]];
  await inspect('complete',seeds.multi,valid,['normal']);
  for(const key of ['company','recipient','regular'])await inspect(key,seeds[key],[null,[2900,600]],['normal']);
  await inspect('open',seeds.open,[null,[2900,0]],[]);
  for(const [label,change,status] of [
    ['orphan',s=>s.commissionSettlements=[],'missing-source'],
    ['unlinked',s=>s.bankTransactions=[],'missing-bank'],
    ['share lost',s=>s.commissionSettlements[0].allocations.pop()],
    ['invalid allocation',s=>s.commissionSettlements[0].allocations[0]=null],
    ['wrong basis',s=>s.commissionSettlements[0].allocations[0].untaxedAmount-=10],
    ['partial total',s=>s.commissionSettlements[0].allocations[0].amount-=10],
    ['same sum',s=>{const [a,b]=s.commissionSettlements[0].allocations;a.amount+=10;b.amount-=10;}],
    ['allocation keys',s=>s.commissionSettlements[0].selectionKeys.pop()],
    ['project',s=>s.bankTransactions[0].projectId='P2']
  ]){
    const s=record(seeds.multi);change(s);await inspect(label,s,pending,[status||'conflict']);
  }
  for(const key of ['regular','company']){
    for(const [field,value] of Object.entries({employee:'E2',employeeNetAmount:585,actualDebit:600,fee:null,feePayer:'recipient',salaryAmount:615})){
      const s=record(seeds[key]),t=s.bankTransactions[0];
      if(value===null)delete t[field];else t[field]=value;
      await inspect(key+' '+field,s,[null,[2900,null]],['conflict']);
    }
  }
  const h=await boot(seeds.multi);
  await h.call('deleteProjectCommissionSettlement',seeds.multi.commissionSettlements[0].id);
  await inspect('reversal',h.commits.at(-1),[[1600,0],[1300,0]],[]);
  console.log('PASS',cases,'monthly reporting and reconciliation scenarios,',blocked,'blocked attempts with zero commits');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1});
