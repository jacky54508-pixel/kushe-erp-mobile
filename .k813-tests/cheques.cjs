'use strict';
// K81.3. In-memory synthetic Store only. Compare K81.2D faults and candidate guards.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {boot,newSeed,record,bank,source}=require('../.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
if(baseline) assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),
  'f995cf770a1bf99e13e626bfd964826f36b5902c4159a41787a1ad230f25dfd6');
const ar='SYN-K30-BILL-C-AR', other=bank+'-B', date='2026-10-20';
const input={receivableId:ar,amount:500,fee:15,feePayer:'company',date,bankId:bank,idempotencyKey:'SYN-IN'};
const move={...input,bankId:other,amount:650,feePayer:'counterparty'};
const account=(s,id=bank)=>s.banks.find(b=>b.id===id);
function seed(){
  const s=newSeed();
  s.banks.push({...account(s),id:other,name:'合成收款銀行乙'});
  return s;
}
function verify(h,first,second){
  const s=h.state();
  for(const [id,net] of [[bank,first],[other,second]]){
    const b=account(s,id), rows=s.bankTransactions.filter(t=>t.bankId===id);
    assert.deepEqual([b.balance,b.income,b.expense,rows.length],[20000+net,net,0,net?1:0]);
    if(net)assert.deepEqual([rows[0].amount,rows[0].actualCredit,rows[0].netAmount],[net,net,net]);
  }
  assert.deepEqual(h.prohibited,[]);
}
let exposed=0,blocked=0;
async function reject(h,work,previouslyAccepted=false,reason=/銀行|帳戶|流水|金額|入帳|手續費|日期|收款|保留款|收入|支出|方向/){
  const before=h.state(),n=h.commits.length;
  if(baseline&&previouslyAccepted){
    await work();
    assert.equal(h.commits.length,n+1);
    exposed++;
  }else{
    await assert.rejects(async()=>work(),reason);
    assert.equal(h.commits.length,n);
    assert.deepEqual(h.state(),before);
    blocked++;
  }
  assert.deepEqual(h.prohibited,[]);
}
async function receipts(retention){
  const suffix=retention?'RetentionReceipt':'Receipt';
  const add='add'+suffix,edit='update'+suffix,remove='delete'+suffix;
  const h=await boot(seed()), r=await h.call(add,input), good=record(h.commits.at(-1));
  verify(h,485,0);
  h.fail(true);
  await reject(h,()=>h.call(edit,r.id,move),false,/Simulated storage failure/);
  h.fail(false);
  await h.call(edit,r.id,move);
  verify(h,0,650);
  assert.equal(h.state().bankTransactions.find(t=>t.sourceId===r.id).id,r.bankTransactionId);
  await h.call(remove,r.id);
  verify(h,0,0);
  for(const patch of [{balance:12345},{income:100,balance:20100}]){
    const s=seed();
    Object.assign(account(s),patch);
    const t=await boot(s);
    await reject(t,()=>t.call(add,input),retention||patch.balance===12345);
    if(baseline)assert.equal(account(t.state()).balance,patch.balance===12345?20485:retention?20585:20100);
  }
  const stale=record(good);
  account(stale,other).balance=333;
  const target=await boot(stale);
  await reject(target,()=>target.call(edit,r.id,move),true);
  if(baseline) verify(target,0,650);
  for(const patch of [{direction:'out'},{type:'支出'},{direction:'out',type:'支出'},
    {fee:20},{feePayer:'counterparty'},{receiptAmount:100},{netAmount:77},
    {amount:77},{actualCredit:77},{date:'2026-10-22'},{bankId:other},{sourceId:'SYN-WRONG'}]){
    const s=record(good);
    Object.assign(s.bankTransactions.find(t=>t.id===r.bankTransactionId),patch);
    const t=await boot(s);
    const conflicting=(patch.direction==='out')!==(patch.type==='支出');
    const unchecked=['direction','fee','feePayer','receiptAmount','netAmount'].some(k=>k in patch);
    await reject(t,()=>t.call(remove,r.id),conflicting||retention&&unchecked);
  }
  if(retention) for(const patch of [{fee:-15},{fee:'invalid'},{feePayer:'invalid'},
    {bankAccountId:bank,bankId:other},{date:'2026-02-30'}]){
    const t=await boot(record(good));
    await reject(t,()=>t.call(edit,r.id,{...input,...patch}),true);
  }
}
async function ticket(purpose){
  const h=await boot(seed()), snap=()=>h.call('receivableChequeSnapshot',ar);
  const pending=await h.call('saveReceivableCheque',ar,{number:'SYN-CHQ',purpose,amount:500,
    receivedDate:date,dueDate:date,reminderDays:1,expectedSnapshot:snap(),idempotencyKey:'SYN-CREATE'});
  const clear=()=>h.call('clearReceivableCheque',ar,pending.id,{date,bankId:bank,fee:15,
    feePayer:'company',confirmed:true,idempotencyKey:'SYN-CLEAR',expectedSnapshot:snap()});
  h.fail(true);
  await reject(h,clear,false,/Simulated storage failure/);
  verify(h,0,0);
  h.fail(false);
  const row=await clear();
  verify(h,485,0);
  const tx=h.state().bankTransactions.find(t=>t.id===row.bankTransactionId);
  assert.deepEqual([tx.chequeId,tx.sourceId,tx.fee,tx.receiptAmount],[pending.id,row.receiptId,15,500]);
  await reject(h,()=>h.call('cancelReceivableCheque',ar,pending.id,
    {reason:'SYN-VOID',expectedSnapshot:snap()}),false,/已兌現|待兌現/);
  verify(h,485,0);
}
(async()=>{
  await receipts(false);
  await receipts(true);
  await ticket('current');
  await ticket('retention');
  console.log('K81.3 incoming bank controls', {baseline,exposed,blocked});
})().catch(e=>{console.error(e);process.exitCode=1});
