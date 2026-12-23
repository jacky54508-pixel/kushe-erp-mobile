'use strict';
// Store fixture uses only synthetic records and an in-memory transaction sink.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const day1='2026-11-30',day2='2026-12-01',month='2026-12',projectId='P';
const settlement='addProjectCommissionSettlement',salary='addSalaryPayment';
const view=(h,keys=[],employee='E')=>h.call('projectCommissionSettlementPreview',employee,projectId,keys);
const group=h=>h.call('monthlyPayrollGroups').find(g=>g.month===month&&g.employeeId==='E');
const payment={date:'2026-12-10',bankId:bank,fee:15,feePayer:'company',idempotencyKey:'SYN-W'};
const project=(keys,amount,employeeId='E')=>({...payment,employeeId,projectId,selectionKeys:keys,amount});
const wages=(h,keys,amount)=>({...payment,payrollId:group(h).primaryPayrollId,commissionSelectionKeys:keys,amount});

async function fixture(){
  const s=newSeed();
  for(const k in s)if(Array.isArray(s[k])&&k!=='banks')s[k]=[];
  s.meta={};s.banks=s.banks.filter(b=>b.id===bank);
  s.employees=['E','F'].map(id=>({id,name:'合成員工'+id,dailyRate:2000}));
  s.customers=[{id:'C',name:'合成客戶'}];s.projects=[{id:projectId,name:'合成案場',customer:'C'}];
  const days=[[day1,[['A',6000],['B',3000]]],[day2,[['B',3000]]]];
  for(const [date,lines] of days){
    const total=lines.reduce((a,[,price])=>a+price,0);
    s.billings.push({id:'B'+date,number:'SYN-'+date,project:projectId,date,amount:total,total,receivableId:'R'+date});
    s.receivables.push({id:'R'+date,billingId:'B'+date,project:projectId,amount:total,received:total});
  }
  const h=await boot(s);
  for(const [date,prices] of days){
    const lines=prices.map(([house,inputPrice])=>({project:projectId,house,item:'合成',itemName:'合成',unit:'式',qty:'1',
      inputPrice,unitPrice:inputPrice,taxMode:'未稅',billable:true,sourceType:'manual',pricingType:'actual',workItemId:''}));
    const d={date,employeeIds:['E','F'],lines,workRates:{E:'2000',F:'2000'},workMode:'daily',workQty:0.5,
      commissionEnabled:true,commissionRateRule:'agreed-percent-v1',commissionRates:{E:'10',F:'10'},note:'合成'};
    await h.call('saveDailyBatch',d,'',{strictRows:true,draftRowKeys:lines.map((_,i)=>date+'-'+i),
      expectedDailyDraftSnapshot:h.call('dailyDraftSnapshot',d,''),expectedDraftPrincipal:'SYN-OWNER'});
  }
  assert.deepEqual(h.prohibited,[]);
  const seed=h.state();
  for(const log of seed.dailyLogs)for(const item of log.items)item.billingId='B'+log.date;
  return seed;
}

async function accepted(h,method,request){
  const before=h.state(),n=h.commits.length;
  const created=await h.call(method,request);
  const after=h.state();
  assert.equal(h.commits.length,n+1);
  assert.equal(after.bankTransactions.length,before.bankTransactions.length+1);
  assert.equal(after.banks[0].balance,before.banks[0].balance-request.amount-request.fee);
  assert.equal(created.amount,request.amount);
  assert.deepEqual(h.prohibited,[]);
}
async function blocked(h,method,request){
  const before=h.state(),n=h.commits.length;
  await assert.rejects(h.call(method,request),/來源|重複|核對|衝突/);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
}

