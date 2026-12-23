'use strict';
// Synthetic Store only. Run with --baseline from the K81.6M checkout.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{createHash}=require('node:crypto');
const root=process.cwd(),{newSeed,boot,bank,record,source}=require(root+'/.k46-tests/store_fixture.cjs');
const employee='E',project='P',month='2026-11',nov='2026-11-25',dec='2026-12-03';
const settle='addProjectCommissionSettlement',reverse='deleteProjectCommissionSettlement';
async function daily(){
  const s=newSeed();
  for(const k in s)if(Array.isArray(s[k])&&k!=='banks')s[k]=[];
  s.meta={};s.banks=s.banks.filter(b=>b.id===bank);
  s.employees=[{id:employee,name:'合成員工',dailyRate:2000}];
  s.customers=[{id:'C',name:'合成客戶'}];
  s.projects=[{id:project,name:'合成案場',customer:'C'}];
  for(const [i,total] of [[1,6000],[2,3000]]){
    s.billings.push({id:'INV'+i,number:'SYN-00'+i,project,date:'2026-11-02',amount:total,total,receivableId:'AR'+i});
    s.receivables.push({id:'AR'+i,billingId:'INV'+i,project,amount:total,received:total});
  }
  const h=await boot(s);
  for(const [i,house,inputPrice] of [[1,'A',6000],[2,'B',3000]]){
    const line={project,house,item:'合成',itemName:'合成',unit:'式',qty:'1',inputPrice,unitPrice:inputPrice,
      taxMode:'未稅',billable:true,sourceType:'manual',pricingType:'actual',workItemId:''};
    const d={date:'2026-11-0'+i,employeeIds:[employee],lines:[line],workRates:{E:'2000'},workMode:'daily',workQty:0.5,
      commissionEnabled:true,commissionRateRule:'agreed-percent-v1',commissionRates:{E:'10'},note:'合成'};
    await h.call('saveDailyBatch',d,'',{strictRows:true,draftRowKeys:['ROW'+i],
      expectedDailyDraftSnapshot:h.call('dailyDraftSnapshot',d,''),expectedDraftPrincipal:'SYN-OWNER'});
  }
  assert.deepEqual(h.prohibited,[]);
  const copy=h.state();
  for(const log of copy.dailyLogs)log.items[0].billingId=log.items[0].house==='A'?'INV1':'INV2';
  return boot(copy);
}
const preview=(h,keys=[])=>h.call('projectCommissionSettlementPreview',employee,project,keys);
function groups(h){
  const window={KuSheERPStore:{},KusheKpi:{register(){}},addEventListener(){}};
  const js=fs.readFileSync(root+'/assets/js/commissions.js','utf8').replace('window.KusheCommissions = {','window.KusheCommissions = {settlementHouseGroups,');
  vm.runInNewContext(js,{window,document:{}},{timeout:3000});
  return record(window.KusheCommissions.settlementHouseGroups(preview(h)));
}
const request=(rows,date=dec)=>({employeeId:employee,projectId:project,bankId:bank,fee:15,feePayer:'company',
  date,selectionKeys:rows.flatMap(r=>r.selectionKeys),idempotencyKey:'SYN-'+rows.map(r=>r.house).join('')});
async function browserSeed(){
  const h=await daily(),[a,b]=groups(h);
  assert.deepEqual([a.house,a.amount,b.house,b.amount],['A',600,'B',300]);
  await h.call(settle,request([a]));
  assert.deepEqual(h.prohibited,[]);
  return h.state();
}
module.exports={browserSeed};
const baseline=process.argv.includes('--baseline'),salary='addSalaryPayment',undo='deleteSalaryPayment';
const group=h=>h.call('monthlyPayrollGroups')[0];
const plan=(h,keys=[])=>h.call('salaryPaymentPlan',group(h).primaryPayrollId,keys);
const wage=(h,amount=2000,keys=[])=>({payrollId:group(h).primaryPayrollId,date:'2026-12-05',bankId:bank,
  amount,fee:15,feePayer:'recipient',commissionSelectionKeys:keys,idempotencyKey:'SYN-SAL-'+amount});
