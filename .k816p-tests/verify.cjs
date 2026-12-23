'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const {boot,newSeed,record,bank}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const employee='E',project='P';
const add='addProjectCommissionSettlement',undo='deleteProjectCommissionSettlement',salary='addSalaryPayment',refund='deleteSalaryPayment';
const preview=(h,keys=[])=>record(h.call('projectCommissionSettlementPreview',employee,project,keys));
const groups=h=>record(h.call('monthlyPayrollGroups'));
async function fixture(cross=false,same=false,unpaid=false){
  const s=newSeed();
  for(const k in s)if(Array.isArray(s[k])&&k!=='banks')s[k]=[];
  s.meta={};s.banks=s.banks.filter(b=>b.id===bank);
  s.employees=[{id:employee,name:'合成員工',dailyRate:2000}];
  s.customers=[{id:'C',name:'合成客戶'}];s.projects=[{id:project,name:'合成案場',customer:'C'}];
  const days=[['2026-'+(cross?'10':'11')+'-03','A',6000],['2026-11-07',same?'A':'B',3000]];
  for (const [i,[date,house,total]] of days.entries()) {
    s.billings.push({id:'INV'+i,number:'SYN-00'+i,project,date,amount:total,total,receivableId:'AR'+i});
    s.receivables.push({id:'AR'+i,billingId:'INV'+i,project,amount:total,received:unpaid&&i===1?0:total});
  }
  const h=await boot(s);
  for(const [i,[date,house,inputPrice]] of days.entries()){
    const line={project,house,item:'合成',itemName:'合成',unit:'式',qty:'1',inputPrice,unitPrice:inputPrice,taxMode:'未稅',billable:true,sourceType:'manual',pricingType:'actual',workItemId:''};
    const d={date,employeeIds:[employee],lines:[line],workRates:{E:'2000'},workMode:'daily',workQty:0.5,commissionEnabled:true,commissionRateRule:'agreed-percent-v1',commissionRates:{E:'10'},note:'合成'};
    await h.call('saveDailyBatch',d,'',{strictRows:true,draftRowKeys:['ROW'+i],expectedDailyDraftSnapshot:h.call('dailyDraftSnapshot',d,''),expectedDraftPrincipal:'SYN-OWNER'});
  }
  assert.deepEqual(h.prohibited,[]);
  const copy=h.state();
  for(const log of copy.dailyLogs)log.items[0].billingId='INV'+days.findIndex(d=>d[0]===log.date);
  copy.employees.push({id:'E2',name:'合成乙'});
  copy.projects.push({id:'P2',name:'合成案場乙',customer:'C'});
  return copy;
}

