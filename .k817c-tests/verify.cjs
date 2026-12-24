'use strict';
// Run from the project root. --baseline uses the unmodified K81.7A checkout.
// Both modes exercise only the synthetic, in-memory Store transport.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,newSeed,record,bank}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const month='2026-11',employee='E',project='P',customer='C',date=month+'-10';
const salary='addSalaryPayment',undo='deleteSalaryPayment',settle='addProjectCommissionSettlement';
const group=h=>h.call('monthlyPayrollGroups',month).find(r=>r.employeeId===employee&&r.month===month);
const plan=(h,keys=[])=>record(h.call('salaryPaymentPlan',group(h).key,keys));
const request=(h,id,amount,keys=[])=>({payrollId:group(h).primaryPayrollId,bankId:bank,amount,fee:0,
  feePayer:'company',date:month+'-24',idempotencyKey:id,commissionSelectionKeys:keys});
const projectRequest=key=>({selectionKeys:[key],projectId:project,employeeId:employee,bankId:bank,
  amount:600,fee:0,feePayer:'company',date:'2026-12-01',idempotencyKey:'project-A'});
const commissionRow=s=>s.salaryPayments.find(r=>r.idempotencyKey==='A');
let rejections=0;

async function fixture(houses){
  const data=newSeed();
  for(const key in data)if(Array.isArray(data[key])&&key!=='banks')data[key]=[];
  data.meta={};data.banks=data.banks.filter(b=>b.id===bank);
  data.employees=[{id:employee,name:'合成員工',dailyRate:2000}];
  data.customers=[{id:customer,name:'合成客戶'}];
  data.projects=[{id:project,name:'合成案場',customer}];
  for(const house of houses){
    data.billings.push({id:'bill'+house,number:'SYN-'+house,date,customer,project,projectName:'合成案場',
      amount:6000,tax:0,grossTotal:6000,total:6000,receivableId:'ar'+house,invoiceStatus:'no_invoice'});
    data.receivables.push({id:'ar'+house,billingId:'bill'+house,sourceNo:'SYN-'+house,customer,project,
      amount:6000,received:0,date});
  }
  const lines=houses.map(house=>({project,house,item:'合成',itemName:'合成',unit:'式',qty:'1',
    inputPrice:6000,unitPrice:6000,taxMode:'未稅',billable:true,sourceType:'manual',pricingType:'actual',workItemId:''}));
  const start=await boot(data);
  const d={date,employeeIds:[employee],lines,workRates:{E:'2000'},workMode:'daily',workQty:0.5,
    commissionEnabled:true,commissionRateRule:'agreed-percent-v1',commissionRates:{E:'10'},note:'合成'};
  await start.call('saveDailyBatch',d,'',{strictRows:true,draftRowKeys:houses,
    expectedDailyDraftSnapshot:start.call('dailyDraftSnapshot',d,''),expectedDraftPrincipal:'SYN-OWNER'});
  assert.deepEqual(start.prohibited,[]);
  const source=start.state();
  for(const item of source.dailyLogs[0].items)item.billingId='bill'+item.house;
  const h=await boot(source);
  for(const house of houses)await h.call('addReceipt',{date:month+'-20',receivableId:'ar'+house,
    bankId:bank,amount:6000,idempotencyKey:'rcp'+house});
  const keys=Object.fromEntries(plan(h).available.map(row=>[row.house,row.allocationKey]));
  assert.deepEqual(Object.keys(keys).sort(),houses);
  assert.equal(group(h).total,1000+houses.length*600);
  const open=h.state(),first=request(h,'w1',400),second=request(h,'w2',600),third=request(h,'A',600,[keys.A]);
  await h.call(salary,first);
  const secondId=(await h.call(salary,second)).id,two=h.state();
  const thirdId=(await h.call(salary,third)).id,three=h.state();
  assert.equal(three.payroll[0].paidAmount,1600);
  assert.equal(three.banks[0].balance,20000+houses.length*6000-1600);
  assert.deepEqual(h.prohibited,[]);
  return {open,two,three,keys,first,second,third,secondId,thirdId};
}
function seeds(single,twin){
  const full=single.three,normal=twin.three,mixed=record(single.two),lost=record(normal),wrong=record(normal);
  mixed.payroll=record(full.payroll);
  commissionRow(lost).commissionSelectionKeys=['SYN-LOST-REFERENCE'];
  commissionRow(wrong).commissionSelectionKeys=[twin.keys.B];
  return {normal,mixed,lost,wrong,full};
}
async function blocked(h,method,arg){
  const before=h.state(),count=h.commits.length;
  await assert.rejects(async()=>h.call(method,arg),/核對|來源|付款|發放|沖回|抽成|結算|重送|分配|已付|薪資/);
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,count);assert.deepEqual(h.prohibited,[]);
  rejections++;
}
async function replay(h,values,id){
  const before=h.state(),count=h.commits.length;
  assert.equal((await h.call(salary,values)).id,id);
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,count);assert.deepEqual(h.prohibited,[]);
}
async function reproduce(s,single,twin){
  for(const label of ['mixed','lost','wrong']){
    const h=await boot(s[label]),f=label==='mixed'?single:twin;
    assert.equal(group(h).outstanding,600);
    assert.equal(plan(h,[f.keys.A]).selectedPayable,600);
    await h.call(salary,{...f.third,idempotencyKey:'repeat-A'});
    assert.equal(h.commits.length,1);assert.equal(group(h).outstanding,0);
    if(label!=='mixed'){
      const original=h.state().salaryPayments.filter(p=>p.commissionAmount>0)
        .map(p=>JSON.parse(p.requestFingerprint).commissionSelectionKeys);
      assert.deepEqual(original,[[f.keys.A],[f.keys.A]]);
      assert.equal(group(h).paid,2200);
    }
    assert.deepEqual(h.prohibited,[]);
  }
  const h=await boot(s.mixed);await h.call(undo,single.secondId);
  assert.equal(h.state().payroll[0].paidAmount,400);assert.deepEqual(h.prohibited,[]);
  console.log('K81.7A reproduced: mixed payroll, lost or switched household shares, and reversal of a disputed installment');
}
async function disputed(label,seed,f){
  const h=await boot(seed),before=h.state(),g=group(h);
  assert.ok(h.call('monthlyPayrollGroups').find(r=>r.key===g.key).paymentEvidenceIssue,label);
  assert.equal(g.paymentReview,true,label);
  assert.deepEqual([g.paid,g.outstanding],[null,null],label);
  assert.ok(h.call('payrollHistoryLock',employee,month).locked,label);
  for(const selection of [[],[f.keys.A]]){
    const p=plan(h,selection);
    assert.deepEqual([p.allowed,p.currentPayable,p.selectedPayable],[false,0,0],label);
  }
  await blocked(h,salary,{...f.third,idempotencyKey:'repeat-A'});
  // An intact earlier wage request cannot bless a contradictory month.
  await blocked(h,salary,f.first);
  await blocked(h,undo,f.secondId);
  if(commissionRow(seed))await blocked(h,undo,f.thirdId);
  else await blocked(h,salary,f.third);
  await blocked(h,settle,projectRequest(f.keys.A));
  assert.deepEqual(h.state(),before,label);assert.equal(h.commits.length,0,label);
}
function pointAt(payment,key){
  // Keep the original request internally consistent so a shared allocation
  // can only be detected by comparing the two independent payment entries.
  const intent=JSON.parse(payment.requestFingerprint);
  payment.commissionSelectionKeys=intent.commissionSelectionKeys=[key];
  payment.requestFingerprint=JSON.stringify(intent);
}
async function crossChannel(twin){
  const h=await boot(twin.open),transfer=projectRequest(twin.keys.A);
  const projectId=(await h.call(settle,transfer)).id;
  const values={...twin.third,amount:1600,date:'2026-12-03',commissionSelectionKeys:[twin.keys.B]};
  const paymentId=(await h.call(salary,values)).id;
  assert.equal(group(h).paid,2200);assert.deepEqual(h.prohibited,[]);
  const s=h.state();pointAt(commissionRow(s),twin.keys.A);
  const x=await boot(s);
  assert.equal(group(x).paymentReview,true);
  assert.equal(plan(x).allowed,false);
  await blocked(x,salary,{...values,commissionSelectionKeys:[twin.keys.A]});
  await blocked(x,undo,paymentId);
  await blocked(x,settle,transfer);
  await blocked(x,'deleteProjectCommissionSettlement',projectId);
}
async function controls(single,twin){
  const h=await boot(single.three);
  assert.deepEqual([group(h).paid,group(h).outstanding],[1600,0]);
  await replay(h,single.third,single.thirdId);
  await blocked(h,salary,{...single.third,idempotencyKey:'repeat-A'});
  await h.call(undo,single.thirdId);
  assert.equal(h.state().banks[0].balance,25000);assert.equal(plan(h).currentPayable,600);
  await blocked(h,salary,single.third);
  await h.call(salary,{...single.third,idempotencyKey:'new-A'});
  assert.equal(h.state().banks[0].balance,24400);assert.deepEqual(h.prohibited,[]);

  const b={...twin.third,commissionSelectionKeys:[twin.keys.B],idempotencyKey:'B'};
  for(const legacy of [false,true]){
    const snapshot=record(twin.three);
    if(legacy)for(const payment of snapshot.salaryPayments)delete payment.requestFingerprint;
    const t=await boot(snapshot);
    assert.deepEqual(plan(t).available.map(row=>row.house),['B']);
    assert.equal(plan(t,[twin.keys.B]).selectedPayable,600);
    await blocked(t,salary,{...twin.third,idempotencyKey:'repeat-A'});
    const paid=await t.call(salary,b);
    assert.deepEqual([group(t).paid,group(t).outstanding,t.state().banks[0].balance],[2200,0,29800]);
    await replay(t,b,paid.id);
  }

  // Two different households with equal amounts can also be paid at once.
  // The order of selections is irrelevant. Recipient fees do not change principal.
  const both=await boot(twin.open);
  const values={...request(both,'both',2200,[twin.keys.B,twin.keys.A]),fee:15,feePayer:'recipient'};
  const saved=await both.call(salary,values);
  assert.deepEqual([group(both).paid,both.state().banks[0].balance],[2200,29800]);
  await replay(both,{...values,commissionSelectionKeys:[twin.keys.A,twin.keys.B]},saved.id);
  await both.call(undo,saved.id);
  assert.deepEqual([group(both).paid,both.state().banks[0].balance],[0,32000]);
  assert.deepEqual(both.prohibited,[]);

  // A December project payment for November A plus regular wages and B.
  const a=await boot(twin.open);
  await a.call(settle,projectRequest(twin.keys.A));
  assert.deepEqual(a.prohibited,[]);
  const c=await boot(a.state()),pay={...b,amount:1600,fee:15,date:'2026-12-03'};
  const id=(await c.call(salary,pay)).id;
  assert.deepEqual([group(c).paid,group(c).outstanding,c.state().banks[0].balance],[2200,0,29785]);
  assert.deepEqual(c.prohibited,[]);
  const fresh=await boot(c.state());await replay(fresh,pay,id);
  await fresh.call(undo,id);
  assert.deepEqual([group(fresh).paid,group(fresh).outstanding,fresh.state().banks[0].balance],[600,1600,31400]);
  assert.deepEqual(fresh.prohibited,[]);
}
async function isolated(seed){
  const s=record(seed);
  s.employees.push({id:'F',name:'合成員工乙',dailyRate:2000});
  for(const [worker,period] of [['F',month],[employee,'2026-12']]){
    const id=worker+period;
    s.attendance.push({id:'DAY-'+id,employee:worker,project,date:period+'-02',days:1,dailyRate:2000,amount:2000});
    s.payroll.push({id,employee:worker,month:period,baseSalary:2000,total:2000,status:'未付款'});
    const h=await boot(s),before=h.state();
    assert.equal(h.call('salaryPaymentPlan',id,[]).currentPayable,2000);
    await h.call(salary,{...request(h,'other-'+id,400),payrollId:id,date:'2026-12-03'});
    assert.equal(h.commits.length,1);assert.deepEqual(h.prohibited,[]);
    assert.equal(h.state().banks[0].balance,before.banks[0].balance-400);
    assert.deepEqual(h.state().payroll.find(r=>r.id===seed.payroll[0].id),seed.payroll[0]);
    assert.equal(group(h).paymentReview,true);
  }
}
async function run(){
  const args=process.argv.slice(2);
  assert.ok(!args.length||args.length===1&&['--baseline','--seeds'].includes(args[0]));
  const single=await fixture(['A']),twin=await fixture(['A','B']),s=seeds(single,twin);
  if(args[0]==='--seeds')return console.log(JSON.stringify(s));
  if(args[0]==='--baseline')return reproduce(s,single,twin);
  await controls(single,twin);
  await disputed('mixed',s.mixed,single);
  await disputed('lost',s.lost,twin);
  await disputed('wrong',s.wrong,twin);
  await isolated(s.mixed);
  await crossChannel(twin);
  const damage={
    largerSummary:seed=>seed.payroll[0].paidAmount+=100,
    duplicate:(_,p)=>p.commissionSelectionKeys.push(twin.keys.A),
    paidTwice:seed=>{
      const payment=seed.salaryPayments.find(row=>row.id===twin.secondId);
      payment.baseAmount=0;payment.commissionAmount=600;
      pointAt(payment,twin.keys.A);
    },
    missing:(_,p)=>p.commissionSelectionKeys=[],
    unknown:(_,p)=>{delete p.requestFingerprint;p.commissionSelectionKeys=['SYN-LOST'];},
    wrongAmount:(_,p)=>{p.baseAmount=100;p.commissionAmount=500;},
    conflictingIntent:(_,p)=>{
      const original=JSON.parse(p.requestFingerprint);original.commissionSelectionKeys=[twin.keys.B];
      p.requestFingerprint=JSON.stringify(original);
    },
    wrongWorker:seed=>seed.commissions[0].employee='F',
    wrongMonth:seed=>seed.commissions[0].date='2026-10-10'
  };
  for(const [label,change] of Object.entries(damage)){
    const copy=record(twin.three);change(copy,commissionRow(copy));
    await disputed(label,copy,twin);
  }
  console.log('PASS',4+Object.keys(damage).length,'conflicting payrolls,',rejections,
    'unchanged rejections, equal household shares, wage replay, fresh reversals and cross-month settlements');
}
run().catch(error=>{console.error(error.stack);process.exitCode=1});
