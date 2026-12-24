'use strict';
// Only synthetic snapshots. Each action starts with an isolated in-memory copy.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const {boot, newSeed, record, bank, vendor, otherVendor} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const add = 'addPayablePayment', edit = 'updatePayablePayment', undo = 'deletePayablePayment';
const first = id => ({payableId:id, date:'2026-11-30', amount:400, bankId:bank, fee:15, feePayer:'company',
  idempotencyKey:'SYN-AP-A'});
const next = id => ({...first(id), date:'2026-12-03', amount:650, fee:0, idempotencyKey:'SYN-AP-B'});
const correction = {bankId:bank, amount:500, fee:10, date:'2026-11-30'};
let refused = 0;

async function fixture() {
  const s = newSeed();
  for (const key of Object.keys(s)) if (Array.isArray(s[key]) && !['vendors','banks','projects'].includes(key)) s[key]=[];
  s.meta={};
  s.settings.defaultTax=5;
  s.banks=s.banks.filter(b=>b.id===bank);
  const h=await boot(s);
  const a=await h.call('savePayable',{vendorId:vendor,date:first('').date,amount:1050,category:'材料採購',
    item:'合成手動應付',projectId:s.projects[0].id});
  await h.call('saveInvoice',{invoiceType:'input',sourceId:a.id,taxMode:'含稅',amount:1050,
    invoiceDate:a.date,invoiceNumber:'ZZ00000201',status:'issued'});
  const p=await h.call(add,first(a.id));
  const partial=h.state();
  assert.equal(partial.banks[0].balance,19585);
  await h.call(add,next(a.id));
  assert.deepEqual(h.prohibited,[]);
  return {partial,full:h.state(),a:a.id,p:p.id};
}

function views(h,bad) {
  const data=h.call('getState'), before=h.state(), n=h.commits.length;
  const store={getState:()=>data};
  for(const key of ['num','businessDate','manualPaymentIssue','manualDebitIssue','subcontractDebitIssue',
    'materialPaymentIssue','subcontractLedgerIssue','materialLineAmount','payrollTransferIssue'])
    store[key]=(...args)=>h.call(key,...args);
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register(){},attrs:()=>''}};
  const ctx=vm.createContext({window,document:{addEventListener(){},querySelector:()=>null}});
  for(const name of ['payables','banks']){
    const source=fs.readFileSync('assets/js/'+name+'.js','utf8')
      .replace('window.KushePayables = {','window.KushePayables = {allRows,buildPayablePresentation,mobilePayableCardMarkup,detailMarkup,')
      .replace('window.KusheBanks = {','window.KusheBanks = {bankReconciliationView,');
    vm.runInContext(source,ctx,{filename:name,timeout:3000});
  }
  const ui=window.KushePayables, attr=ui.paymentAttribution(data);
  const model=ui.buildPayablePresentation(ui.allRows(data,attr)[0],data,attr);
  const card=ui.mobilePayableCardMarkup(model,0), detail=ui.detailMarkup(model);
  assert.equal(model.materialIssue!=='',bad);
  assert.equal(attr.review.length,Number(bad));
  assert.equal(attr.rows.length,data.payments.length-Number(bad));
  assert.equal(card.includes('付款待核對'),bad);
  assert.equal(card.includes('data-pay='),!bad && model.outstanding>0);
  for(const html of [card,detail]){
    assert.ok(html.includes('415'));
    assert.equal(/data-(?:mobile-)?(?:edit|delete)-payment=/.test(html),!bad);
  }
  const ledger=window.KusheBanks.bankReconciliationView(data);
  assert.equal(ledger.items.length,data.payments.length);
  for(const row of ledger.items)assert.equal(row.status,bad&&row.date===first('').date?'conflict':'normal');
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
}

async function reject(h,...args){
  const before=h.state(),n=h.commits.length;
  await assert.rejects(async()=>h.call(...args),/核對|不符|來源|流水|付款/);
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
  refused++;
}

(async()=>{
  const {a,p,partial,full}=await fixture();
  const faults={vendor:otherVendor,sourceNo:'AP-OTHER',project:'OTHER'};
  if(!baseline)Object.assign(faults,{vendorId:otherVendor,projectId:'OTHER',payableNo:'AP-OTHER',
    payableAmount:200,fee:10,actualDebit:418});
  for(const [key,value] of Object.entries(faults)){
    const s=record(partial);
    s.bankTransactions[0][key]=value;
    const scenarios=[[[add,next(a)],18935],[[edit,p,correction],19490],[[undo,p],20000]];
    if(baseline){
      for(const [args,balance] of scenarios){
        const h=await boot(s);
        await h.call(...args);
        assert.equal(h.state().banks[0].balance,balance);
        assert.equal(h.commits.length,1);
        assert.deepEqual(h.prohibited,[]);
      }
    }else{
      const h=await boot(s);
      views(h,true);
      for(const [args] of scenarios)await reject(h,...args);
      await reject(h,add,first(a));
    }
  }
  if(baseline)return console.log('Reproduced nine manual AP bank conflicts on the previous version');
  for(const key of Object.keys({vendor,project:'P',sourceNo:'AP'})){
    const s=record(partial);
    delete s.bankTransactions[0][key];
    await reject(await boot(s),add,next(a));
    // Old statements do not have every optional snapshot. Preserve their values.
    delete s.payments[0].requestFingerprint;
    const old=await boot(s);
    views(old,false);
    await old.call(add,next(a));
    assert.deepEqual(old.state().bankTransactions.at(-1),s.bankTransactions[0]);
    assert.deepEqual(old.prohibited,[]);
    s.bankTransactions[0][key]=faults[key];
    await reject(await boot(s),undo,p);
  }
  const shifted=record(partial), pay=shifted.payments[0], tx=shifted.bankTransactions[0];
  shifted.payables.push({...shifted.payables[0],id:'AP-B',payableNo:'AP-B'});
  shifted.payables[0].paid=0;
  pay.payableId=tx.payableId=tx.sourceNo='AP-B';
  const moved=await boot(shifted);
  for(const id of [a,'AP-B']){
    assert.ok(moved.call('manualPaymentIssue',id));
    await reject(moved,add,next(id));
  }
  const badMonth=record(full);
  badMonth.bankTransactions.find(t=>t.sourceId===p).project='OTHER';
  const earlier=await boot(badMonth);
  views(earlier,true);
  await reject(earlier,undo,badMonth.payments.find(row=>row.id!==p).id);
  const healthy=await boot(partial);
  views(healthy,false);
  assert.equal((await healthy.call(add,first(a))).id,p);
  assert.equal(healthy.commits.length,0);
  const q=await healthy.call(add,next(a));
  views(healthy,false);
  await healthy.call(undo,q.id);
  await healthy.call(edit,p,correction);
  assert.equal(healthy.state().banks[0].balance,19490);
  await healthy.call(undo,p);
  assert.equal(healthy.state().banks[0].balance,20000);
  assert.deepEqual(healthy.state().invoices,partial.invoices);
  assert.deepEqual(healthy.prohibited,[]);
  console.log('PASS manual AP:',refused,'blocked operations, verified history, read-only views, retries and valid corrections');
})().catch(e=>{console.error(e);process.exitCode=1});