// Expose the existing view functions only to the in-memory test harness.
function ui(h) {
  const window={KuSheERPStore:{
    num:n=>Number(n)||0, salaryPaymentPlan:(...args)=>h.call('salaryPaymentPlan',...args),
    commissionReleasePool:()=>h.call('commissionReleasePool')
  },KusheKpi:{register(){}},addEventListener(){}};
  for(const [file,match,expose] of [
    ['payroll','window.KushePayroll={','paymentTable,paymentMobileCards,payrollInsight'],
    ['banks','window.KusheBanks = {','bankReconciliationView,bankMonthView'],
    ['commissions','window.KusheCommissions = {','settlementHouseGroups']
  ]){
    const src=fs.readFileSync('assets/js/'+file+'.js','utf8');
    assert.ok(src.includes(match));
    vm.runInNewContext(src.replace(match,match+expose+','),{window,document:{}},{timeout:3000});
  }
  return window;
}
function check(h,expense,paid){
  const s=h.state(),u=ui(h),view=u.KusheBanks.bankReconciliationView(s);
  const ledger=u.KusheBanks.bankMonthView(s,'2026-12');
  assert.equal(view.abnormalCount,0);
  assert.equal(view.normalCount,s.bankTransactions.length);
  assert.equal(s.bankTransactions.length,s.commissionSettlements.length+s.salaryPayments.length);
  assert.equal(ledger.monthExpense,expense);
  assert.equal(s.banks[0].balance,20000-expense);
  assert.equal(s.banks[0].expense,expense);
  for(const item of view.items){assert.equal(item.transactionIds.length,1);assert.equal(item.difference,0)}
  const summary=groups(h);
  assert.equal(summary.reduce((a,b)=>a+b.paid,0),paid);
  assert.equal(summary.reduce((a,b)=>a+b.outstanding,0),2900-paid);
  assert.equal(summary.reduce((sum,g)=>sum+h.call('salaryPaymentPlan',g.key,[]).currentPayable,0),2900-paid);
  assert.deepEqual(h.prohibited,[]);assert.deepEqual(h.state(),s);
}
function render(h){
  const s=h.state(),count=h.commits.length,uiPayroll=ui(h).KushePayroll;
  const views=groups(h).flatMap(group=>{
    const insight=uiPayroll.payrollInsight(group,new Map());
    return [uiPayroll.paymentTable(group,s,insight),uiPayroll.paymentMobileCards(group,s,insight)];
  });
  assert.deepEqual(h.state(),s);assert.equal(h.commits.length,count);assert.deepEqual(h.prohibited,[]);
  return views;
}
const options=(feePayer,fee,key)=>({date:'2026-12-12',bankId:bank,feePayer,fee,idempotencyKey:key});
async function run(){
  const single=await fixture(),cross=await fixture(true),seeds={open:single};
  for(const kind of ['project','multi','salary'])for(const [payer,fee] of [['company',15],['recipient',15],['company',0]]){
    const isSalary=kind==='salary',both=kind==='multi',amount=both?900:600,h=await boot(both?cross:single);
    const method=isSalary?salary:add,reverse=isSalary?refund:undo;
    const keys=preview(h).availableAllocations.filter(a=>both||a.house==='A').map(a=>a.allocationKey);
    const payload={...options(payer,fee,'SYN-CASE'),amount,...(isSalary?{payrollId:groups(h)[0].primaryPayrollId}
      :{employeeId:employee,projectId:project,selectionKeys:keys})};
    const made=await h.call(method,payload),debit=amount+(payer==='company'?fee:0),net=amount-(payer==='recipient'?fee:0);
    assert.deepEqual(h.prohibited,[]);assert.equal(h.commits.length,1);
    const x=await boot(h.commits.at(-1)),s=x.state(),tx=s.bankTransactions[0];
    assert.equal((await x.call(method,payload)).id,made.id);assert.equal(x.commits.length,0);
    assert.deepEqual([tx.fee,tx.feePayer,tx.employeeNetAmount,tx.actualDebit,tx.amount],[fee,payer,net,debit,debit]);
    check(x,debit,amount);
    if(fee&&!isSalary&&!both)seeds[payer]=s;
    if(fee&&payer==='company'&&both)seeds.multi=s;
    if(fee&&payer==='company'&&isSalary)seeds.regular=s;
    for(const markup of render(x)){
      if(isSalary){
        assert.doesNotMatch(markup,/data-project-transfer/);
        assert.match(markup,/data-salary-delete/);assert.ok(markup.includes('$'+debit));continue;
      }
      assert.doesNotMatch(markup,/data-salary-delete|data-salary-edit/);
      for(const [label,n] of [['轉帳本金',amount],['手續費',fee],['員工實收',net],['銀行實扣',debit]])
        assert.ok(markup.includes(label+' <b>$'+n+'</b>'),markup);
      assert.ok(markup.includes(payer==='company'?'公司負擔':'員工負擔'));
      if(both){
        assert.match(markup,/2026-10 \$600、2026-11 \$300/);
        assert.match(markup,/同一筆轉帳，勿重複加總/);
      }
    }
    await x.call(reverse,made.id);
    const y=await boot(x.commits.at(-1));check(y,0,0);
    await assert.rejects(y.call(method,payload),/沖回/);assert.equal(y.commits.length,0);
    assert.deepEqual(x.prohibited,[]);assert.deepEqual(y.prohibited,[]);
  }
  // Both regular and project payments, in the opposite reversal order.
  for(const mixed of [true,false]){
    const h=await boot(single),a=preview(h).availableAllocations.find(r=>r.house==='A'),b=preview(h).availableAllocations.find(r=>r.house==='B');
    const pa=await h.call(add,{...options('company',15,'SYN-A'),employeeId:employee,projectId:project,selectionKeys:[a.allocationKey]});
    const sal=await h.call(salary,{...options('recipient',15,'SYN-W'),payrollId:groups(h)[0].primaryPayrollId,
      amount:mixed?2300:2000,commissionSelectionKeys:mixed?[b.allocationKey]:[]});
    check(h,615+sal.amount,600+sal.amount);
    for(const markup of render(h)){
      assert.match(markup,/銀行實扣 <b>\$615/);assert.match(markup,/data-salary-delete/);
    }
    await h.call(undo,pa.id);
    const x=await boot(h.commits.at(-1));check(x,sal.amount,sal.amount);
    assert.ok(x.call('salaryPaymentPlan',groups(x)[0].key,[]).available.some(r=>r.house==='A'));
    await x.call(refund,sal.id);check(await boot(x.commits.at(-1)),0,0);
    assert.deepEqual(h.prohibited,[]);assert.deepEqual(x.prohibited,[]);
  }
  for(const crossMonth of [false,true]){
    const seed=await fixture(crossMonth,true,true);
    seeds[crossMonth?'crossMixed':'mixed']=seed;
    const h=await boot(seed),p=preview(h);
    const rows=record(ui(h).KusheCommissions.settlementHouseGroups(p));
    assert.equal(rows.length,1);assert.equal(rows[0].amount,600);assert.equal(rows[0].locked[0].amount,300);
    assert.deepEqual(rows[0].selectionKeys,p.selectionKeys);
    assert.ok(preview(h,rows[0].selectionKeys).allowed);
    const payload={...options('company',15,'SYN-LOCK'),employeeId:employee,projectId:project,selectionKeys:rows[0].selectionKeys};
    const before=h.state();
    await assert.rejects(h.call(add,{...payload,selectionKeys:p.availableAllocations.map(a=>a.allocationKey)}),/未收清/);
    await assert.rejects(h.call(add,{...payload,amount:900}),/金額已變更/);
    assert.equal(h.commits.length,0);assert.deepEqual(h.state(),before);
    const paid=await h.call(add,{...payload,amount:600});
    assert.equal(paid.amount,600);assert.equal(h.state().bankTransactions.length,1);
    assert.equal(h.state().banks[0].balance,19385);
    const remaining=preview(h);assert.equal(remaining.total,0);assert.equal(remaining.allowed,false);
    assert.equal(remaining.availableAllocations.find(x=>x.amount===300).settled,false);
    await h.call(undo,paid.id);assert.equal(h.state().banks[0].balance,20000);assert.deepEqual(h.prohibited,[]);
  }
  for(const [key,value] of Object.entries({fee:99,employeeNetAmount:585,feePayer:'recipient',sourceId:'other',
    employee:'E2',project:'P2',salaryAmount:601,commissionSettlementId:'other',date:'2026-12-10'})){
    const bad=structuredClone(seeds.company);
    bad.bankTransactions[0][key]=value;
    if(key==='fee')seeds.invalid=bad;
    for(const markup of render(await boot(bad))){
      assert.match(markup,/轉帳待核對/);assert.doesNotMatch(markup,/銀行實扣|轉帳本金|員工實收/);
    }
  }
  const missing=structuredClone(seeds.company);missing.bankTransactions=[];
  for(const markup of render(await boot(missing)))assert.match(markup,/待核對/);
  const orphan=structuredClone(seeds.multi);orphan.commissionSettlements=[];
  for(const markup of render(await boot(orphan))){
    assert.match(markup,/待核對/);assert.doesNotMatch(markup,/\$915|\$900/);
  }
  if(process.argv.includes('--seeds'))return console.log(JSON.stringify(seeds));
  console.log('PASS 9 fee/debit cases, 2 reversal sequences, 2 mixed houses, 11 missing or conflicting debit cases');
}
run().catch(e=>{console.error(e);process.exitCode=1});
