'use strict';
// Two synthetic dialogs exercise the actual payroll submit handler and Store.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const alt='SYN-ALT',edit='updateSalaryPayment';
const first={payrollId:'SYN-P1',amount:600,fee:15,date:'2026-11-29',bankId:bank,
  paymentMethod:'銀行轉帳',feePayer:'company',idempotencyKey:'SYN-DEBIT'};
const next={...first,date:'2026-12-02',fee:10,feePayer:'recipient',bankId:alt,note:'new'};

function seed(){
  const s=newSeed();
  for(const key of Object.keys(s))if(Array.isArray(s[key])&&key!=='banks')s[key]=[];
  s.meta={};s.banks=s.banks.filter(row=>row.id===bank);
  s.banks.push({id:alt,name:'合成乙銀行',openingBalance:5000,balance:5000,income:0,expense:0});
  s.projects=[{id:'SYN-SITE',name:'測試案場'}];
  for(const n of [1,2]){
    const employee='SYN-W'+n;
    s.employees.push({id:employee,name:'合成員工'+n});
    s.attendance.push({id:'SYN-A'+n,employee,project:s.projects[0].id,date:'2026-11-01',days:1,dailyRate:2000,amount:2000});
    s.payroll.push({id:'SYN-P'+n,employee,month:'2026-11',baseSalary:2000,total:2000,commission:0,status:'未付款'});
  }
  return s;
}

const source=fs.readFileSync('assets/js/payroll.js','utf8').replace('window.KushePayroll={','window.KushePayroll={openPayment,');
function form(h,id,changes,missing=false){
  const fields={...h.state().salaryPayments.find(row=>row.id===id),...changes};
  const nodes=new Map(),messages=[],writes=[];
  let closed=false;
  function node(){
    return {querySelector(q){if(!nodes.has(q))nodes.set(q,node());return nodes.get(q)},
      querySelectorAll(){return []},remove(){closed=true},addEventListener(){},style:{},dataset:{}};
  }
  const document={...node(),createElement:node,body:{appendChild(){}}};
  const store=new Proxy({},{get:(_,key)=>missing&&key==='salaryEditSnapshot'?undefined:(...args)=>{
    if(key===edit)writes.push(args[1]);
    return h.call(key,...args);
  }});
  const window={KuSheERPStore:store,KushePhase1:{toast:m=>messages.push(m)},KusheKpi:{register(){}},addEventListener(){}};
  class FormData{get(key){return String(fields[key]??'')}}
  vm.runInNewContext(source,{document,window,console,FormData,setTimeout(){},setInterval(){},clearTimeout(){}});
  window.KushePayroll.openPayment('',id);
  const dialog=nodes.get('form');
  return {messages,writes,opened:!!dialog?.onsubmit,closed:()=>closed,
    submit:()=>dialog.onsubmit({preventDefault(){}}),button:()=>nodes.get('button[type="submit"]')};
}

function verify(h,expected){
  const s=h.state(),[p]=s.salaryPayments,[tx]=s.bankTransactions;
  assert.equal(s.bankTransactions.length,1);
  assert.deepEqual([p.amount,p.date,p.bankId,p.fee,p.feePayer,p.note],
    [600,expected.date,expected.bankId,expected.fee,expected.feePayer,expected.note]);
  const company=expected.feePayer==='company',debit=company?615:600;
  assert.deepEqual([tx.sourceId,tx.id,tx.date,tx.bankId,tx.amount,tx.employeeNetAmount],
    [p.id,p.bankTransactionId,expected.date,expected.bankId,debit,company?600:590]);
  assert.deepEqual([s.payroll[0].paidAmount,s.payroll[0].payDate,s.payroll[0].bankId],[600,expected.date,expected.bankId]);
  assert.deepEqual(s.banks.map(b=>b.balance),company?[19385,5000]:[20000,4400]);
  assert.doesNotMatch(JSON.stringify(s),/expectedSalarySnapshot/);
  assert.deepEqual(h.prohibited,[]);
}

async function stale(data,id,queued){
  const h=await boot(data),old=form(h,id,{note:'older-note'}),fresh=form(h,id,next);
  assert.ok(old.opened&&fresh.opened);
  if(queued)await Promise.all([fresh.submit(),old.submit()]);
  else{
    h.fail(true);await fresh.submit();h.fail(false);
    assert.deepEqual(h.state(),data);assert.equal(h.commits.length,0);
    assert.match(fresh.messages.at(-1),/Simulated storage failure/);
    await fresh.submit();verify(h,next);
    await old.submit();
  }
  assert.equal(h.commits.length,baseline?2:1);
  const z=await boot(h.state());
  verify(z,baseline?{...first,note:'older-note'}:next);
  if(!baseline){
    assert.equal(old.writes.length,queued?1:0);
    assert.match(old.messages.at(-1),/已變更.*核對/);
    assert.equal(old.closed(),false);assert.equal(old.button().disabled,false);
    assert.deepEqual(h.state(),h.commits[0]);
    const reopened=form(z,id,{note:'confirmed'});await reopened.submit();
    verify(z,{...next,note:'confirmed'});assert.equal(z.commits.length,1);
  }
  assert.deepEqual(h.prohibited,[]);
}

async function scope(data,id){
  const h=await boot(data),snapshot=h.call('salaryEditSnapshot',id);
  assert.ok(snapshot);
  assert.equal(form(h,id,next,true).opened,false);
  for(const change of [d=>d.payroll[0].note='changed',d=>d.bankTransactions[0].note='changed',d=>d.salaryPayments[0].note='changed']){
    const s=record(data);change(s);
    const other=await boot(s);
    await assert.rejects(other.call(edit,id,{...next,expectedSalarySnapshot:snapshot}),e=>e.code==='STALE_SALARY_EDIT');
    assert.deepEqual(other.state(),s);assert.equal(other.commits.length,0);assert.deepEqual(other.prohibited,[]);
  }
  const dialog=form(h,id,next);
  await h.call('addSalaryPayment',{...first,payrollId:'SYN-P2',idempotencyKey:'SYN-OTHER'});
  assert.equal(h.call('salaryEditSnapshot',id),snapshot);
  await dialog.submit();
  assert.equal(h.commits.length,2);
  assert.deepEqual(h.state().banks.map(b=>b.balance),[19385,4400]);
  assert.deepEqual(h.prohibited,[]);
}

(async()=>{
  const h=await boot(seed()),p=await h.call('addSalaryPayment',first);
  await assert.rejects(h.call(edit,p.id,next),/新版來源式/);
  assert.equal(form(h,p.id,next).opened,false);
  assert.equal(h.commits.length,1);assert.deepEqual(h.prohibited,[]);
  const data=h.state();
  for(const key of ['paymentAllocationVersion','baseAmount','commissionAmount','commissionSelectionKeys','requestFingerprint'])
    delete data.salaryPayments[0][key];
  for(const queued of [false,true])await stale(data,p.id,queued);
  if(!baseline)await scope(data,p.id);
  console.log(baseline?'BASELINE stale salary edits reproduced':'PASS salary edit, race, scope, retry, reload and v2 lock');
})().catch(e=>{console.error(e);process.exitCode=1});
