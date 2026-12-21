'use strict';
// K81.2D. Compare K81.2C against the candidate on fabricated records only.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {newSeed,boot,bank,source,record} = require('../.k46-tests/store_fixture.cjs');
const base=process.argv.includes('--baseline');
if(base) assert.equal(createHash('sha256').update(source).digest('hex'),
  '99f4972cad06723c0bb4ce8688a139ef53b86bfbdd4b0071c716950055968066');
const id = 'SYN-K30-BILL-C', ar = id+'-AR', date = '2026-10-20', due = '2026-10-22';
const current = 'current', retention = 'retention';
const api = {[current]:'addReceipt', [retention]:'addRetentionReceipt'};
const remove = {[current]:'deleteReceipt', [retention]:'deleteRetentionReceipt'};
const collections = {[current]:'receipts', [retention]:'retentionReceipts'};
const principal = {[current]:18000,[retention]:2000};
const newPayment = (purpose, amount, key, fee=0, feePayer='company') => ({
  receivableId:ar, date, bankId:bank, paymentMethod:'銀行轉帳',
  amount, fee, feePayer, idempotencyKey:key,
  ...(purpose===current?{collectionType:'bank',cashAmount:amount,deductions:[]}:{})
});
const capacity = (h, purpose) => h.call('receivableChequeCapacity', ar, purpose);
const snapshot = h => h.call('receivableChequeSnapshot', ar);
const receiptRows = (s,purpose) => s[collections[purpose]].filter(r=>r.receivableId===ar);
const transactions = s => s.bankTransactions.filter(r=>r.bankId===bank);
const balance = s => s.banks.find(r=>r.id===bank).balance;
const billStatus = h => h.state().billings.find(b=>b.id===id).status;
const count = {reloads:0,rejected:0,duplicate:0};
async function reload(h) {
  assert.deepEqual(h.prohibited, []);
  const restored = await boot(h.commits.at(-1));
  for(const key of ['banks','bankTransactions','receipts','retentionReceipts','billings','receivables']) {
    assert.deepEqual(restored.state()[key], h.state()[key]);
  }
  assert.deepEqual(restored.prohibited, []);
  count.reloads++;
  return restored;
}
async function unchanged(h, attempt, error) {
  const before = h.state(), n = h.commits.length;
  if(error){await assert.rejects(async()=>attempt(),error);count.rejected++;}
  else {await attempt();count.duplicate++;}
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.state(),before);
  assert.deepEqual(h.prohibited,[]);
}
function verify(h, entries, reserved) {
  const s = h.state(), txs = transactions(s), a = s.receivables.find(r=>r.id===ar);
  const b = s.billings.find(row=>row.id===id);
  const financial = h.call('receivableFinancialState',ar);
  assert.equal(financial.valid,true,financial.issues.join(' '));
  assert.deepEqual(record(h.call('billingFinancialState',id).settlement),record(financial.settlement));
  const posted = entries.reduce((sum,item)=>sum+item.net,0);
  assert.equal(balance(s),20000+posted);
  assert.equal(txs.length,entries.length);
  assert.equal(new Set(txs.map(t=>t.id)).size,entries.length);
  assert.equal(txs.reduce((sum,t)=>sum+t.amount,0),posted);
  const totals = {};
  for(const kind of [current,retention]){
    const items = entries.filter(x=>x.purpose===kind), rows = receiptRows(s,kind);
    assert.equal(rows.length,items.length);
    for(const item of items){
      const receipt=rows.find(r=>r.amount===item.amount);
      assert.ok(receipt);
      const linked=txs.filter(t=>t.id===receipt.bankTransactionId&&t.sourceId===receipt.id);
      assert.equal(linked.length,1);
      const [tx]=linked;
      assert.equal(tx.sourceType,kind===retention?'retention_receipt':'receivable_receipt');
      assert.equal(tx.receivableId,ar);
      assert.equal(tx.amount,item.net);
      assert.equal(receipt.netAmount,item.net);
      assert.equal(tx.fee,item.fee);
      assert.equal(tx.feePayer,item.feePayer);
      assert.equal(tx.date,item.date);
      if(item.ticket){
        assert.equal(receipt.chequeId,item.ticket);
        assert.equal(tx.chequeId,item.ticket);
      }
    }
    totals[kind]=items.reduce((sum,x)=>sum+x.amount,0);
    const left=principal[kind]-totals[kind], cap=capacity(h,kind);
    assert.deepEqual([cap.outstanding,cap.available,cap.reserved,cap.inconsistent],
      [left,left-reserved[kind],reserved[kind],false]);
    const f=financial.settlement;
    assert.equal(kind===retention?f.retentionOutstanding:f.outstanding,left);
    assert.equal(kind===retention?f.pendingRetentionReserved:f.pendingChequeReserved,reserved[kind]);
  }
  assert.equal(a.received,totals.current);
  for(const r of [a,b]){
    assert.equal(r.retentionReceived,totals.retention);
    assert.equal(r.remainingRetention,2000-totals.retention);
  }
  const [claim]=h.call('retentionClaimRows',ar,due);
  assert.equal(claim.availableToClaim,2000-totals.retention-reserved.retention);
  assert.equal(claim.reminderState,totals.retention===2000?'settled':
    claim.availableToClaim===0?'pending_cheque':'unplanned');
  assert.deepEqual(h.prohibited,[]);
}

