'use strict';
// In-memory Store only. Use --baseline on K81.7T to reproduce its acceptance gaps.
process.env.PYTHONDONTWRITEBYTECODE='1';
const {assert,baseline,boot,seed,bank,alt,ar,snapshot,summary,unchanged}=
  require(process.cwd()+'/.k817t-tests/fixture.cjs');
const {source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const last='2026-12-31',first='2027-01-01';
async function open(data,day=first){
  const now=Date.parse(day+(day===last?'T23:59:59.999':'T00:00:00')+'+08:00');
  const clock=`globalThis.Date=class extends Date{
    constructor(...args){super(...(args.length?args:[${now}]))} static now(){return ${now}}
  };\n`;
  const h=await boot(data,clock+source);
  assert.equal(h.call('businessDate'),day);
  assert.deepEqual(h.state(),data);
  assert.deepEqual(h.prohibited,[]);
  assert.equal(h.commits.length,0);
  return h;
}
const invalid=['0000-01-01','0001-01-01','0027-01-01','0099-12-31','2026-02-29',
  '2026-12-32','2027-01-02',' '+last,first+' ','2027-01-01T00:00:00Z'];
const modes=['支票',' 支票 ','\t支票','支票\u3000'];
let blocked=0;
async function refuse(h,fn,pattern){
  await unchanged(h,fn,pattern);
  blocked++;
}
async function transfer(retention){
  const add=retention?'addRetentionReceipt':'addReceipt',edit=retention?'updateRetentionReceipt':'updateReceipt';
  const rows=retention?'retentionReceipts':'receipts';
  const terms={receivableId:ar,amount:retention?250:500,bankId:retention?alt:bank,
    fee:retention?2:5,feePayer:'company',paymentMethod:'銀行轉帳',idempotencyKey:'SYN-'+add};
  function check(h,day,method=terms.paymentMethod){
    const s=h.state(),r=s[rows][0],t=s.bankTransactions[0];
    assert.deepEqual(summary(s),retention?[0,250,20000,5248,1]:[500,0,20495,5000,1]);
    assert.equal(s[rows].length,1);
    assert.deepEqual([r.date,r.paymentMethod,r.bankTransactionId,t.sourceId,t.bankId,t.date,t.amount],
      [day,method,t.id,r.id,terms.bankId,day,terms.amount-terms.fee]);
    assert.deepEqual(h.prohibited,[]);
  }
  if(baseline){
    for(const changes of retention?[{date:'0027-01-01'}]:[{date:'0027-01-01'},{paymentMethod:' 支票 '}]){
      for(const editing of [false,true]){
        const h=await open(seed());
        if(editing){
          const r=await h.call(add,terms);
          await h.call(edit,r.id,{...terms,...changes,expectedSnapshot:snapshot(h)});
        }else await h.call(add,{...terms,...changes});
        check(h,changes.date||first,changes.paymentMethod);
        assert.equal(h.commits.length,editing?2:1);
        console.log('BASELINE accepted',editing?edit:add,JSON.stringify(changes));
      }
    }
    return;
  }
  let h=await open(seed(),last);
  await refuse(h,()=>h.call(add,{...terms,date:first}),/日期/);
  const r=await h.call(add,terms);
  check(h,last);
  h=await open(h.state());
  await unchanged(h,()=>h.call(add,terms)); // Undated retry across midnight.
  check(h,last);
  const create=changes=>h.call(add,{...terms,idempotencyKey:'SYN-new',...changes});
  const update=changes=>h.call(edit,r.id,{...terms,...changes,expectedSnapshot:snapshot(h)});
  for(const post of [create,update]){
    for(const date of invalid)await refuse(h,()=>post({date}),/日期|年份/);
    for(const paymentMethod of modes)await refuse(h,()=>post({paymentMethod}),/支票/);
  }
  await update({date:first});
  assert.equal(h.commits.length,1);
  check(h,first);
  check(await open(h.state()),first);
}
async function noteOnly(){
  const h=await open(seed());
  const r=await h.call('addReceipt',{receivableId:ar,amount:500,bankId:bank,date:last,
    fee:5,feePayer:'company',idempotencyKey:'SYN-edit'});
  for(const day of [last,' '+last,last+' ',[last]]){
    const s=h.state();
    s.receipts[0].date=day;
    s.bankTransactions[0].date=day;
    const z=await open(s);
    const edit=()=>z.call('updateReceipt',r.id,{note:'SYN-note',expectedSnapshot:snapshot(z)});
    if(day!==last&&!baseline){
      await refuse(z,edit,/日期/);
      continue;
    }
    await edit();
    const after=z.state();
    assert.deepEqual([after.receipts[0].note,after.receipts[0].date,after.bankTransactions[0].date],['SYN-note',last,last]);
    assert.deepEqual(summary(after),[500,0,20495,5000,1]);
    assert.deepEqual(z.prohibited,[]);
  }
  console.log(baseline?'BASELINE note-only edit changed stored dates':'PASS note-only edit preserves day, malformed prior dates blocked');
}
async function employee(){
  const s=seed();
  s.employees=[{id:'SYN-E',name:'合成員工'}];
  const h=await open(s);
  const terms={receivableId:ar,collectionType:'employee_cash',collectorEmployeeId:'SYN-E',
    date:last,amount:400,idempotencyKey:'SYN-employee'};
  await refuse(h,()=>h.call('addReceipt',{...terms,date:'0027-01-01'}),/日期|年份/);
  const r=await h.call('addReceipt',terms);
  const post=changes=>h.call('completeEmployeeCashHandover',r.id,{bankId:bank,...changes});
  for(const date of [...invalid,'2026-12-30'])await refuse(h,()=>post({date}),/日期|年份/);
  await refuse(h,()=>post({date:first,handedOverAt:last}),/日期/);
  assert.deepEqual(summary(h.state()),[400,0,20000,5000,0]);
  await post({handedOverAt:first});
  await refuse(h,()=>post({date:first}),/繳回/);
  const restored=(await open(h.state())).state();
  assert.deepEqual(summary(restored),[400,0,20400,5000,1]);
  assert.deepEqual([restored.receipts[0].date,restored.receipts[0].handedOverAt,
    restored.bankTransactions[0].date],[last,first,first]);
}
(async()=>{
  await transfer(false);
  await transfer(true);
  await noteOnly();
  if(!baseline){
    await employee();
    console.log('PASS K81.7V ordinary/retention add, edit, replay, employee handover and reload.',blocked,'refusals without writes.');
  }
})().catch(e=>{console.error(e);process.exitCode=1});
