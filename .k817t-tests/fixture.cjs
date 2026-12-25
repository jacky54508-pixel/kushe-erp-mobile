'use strict';
// The Store comes from the working directory so the same tests can run on the
// reviewed parent with --baseline. All persistence is the synthetic memory stub.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,newSeed,record,bank}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const bill='SYN-K30-BILL-C',ar=bill+'-AR',alt='SYN-BANK-2',due='2026-11-30',later='2026-12-02';
function seed(){
  const s=newSeed();
  for(const [field,id] of Object.entries({billings:bill,receivables:ar,projects:'SYN-K30-PROJECT-C',banks:bank}))
    s[field]=s[field].filter(r=>r.id===id);
  for(const field of ['receipts','retentionReceipts','bankTransactions','payroll','salaryPayments',
    'dailyLogs','attendance','invoices','commissions','materialUsages','payments','payables','commissionSettlements'])
    s[field]=[];
  s.meta={};
  s.banks.push({id:alt,name:'合成乙行',openingBalance:5000,balance:5000,income:0,expense:0});
  return s;
}
const snapshot=h=>h.call('receivableChequeSnapshot',ar);
const tickets=s=>s.receivables[0].receivableCheques||[];
const ticket=(h,purpose,key,changes={})=>({purpose,number:'AB00123',issuerBank:'合成A行',
  amount:400,receivedDate:'2026-11-29',dueDate:due,reminderDays:1,
  expectedSnapshot:snapshot(h),idempotencyKey:'SYN-register-'+key,...changes});
const deposit=(h,key,changes={})=>({date:due,bankId:bank,fee:0,feePayer:'company',confirmed:true,
  note:'',expectedSnapshot:snapshot(h),idempotencyKey:'SYN-clear-'+key,...changes});
const save=(h,input,id='')=>h.call('saveReceivableCheque',ar,input,id);
const clear=(h,id,input)=>h.call('clearReceivableCheque',ar,id,input);
const cancel=(h,id,expectedSnapshot=snapshot(h))=>
  h.call('cancelReceivableCheque',ar,id,{reason:'合成退票',expectedSnapshot});
const summary=s=>[s.receivables[0].received,s.receivables[0].retentionReceived,
  ...s.banks.map(b=>b.balance),s.bankTransactions.length];
async function unchanged(h,work,pattern){
  const before=h.state(),count=h.commits.length;
  if(pattern)await assert.rejects(work,pattern);
  else await work();
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,count);
  assert.deepEqual(h.prohibited,[]);
}
async function reload(h){
  const before=h.state();
  assert.deepEqual(h.prohibited,[]);
  if(h.commits.length)assert.deepEqual(h.commits.at(-1),before);
  const z=await boot(before);
  assert.deepEqual(z.state(),before);
  assert.deepEqual(z.prohibited,[]);
  assert.equal(z.commits.length,0);
  return z;
}
module.exports={assert,baseline,boot,seed,record,bank,alt,ar,due,later,snapshot,tickets,ticket,
  deposit,save,clear,cancel,summary,unchanged,reload};