async function blocked(h,args,why){
  const before=h.state(),commits=h.commits.length;
  await assert.rejects(async()=>h.call(...args),why,args[0]);
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,commits);assert.deepEqual(h.prohibited,[]);
}
async function retry(h,method,values,id){
  const before=h.state(),commits=h.commits.length;
  assert.equal((await h.call(method,values)).id,id);
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,commits);
  await blocked(h,[method,{...values,fee:99}],/識別碼|內容不一致/);
}
function check(h,houses,paid,expense,offer=2900-paid){
  const s=h.state(),g=group(h),p=plan(h),open=2900-paid,tx=s.bankTransactions,b=s.banks[0];
  assert.deepEqual([g.month,g.total,g.baseSalary,g.commission,g.paid,g.outstanding],[month,2900,2000,900,paid,open]);
  assert.deepEqual([p.recordedPaid,p.truthOutstanding,p.currentPayable],[paid,open,offer]);
  assert.deepEqual([b.balance,b.expense,tx.reduce((n,t)=>n+t.amount,0)],[20000-expense,expense,expense]);
  assert.equal(tx.length,s.commissionSettlements.length+s.salaryPayments.length);
  assert.equal(g.history.length,tx.length);
  for(const row of [...s.commissionSettlements,...s.salaryPayments]){
    const linked=tx.filter(t=>t.id===row.bankTransactionId&&t.sourceId===row.id);
    assert.equal(linked.length,1);
    const debit=row.amount+(row.feePayer==='company'?row.fee:0);
    assert.deepEqual([linked[0].amount,linked[0].actualDebit,linked[0].bankId,linked[0].date],[debit,debit,bank,row.date]);
  }
  assert.equal(Array.from(p.settled,r=>r.house).sort().join(''),houses);
  assert.equal(p.settledCommission,(houses.includes('A')?600:0)+(houses.includes('B')?300:0));
  assert.equal(h.call('payrollHistoryLock',employee,nov).locked,paid>0);
  for(const log of s.dailyLogs){
    const c=s.commissions.find(c=>c.sourceId===log.id);
    assert.equal(h.call('commissionSettlementLock',c).locked,houses.includes(log.items[0].house));
    assert.equal(h.call('dailyLogPayrollDeleteLock',log).historyLocked,paid>0);
  }
  assert.deepEqual(h.state(),s);assert.deepEqual(h.prohibited,[]);
}
async function cases(seed,a,b){
  for(const date of [nov,dec])for(const rows of [[a],[b],[a,b]]){
    const h=await boot(seed),values=request(rows,date),first=await h.call(settle,values);
    const houses=rows.map(r=>r.house).join(''),amount=rows.reduce((n,r)=>n+r.amount,0),remaining=rows.includes(a)?b:a;
    for(const x of [h,await boot(h.commits.at(-1))]){
      check(x,houses,amount,amount+15,baseline?0:2900-amount);
      assert.equal(plan(x).blockers.some(r=>r.code==='LEGACY_PAYMENT_BREAKDOWN'),baseline);
      if(rows.length===1){
        const view=preview(x,remaining.selectionKeys);
        assert.equal(view.total,remaining.amount);assert.equal(view.allowed,!baseline);
        if(baseline)assert.ok(view.blockers.some(r=>r.code==='REGULAR_PAYROLL_ALREADY_PAID'));
      }
      if(baseline){
        await blocked(x,[salary,wage(x)],/歷史薪資付款/);
        if(rows.length===1)await blocked(x,[settle,request([remaining])],/一般薪資付款/);
      }
    }
    if(baseline)continue;
    await retry(h,settle,values,first.id);
    await blocked(h,['updatePayrollAdjustments',group(h).key,{bonus:5}],/薪資付款/);
    assert.ok(preview(h,values.selectionKeys).blockers.some(r=>r.code==='ALLOCATION_ALREADY_SETTLED'));
    await blocked(h,[settle,{...values,idempotencyKey:'SYN-AGAIN'}],/已完成結算/);
    await blocked(h,[salary,wage(h,2000,values.selectionKeys)],/已付款|已結算/);
    await h.call(reverse,first.id);
    const reopened=await boot(h.commits.at(-1));
    check(reopened,'',0,0);
    await blocked(reopened,[settle,values],/沖回/);
    assert.ok(preview(reopened,values.selectionKeys).allowed);
  }
  console.log(baseline?'K81.6M reproduced 0 payable instead of 2300 / 2600 / 2000':'PASS payable 2300 / 2600 / 2000',
    'after A, B or both in November and December, before and after reload');
}
async function routes(seed,a,b){
  const first=await boot(seed),payA=request([a],nov),payB=request([b],dec);
  const prior=await first.call(settle,payA),after=first.commits.at(-1);
  const w=wage(first),mixed=wage(first,2300,b.selectionKeys);
  const selected=plan(first,b.selectionKeys);
  assert.deepEqual([selected.baseOutstanding,selected.availableCommission,selected.selectedPayable],[2000,300,2300]);
  await blocked(first,[salary,wage(first,2300)],/勾選/);
  await blocked(first,[salary,wage(first,2200,b.selectionKeys)],/勾選/);
  await blocked(first,[salary,wage(first,2300,[...a.selectionKeys,...b.selectionKeys])],/已付款|已結算/);

  const projectOnly=await boot(after);
  const bPaid=await projectOnly.call(settle,payB);
  await retry(projectOnly,settle,payB,bPaid.id);
  check(projectOnly,'AB',900,930);
  const base=await projectOnly.call(salary,w);
  assert.deepEqual([base.baseAmount,base.commissionAmount],[2000,0]);
  check(await boot(projectOnly.commits.at(-1)),'AB',2900,2930);
  await projectOnly.call(undo,base.id);
  check(projectOnly,'AB',900,930);
  await projectOnly.call(reverse,bPaid.id);
  check(projectOnly,'A',600,615);
  assert.ok(preview(projectOnly,b.selectionKeys).allowed);
  await projectOnly.call(reverse,prior.id);
  check(await boot(projectOnly.commits.at(-1)),'',0,0);

  const combined=await boot(after),both=await combined.call(salary,mixed);
  assert.deepEqual([both.baseAmount,both.commissionAmount,...both.commissionSelectionKeys],[2000,300,...b.selectionKeys]);
  await retry(combined,salary,mixed,both.id);
  check(await boot(combined.commits.at(-1)),'AB',2900,2915);
  await blocked(combined,[settle,payB],/已完成結算|一般薪資付款/);
  await combined.call(undo,both.id);
  check(combined,'A',600,615);
  await blocked(combined,[salary,mixed],/沖回/);
  assert.ok(preview(combined,b.selectionKeys).allowed);

  const separate=await boot(after);
  const wagePaid=await separate.call(salary,w);
  const remaining=await boot(separate.commits.at(-1));
  check(remaining,'A',2600,2615);
  assert.ok(preview(remaining,b.selectionKeys).blockers.some(v=>v.code==='REGULAR_PAYROLL_ALREADY_PAID'));
  await blocked(remaining,[settle,payB],/一般薪資付款/);
  const finalPay=wage(remaining,300,b.selectionKeys);
  const onlyB=await remaining.call(salary,finalPay);
  assert.deepEqual([onlyB.baseAmount,onlyB.commissionAmount],[0,300]);
  check(await boot(remaining.commits.at(-1)),'AB',2900,2915);
  await blocked(remaining,[salary,{...finalPay,idempotencyKey:'SYN-REPEAT'}],/已付款|已結算/);
  await remaining.call(undo,onlyB.id);
  check(remaining,'A',2600,2615);
  await blocked(remaining,[settle,payB],/一般薪資付款/);
  await remaining.call(undo,wagePaid.id);
  const restored=await boot(remaining.commits.at(-1));
  check(restored,'A',600,615);
  assert.equal(plan(restored,b.selectionKeys).selectedPayable,2300);
  await blocked(restored,[settle,{...payA,idempotencyKey:'SYN-REPEAT-A'}],/已完成結算/);
  await blocked(restored,[salary,wage(restored,2600,a.selectionKeys)],/已付款|已結算/);
  await restored.call(salary,mixed);
  check(restored,'AB',2900,2915);

  // A genuine unallocated historical wage must continue to block further payments.
  const old=separate.state();
  for(const field of ['paymentAllocationVersion','baseAmount','commissionAmount','commissionSelectionKeys','requestFingerprint'])
    delete old.salaryPayments[0][field];
  const legacy=await boot(old);
  assert.ok(plan(legacy).blockers.some(b=>b.code==='LEGACY_PAYMENT_BREAKDOWN'));
  await blocked(legacy,[salary,finalPay],/歷史薪資付款/);
  await blocked(legacy,[settle,payB],/一般薪資付款/);

  for(const salaryFirst of [false,true]){
    const race=await boot(after),requests=[[settle,payB],[salary,mixed]];
    if(salaryFirst)requests.reverse();
    const [won,lost]=await Promise.allSettled(requests.map(args=>race.call(...args)));
    assert.equal(won.status,'fulfilled');assert.equal(lost.status,'rejected');
    assert.match(lost.reason.message,/已付款|已結算|已完成結算|一般薪資付款/);
    assert.equal(race.commits.length,1);
    check(race,'AB',salaryFirst?2900:900,salaryFirst?2915:930);
  }
  console.log('PASS sequential and combined settlement, regular salary, history locks, retries, reversals and competing requests');
}
async function run(){
  if(process.argv.includes('--browser-seed'))return console.log(JSON.stringify(await browserSeed()));
  if(baseline)assert.equal(createHash('sha256').update(source).digest('hex'),
    '74dabbdb352348abd7e033c688cdbf960521f79be743b86d553a71bbcd508b7d');
  const h=await daily(),[a,b]=groups(h);
  assert.deepEqual([a.house,a.amount,b.house,b.amount],['A',600,'B',300]);
  check(h,'',0,0);
  await cases(h.state(),a,b);
  if(!baseline)await routes(h.state(),a,b);
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1});
