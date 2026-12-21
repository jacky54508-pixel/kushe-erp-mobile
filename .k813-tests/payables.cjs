'use strict';
// Exercise only public writers in the in-memory Store fixture.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {boot,newSeed,vendor,source}=require('../.k46-tests/store_fixture.cjs');
const baseline=process.argv[2]==='--baseline';
if(baseline) assert.equal(createHash('sha256').update(source).digest('hex'),
  'f995cf770a1bf99e13e626bfd964826f36b5902c4159a41787a1ad230f25dfd6');
const add='addPayablePayment', edit='updatePayablePayment', remove='deletePayablePayment';
const bank=(s,id='A')=>s.banks.find(b=>b.id===id);
const ledger=s=>s.bankTransactions.filter(t=>t.sourceType==='payable_payment');
let rejected=0;
async function blocked(h,...args){
  const before=h.state(), commits=h.commits.length;
  await assert.rejects(async()=>h.call(...args));
  assert.equal(h.commits.length,commits);
  assert.deepEqual(h.state(),before);
  assert.deepEqual(h.prohibited,[]);
  rejected++;
}
async function prepare(monthly=false){
  const s=newSeed();
  for(const id of ['A','B']) s.banks.push({id,openingBalance:10000,balance:10000,income:0,expense:0});
  const h=await boot(s);
  const {payableId}=await h.call('addInventoryReceipt',{material:'material-'+vendor,date:'2026-10-01',
    quantity:10,unitPrice:100,idempotencyKey:'stock-1',...(monthly?{settlementMode:'monthly-tax'}:{})});
  const pay={payableId,date:'2026-10-15',bankId:'A',amount:400,fee:15,feePayer:'company',idempotencyKey:'pay-1'};
  if(monthly){
    await blocked(h,add,pay);
    const preview=h.call('materialMonthlySettlementPreview',payableId);
    assert.equal(preview.grossAmount,1050);
    await h.call('closeMaterialMonthlySettlement',payableId,preview.snapshot);
  }
  const {id}=await h.call(add,pay);
  const before=h.state();
  assert.equal((await h.call(add,pay)).id,id);
  assert.deepEqual(h.state(),before);
  assert.equal(bank(before).balance,9585);
  await blocked(h,add,{...pay,amount:401});
  return {h,pay,id};
}
async function flows(monthly){
  const {h,pay,id}=await prepare(monthly);
  const remaining=monthly?650:600;
  const next={...pay,idempotencyKey:'pay-2',amount:remaining,bankId:'B',feePayer:'recipient',date:'2026-10-10'};
  const second=await h.call(add,next);
  const s=h.state(), ap=s.payables[0];
  assert.equal(ap.paid,400+remaining);
  assert.equal(ap.status,'已付清');
  assert.equal(bank(s,'B').balance,10000-remaining);
  assert.equal(ap.payDate,baseline?next.date:pay.date);
  assert.equal(ap.bankId,baseline?'B':'A');
  await blocked(h,add,{...pay,idempotencyKey:'excess'});
  h.fail(true);
  await blocked(h,remove,id);
  h.fail(false);
  await h.call(edit,second.id,{amount:300,bankId:'A',fee:10});
  assert.equal(bank(h.state(),'B').balance,10000);
  assert.equal(bank(h.state()).balance,baseline?9275:9285);
  assert.equal(ledger(h.state()).length,2);
  await h.call(remove,second.id);
  await h.call(remove,id);
  const restored=await boot(h.state());
  assert.equal(bank(restored.state()).balance,10000);
  assert.equal(ledger(restored.state()).length,0);
  if(baseline){
    await restored.call(add,pay);
    assert.equal(bank(restored.state()).balance,9585);
  }else{
    await blocked(restored,add,pay);
    await blocked(restored,add,next);
    await restored.call(add,{...pay,idempotencyKey:'new-payment'});
    assert.equal(bank(restored.state()).balance,9585);
  }
  assert.deepEqual(h.prohibited,[]);
  assert.deepEqual(restored.prohibited,[]);
}
async function guards(){
  const {h,pay,id}=await prepare();
  const retry={...pay,idempotencyKey:'pay-2'};
  async function compare(k,...args){
    if(baseline) await k.call(...args);
    else await blocked(k,...args);
  }
  for(const fields of [{bankAccountId:'B'},{fee:-5},{fee:'invalid'},{date:'2026-02-31'},{feePayer:'unknown'}]){
    await compare(await boot(h.state()),edit,id,{...pay,...fields});
  }
  if(!baseline){
    const legacy=h.state();
    const b=bank(legacy);
    legacy.bankTransactions.push({id:'SYN-OLD',bankId:'A',date:'2026-01-01',type:'expense',actualDebit:10});
    b.expense+=10; b.balance-=10;
    const old=await boot(legacy);
    await old.call(add,retry);
    assert.equal(bank(old.state()).balance,9160);
    assert.deepEqual(old.state().bankTransactions.at(-1),legacy.bankTransactions.at(-1));
    for(const patch of [{expense:0,balance:10000},{balance:12345}]){
      const stale=h.state();
      Object.assign(bank(stale),patch);
      await blocked(await boot(stale),add,retry);
    }
  }
  const low=h.state();
  low.payables[0].paid=0;
  const k=await boot(low);
  await compare(k,add,{...retry,amount:1000});
  assert.equal(k.state().payments.reduce((n,p)=>n+p.amount,0),baseline?1400:400);
  assert.equal(bank(k.state()).balance,baseline?8570:9585);
  const high=h.state();
  high.payables[0].paid=500;
  await compare(await boot(high),remove,id);
  await compare(await boot(high),edit,id,{...pay,amount:500});
  const duplicate=h.state();
  duplicate.banks.push({...bank(duplicate)});
  await compare(await boot(duplicate),add,retry);
  const mismatch=h.state();
  ledger(mismatch)[0].feePayer='recipient';
  await compare(await boot(mismatch),remove,id);
  const underflow=h.state();
  Object.assign(bank(underflow),{expense:100,balance:9900});
  await compare(await boot(underflow),remove,id);
}
(async()=>{
  await flows(false);
  await flows(true);
  await guards();
  console.log(baseline?'K81.2D reproduced AP retry, edit, backdated summary and integrity gaps':
    'PASS: inventory and monthly AP, partial payments, fees, edits, reversals, rollback, reload, blocked='+rejected);
})().catch(e=>{console.error(e);process.exitCode=1});
