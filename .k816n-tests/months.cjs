'use strict';
// Two source months, one project transfer in December. No persistent storage.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {newSeed,boot,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const employee='SYN-E',project='SYN-P',rows=[['2026-10',2000,600],['2026-11',1800,300]];
function seed(){
  const s=newSeed();
  for(const k in s)if(Array.isArray(s[k])&&k!=='banks')s[k]=[];
  s.meta={};s.banks=s.banks.filter(b=>b.id===bank);
  s.employees=[{id:employee,name:'合成員工'}];s.projects=[{id:project,name:'合成案場'}];
  for(const [month,baseSalary,commission] of rows){
    const date=month+'-15',amount=commission*10,billingId='INV-'+month,receivableId='AR-'+month;
    s.attendance.push({id:'D-'+month,employee,project,date,days:1,dailyRate:baseSalary,amount:baseSalary});
    s.payroll.push({id:'W-'+month,employee,month,baseSalary,commission,total:baseSalary+commission,status:'未付款'});
    s.billings.push({id:billingId,number:billingId,date,project,amount,total:amount,receivableId});
    s.receivables.push({id:receivableId,billingId,project,amount,received:amount});
    s.commissions.push({id:'C-'+month,employee,project,date,sourceType:'billing',billingId,untaxedAmount:amount,
      rate:10,commission,status:'已列入薪資'});
  }
  return s;
}
function check(h,settled,wages){
  const s=h.state(),groups=h.call('monthlyPayrollGroups'),tx=s.bankTransactions;
  const debit=(settled?900:0)+rows.slice(0,wages).reduce((n,r)=>n+r[1],0);
  assert.equal(groups.length,2);
  assert.deepEqual([s.commissionSettlements.length,s.salaryPayments.length,tx.length],[+settled,wages,+settled+wages]);
  assert.deepEqual([s.banks[0].balance,s.banks[0].expense,tx.reduce((n,t)=>n+t.amount,0)],[20000-debit,debit,debit]);
  if(settled){
    const [c]=s.commissionSettlements,bankRows=tx.filter(t=>t.sourceType==='project_commission_settlement');
    assert.equal(bankRows.length,1);
    const [t]=bankRows;
    assert.deepEqual([t.id,t.sourceId,t.date,t.salaryAmount,t.fee,t.employeeNetAmount,t.actualDebit],
      [c.bankTransactionId,c.id,'2026-12-03',900,15,885,900]);
  }
  rows.forEach(([month,base,commission],i)=>{
    const g=groups.find(r=>r.month===month),p=h.call('salaryPaymentPlan',g.primaryPayrollId);
    const paid=(settled?commission:0)+(i<wages?base:0),total=base+commission;
    assert.deepEqual([g.total,g.paid,g.outstanding,p.recordedPaid,p.currentPayable],[total,paid,total-paid,paid,total-paid]);
    assert.deepEqual(Array.from(g.projectSettlementHistory,r=>r.amount),settled?[commission]:[]);
    assert.equal(g.history.reduce((n,r)=>n+r.amount,0),paid);
    assert.equal(h.call('payrollHistoryLock',employee,month).locked,paid>0);
  });
  assert.deepEqual(h.state(),s);assert.deepEqual(h.prohibited,[]);
}
async function run(){
  const h=await boot(seed()),preview=h.call('projectCommissionSettlementPreview',employee,project);
  assert.ok(preview.allowed);
  assert.deepEqual(record(preview.monthAmounts),{'2026-10':600,'2026-11':300});
  check(h,false,0);
  const values={employeeId:employee,projectId:project,selectionKeys:preview.selectionKeys,amount:900,
    bankId:bank,date:'2026-12-03',fee:15,feePayer:'recipient',idempotencyKey:'SYN-ALL'};
  const transfer=await h.call('addProjectCommissionSettlement',values);
  const x=await boot(h.commits.at(-1));
  assert.equal((await x.call('addProjectCommissionSettlement',values)).id,transfer.id);
  assert.equal(x.commits.length,0);
  check(x,true,0);
  const payments=[];
  for(const [month,amount] of rows){
    const p=await x.call('addSalaryPayment',{payrollId:'W-'+month,bankId:bank,amount,date:'2026-12-05',
      fee:0,feePayer:'company',idempotencyKey:'SYN-W-'+month});
    assert.deepEqual([p.baseAmount,p.commissionAmount],[amount,0]);
    payments.push(p.id);check(x,true,payments.length);
  }
  const y=await boot(x.commits.at(-1));check(y,true,2);
  while(payments.length){await y.call('deleteSalaryPayment',payments.pop());check(y,true,payments.length)}
  await y.call('deleteProjectCommissionSettlement',transfer.id);
  const restored=await boot(y.commits.at(-1));check(restored,false,0);
  assert.ok(restored.call('projectCommissionSettlementPreview',employee,project,values.selectionKeys).allowed);
  console.log('PASS October 600 + November 300, one December debit 900 (employee receives 885), two wages and full reversal');
}
run().catch(e=>{console.error(e);process.exitCode=1});