async function run(){
  const original=await fixture(),normal=await boot(original);
  // Two employees, one log per person containing A and B, another day at B.
  const all=view(normal),current=all.availableAllocations.find(a=>a.date===day2);
  const prior=all.availableAllocations.filter(a=>a.date===day1);
  assert.deepEqual(record(all.monthAmounts),{'2026-11':900,'2026-12':300});
  assert.equal(prior[0].commissionId,prior[1].commissionId);
  assert.deepEqual(Array.from(prior,r=>r.house).sort(),['A','B']);
  assert.equal(current.house,'B');
  assert.equal(group(normal).total,1300);
  await accepted(normal,settlement,project(all.selectionKeys,1200));
  const other=view(normal,[],'F');
  assert.equal(other.total,1200);
  await accepted(normal,settlement,{...project(other.selectionKeys,1200,'F'),idempotencyKey:'SYN-F'});
  const legalSalary=await boot(original);
  await accepted(legalSalary,salary,wages(legalSalary,[current.allocationKey],1300));

  // Only the commission row ID differs. Capture both valid keys from independent
  // clean snapshots, so even a stale client can submit either key to the writer.
  const cleanCopy=record(original),copy=cleanCopy.commissions.find(c=>c.id===current.commissionId);
  assert.equal(copy.sourceType,'daily-log');
  copy.id='SYN-COPY';
  const second=view(await boot(cleanCopy)).availableAllocations.find(a=>a.date===day2);
  const keys=[current.allocationKey,second.allocationKey];
  assert.equal(new Set(keys).size,2);
  const damaged=record(original);
  damaged.commissions.push(copy);
  const h=await boot(damaged);
  if(baseline){
    assert.equal(group(h).commission,300);
    assert.equal(view(h,keys).total,600);
    await accepted(h,settlement,project(keys,600));
    assert.equal(h.state().banks[0].balance,19385);
    console.log('Reproduced K81.6U: B commission 300, duplicate transfer 600 plus fee 15');
    return;
  }
  for(const reverse of [false,true]){
    const s=record(damaged);
    if(reverse)s.commissions.reverse();
    const x=await boot(s),before=x.state();
    const safe=view(x);
    assert.ok(!safe.selectionKeys.some(k=>keys.includes(k)));
    for(const selection of [[keys[0]],[keys[1]],keys,[...keys,prior[0].allocationKey]]){
      const amount=selection.length===3?600+prior[0].amount:selection.length*300;
      assert.equal(view(x,selection).allowed,false);
      await blocked(x,settlement,project(selection,amount));
      if(selection.length===3)continue;
      const plan=x.call('salaryPaymentPlan',group(x).primaryPayrollId,selection);
      assert.equal(plan.allowed,false);
      await blocked(x,salary,wages(x,selection,1300));
    }
    // Older clients may use a commission ID instead of an allocation key.
    for(const id of [current.commissionId,copy.id]){
      assert.equal(view(x,[id]).allowed,false);
      await blocked(x,settlement,project([id],300));
    }
    assert.equal(x.commits.length,0);
    assert.deepEqual(x.state(),before);
    assert.deepEqual(x.prohibited,[]);
  }
  const unaffected=await boot(damaged);
  await accepted(unaffected,settlement,project(other.selectionKeys,1200,'F'));
  await accepted(await boot(damaged),settlement,project(prior.map(a=>a.allocationKey),900));
  // Copy E's row under F. Both employees keep their own daily sources.
  const misplaced=record(original);
  misplaced.commissions.push({...copy,employee:'F'});
  const m=await boot(misplaced);
  assert.equal(view(m,[],'F').total,1200);
  assert.equal(view(m).total,1200);
  assert.deepEqual(Array.from(m.call('commissionSourceReviews'),r=>r.commissionId),[copy.id]);
  await blocked(m,settlement,project([copy.id],300,'F'));
  await accepted(m,settlement,project(other.selectionKeys,1200,'F'));
  await accepted(m,settlement,{...project(all.selectionKeys,1200),idempotencyKey:'SYN-E-OK'});
  const ambiguous=record(original);
  ambiguous.commissions.find(c=>c.id===current.commissionId).employeeId='F';
  await blocked(await boot(ambiguous),settlement,project([current.allocationKey],300));
  const shifted=record(original);
  shifted.commissions.push({...copy,date:day1,commission:420});
  const q=await boot(shifted);
  assert.equal(view(q).total,900);
  assert.deepEqual(Array.from(q.call('commissionSourceReviews'),r=>r.month).sort(),['2026-11','2026-12']);
  await blocked(q,settlement,project([copy.id],420));
  console.log('PASS 21 rejected synthetic payment attempts, zero writes. Same house on distinct days, multi-house, mixed payroll and independent employees preserved.');
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