async function run(mask,retentionFirst){
  let h=await boot(newSeed());
  const reserved={current:0,retention:0}, entries=[];
  const kinds=[current,retention];
  const order=retentionFirst?[retention,current]:kinds;
  const part={current:7000,retention:400}, rest={current:11000,retention:1600};
  const fee=[15,5,30,10], payer=i=>mask&(1<<i)?'company':'counterparty';
  const net=(amount,i)=>amount-(payer(i)==='company'?fee[i]:0);
  const commit=async(work)=>{
    const before=h.commits.length, out=await work();
    assert.equal(h.commits.length,before+1);
    verify(h,entries,reserved);
    h=await reload(h);
    verify(h,entries,reserved);
    return out;
  };
  const register=async(kind,number,amount)=>{
    const data={number,amount,receivedDate:date,dueDate:due,reminderDays:3,
      expectedSnapshot:snapshot(h),idempotencyKey:'SYN-SAVE-'+number,
      ...(kind===retention?{purpose:kind}:{})};
    reserved[kind]+=amount;
    const row=await commit(()=>h.call('saveReceivableCheque',ar,data));
    assert.equal(row.status,'pending');
    return row;
  };
  verify(h,entries,reserved);
  const back={};
  for(const kind of kinds) back[kind]=await register(kind,'SYN-RETURN-'+kind,rest[kind]);
  for(const kind of kinds) {
    const i=kinds.indexOf(kind), amount=part[kind],input=newPayment(kind,amount,'SYN-TX-'+kind,fee[i],payer(i));
    entries.push({purpose:kind,amount,fee:fee[i],feePayer:payer(i),date,net:net(amount,i)});
    await commit(()=>h.call(api[kind],input));
    await unchanged(h,()=>h.call(api[kind],input));
    await unchanged(h,()=>h.call(api[kind],newPayment(kind,1,'SYN-EXCESS-'+kind)),/支票|預留/);
  }
  for(const kind of order) {
    const ticket=back[kind].id;
    reserved[kind]=0;
    const row=await commit(()=>h.call('cancelReceivableCheque',ar,ticket,
      {expectedSnapshot:snapshot(h),reason:'SYN-RETURNED'}));
    assert.equal(row.status,'cancelled');
    await unchanged(h,()=>h.call('clearReceivableCheque',ar,ticket,{date:due,confirmed:true,
      expectedSnapshot:snapshot(h),bankId:bank,idempotencyKey:'SYN-CANCELLED'}),/取消/);
  }
  const accepted={};
  for(const kind of kinds) accepted[kind]=await register(kind,'SYN-CLEAR-'+kind,rest[kind]);
  for(const kind of order){
    const i=kinds.indexOf(kind)+2, amount=rest[kind], ticket=accepted[kind].id;
    const input={date:due,bankId:bank,fee:fee[i],feePayer:payer(i),confirmed:true,
      idempotencyKey:'SYN-CONFIRM-'+kind,expectedSnapshot:snapshot(h)};
    await unchanged(h,()=>h.call('clearReceivableCheque',ar,ticket,{...input,date}),/早於/);
    reserved[kind]=0;
    entries.push({purpose:kind,amount,fee:fee[i],feePayer:payer(i),date:due,net:net(amount,i),ticket});
    const row=await commit(()=>h.call('clearReceivableCheque',ar,ticket,input));
    assert.equal(row.status,'cleared');
    await unchanged(h,()=>h.call('clearReceivableCheque',ar,ticket,input));
    await unchanged(h,()=>h.call(remove[kind],row.receiptId),/支票/);
  }
  assert.equal(h.call('receivableChequeRows',ar).filter(row=>row.status==='pending').length,0);
  assert.equal(h.call('receivableChequeRows',ar).filter(row=>row.status==='cancelled').length,2);
  assert.equal(h.call('receivableChequeRows',ar).filter(row=>row.status==='cleared').length,2);
  const companyFees=fee.reduce((sum,v,i)=>sum+(payer(i)==='company'?v:0),0);
  assert.equal(balance(h.state()),40000-companyFees);
  return {mask,retentionFirst,companyFees,balance:balance(h.state()),billingStatus:billStatus(h)};
}
async function twoPayments(order) {
  let h=await boot(newSeed());
  for(const kind of order){
    await h.call(api[kind],newPayment(kind,principal[kind],'SYN-'+kind));
    h=await reload(h);
  }
  return {order,billingStatus:billStatus(h),bank:balance(h.state()),
    open:kindsBalances(h)};
}
function kindsBalances(h) {
  return [capacity(h,current).outstanding,capacity(h,retention).outstanding];
}
async function replay(kind) {
  let h=await boot(newSeed());
  const request=newPayment(kind,600,'SYN-REPLAY-'+kind);
  const first=await h.call(api[kind],request);
  await unchanged(h,()=>h.call(api[kind],request));
  await h.call(remove[kind],first.id);
  h=await reload(h);
  const before={balance:balance(h.state()),unpaid:kindsBalances(h),entries:transactions(h.state()).length};
  let result;
  if(kind===retention||!base){
    await unchanged(h,()=>h.call(api[kind],request),{code:kind===retention?'RETENTION_RECEIPT_REVERSED':'RECEIPT_REVERSED'});
    result='blocked';
  }else{
    const next=await h.call(api[kind],request);
    result=next.id!==first.id?'recreated':'same';
    h=await reload(h);
  }
  return {kind,before,result,after:{balance:balance(h.state()),unpaid:kindsBalances(h),entries:transactions(h.state()).length}};
}
async function main(){
  const first=await twoPayments([current,retention]), second=await twoPayments([retention,current]);
  assert.equal(first.billingStatus,'全部收清');
  assert.equal(second.billingStatus,base?'已收款':'全部收清');
  for(const row of [first,second]){
    assert.equal(row.bank,40000);
    assert.deepEqual(row.open,[0,0]);
  }
  const ordinary=await replay(current), retained=await replay(retention);
  assert.deepEqual(retained.after,retained.before);
  assert.deepEqual(ordinary.before,{balance:20000,unpaid:[18000,2000],entries:0});
  if(base){
    assert.equal(ordinary.result,'recreated');
    assert.deepEqual(ordinary.after,{balance:20600,unpaid:[17400,2000],entries:1});
    console.log('K81.2C reproduced ordinary payment replay and order-dependent settlement');
    return;
  }
  assert.deepEqual(ordinary.after,ordinary.before);
  const rows=[];
  for(let mask=0;mask<16;mask++){
    for(const order of [false,true]) rows.push(await run(mask,order));
  }
  assert.equal(rows.length,32);
  assert.ok(rows.every(r=>r.billingStatus==='全部收清'));
  const statuses=rows.reduce((out,r)=>{
    const key=(r.retentionFirst?'retention first':'ordinary first')+' / '+r.billingStatus;
    out[key]=(out[key]||0)+1;
    return out;
  },{});
  console.log('MIXED COLLECTIONS',JSON.stringify({cases:rows.length,statuses,...count,
    minimum:Math.min(...rows.map(r=>r.balance)),maximum:Math.max(...rows.map(r=>r.balance)),
    samples:rows.filter(r=>[0,9,15].includes(r.mask)&&!r.retentionFirst)}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
