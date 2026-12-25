'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,vendor,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict');
const kinds=['manual','single','monthly','sub'];
const pay='addPayablePayment',undo='deletePayablePayment',baseline=process.argv.includes('--baseline');
async function prepare(kind){
 const initial=newSeed(),s=newSeed();
 for(const key of Object.keys(s))if(Array.isArray(s[key]))s[key]=[];
 s.meta={};s.settings.defaultTax=5;
 s.banks=initial.banks.filter(x=>x.id===bank);s.vendors=initial.vendors.filter(x=>x.id===vendor);s.materials=initial.materials.filter(x=>x.vendor===vendor);
 s.banks.push({id:'ALT',name:'虛構第二銀行',openingBalance:9000,balance:9000,income:0,expense:0});
 s.customers=[{id:'C',name:'合成客戶'}];s.projects=[{id:'A',name:'合成案場',customer:'C',status:'進行中',startDate:'2026-10-01'}];
 const h=await boot(s),date='2026-10-31';let id;
 if(kind==='manual'){
   id=(await h.call('savePayable',{vendorId:vendor,date,amount:1050,category:'材料採購',item:'合成手動應付',projectId:'A'})).id;
   await h.call('saveInvoice',{invoiceType:'input',sourceId:id,taxMode:'含稅',amount:1050,invoiceDate:date,invoiceNumber:'ZZ00000201',status:'issued'});
 }else if(kind==='sub'){
   id=(await h.call('saveProjectCost',{date,project:'A',vendor,category:'外包',description:'合成外包施工',amount:1050,createPayable:true})).payableId;
 }else{
   const monthly=kind==='monthly';
   id=(await h.call('addInventoryReceipt',{material:'material-'+vendor,date,quantity:10,unitPrice:monthly?100:105,idempotencyKey:'SYN-IN-A',...(monthly?{settlementMode:'monthly-tax'}:{})})).payableId;
   if(monthly)await h.call('closeMaterialMonthlySettlement',id,h.call('materialMonthlySettlementPreview',id).snapshot);
 }
 assert.equal(h.state().payables[0].amount,1050);
 const base=h.state(),a={payableId:id,bankId:bank,date:'2026-11-30',amount:400,fee:15,feePayer:'company',idempotencyKey:'PAY-A'};
 const b={...a,date:'2026-12-01',bankId:'ALT',amount:400,fee:10,feePayer:'recipient',idempotencyKey:'PAY-B'};
 const c={...a,date:'2026-12-02',amount:650,fee:5,idempotencyKey:'PAY-C'};
 assert.deepEqual(h.prohibited,[]);
 return {kind,id,base,a,b,c};
}
function shown(h,o){return {...o,expectedSubcontractSource:h.call('subcontractPaymentSnapshot',h.state().payables.find(x=>x.id===o.payableId))}}
function stateOf(h){const s=h.state();return {paid:s.payables[0].paid,open:s.payables[0].amount-s.payables[0].paid,n:s.payments.length,bank:s.banks.map(x=>x.balance),debits:s.bankTransactions.map(x=>[x.date,x.amount]),undo:s.meta.payableReversals?.length||0}}
const fs=require('node:fs'),vm=require('node:vm');
function views(h,data){
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','employeeCashCollectionDate','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows','manualPaymentIssue','manualDebitIssue','subcontractDebitIssue','materialPaymentIssue','subcontractLedgerIssue','payrollTransferIssue','subcontractPaymentIssue'])store[fn]=(...args)=>h.call(fn,...args);
 store.businessDate=()=> '2026-12-25';
 const providers={},nodes=new Map(),document={addEventListener(){},querySelectorAll(){return[]},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:key=>' data-kpi="'+key+'"',model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}}};
 const ctx=vm.createContext({window,document,console,setInterval(){}});
 for(const file of ['project-history-k36','retention-claims','receivable-cheques','dashboard','payables','banks','projects','billing-allowance-ui','billing','reports']){
   const source=fs.readFileSync('assets/js/'+file+'.js','utf8');
   vm.runInContext(source,ctx,{timeout:3000,filename:file+'.js'});
 }
 return {data,providers,nodes,...window};
}
const source=fs.readFileSync('assets/js/payables.js','utf8').replace('window.KushePayables = {','window.KushePayables = {openPayment,');
// Two independent form instances use the actual submit handler and one
// in-memory Store. Only DOM adapters and FormData are synthetic.
function form(h,o,missing=false){
 const nodes=new Map(),messages=[],prompts=[],writes=[];
 function node(){return {querySelector:q=>{if(!nodes.has(q))nodes.set(q,node());return nodes.get(q)},querySelectorAll:()=>[],dataset:{},addEventListener(){},setAttribute(){},hasAttribute(){return false},prepend(){},append(){},remove(){},focus(){},scrollIntoView(){},replaceChildren(){}}}
 const document={...node(),createElement:node,body:{appendChild(){}}};
 const store=new Proxy({},{get:(_,k)=>missing&&k==='payablePostingSnapshot'?undefined:(...args)=>{if(k===pay)writes.push(args[0]);return h.call(k,...args)}});
 const window={addEventListener(){},KuSheERPStore:store,KusheKpi:{register(){}},KushePhase1:{toast:text=>messages.push(text)},confirm:text=>{prompts.push(text);return true}};
 class FormData{get(key){return String(o[key]??(key==='paymentMethod'?'銀行轉帳':''))}}
 vm.runInNewContext(source,{document,window,console,FormData,setTimeout(){},clearTimeout(){},setInterval(){}});
 window.KushePayables.openPayment(o.payableId);
 const frm=nodes.get('#payablePaymentForm');assert.ok(frm?.onsubmit,messages);
 return {go:()=>frm.onsubmit({preventDefault(){}}),messages,prompts,writes};
}
(async()=>{
 for(const kind of kinds){
   const {base,a,b}=await prepare(kind),z=await boot(base),p=await z.call(pay,shown(z,a));
   {
     const h=await boot(z.state()),old=form(h,b);
     const pending=baseline?null:{...shown(h,b),expectedPayableSnapshot:h.call('payablePostingSnapshot',b.payableId)};
     await h.call(undo,p.id);
     const now=form(h,b);await now.go();
     const before=stateOf(h);assert.equal(before.n,1);
     const prior=h.state(), count=h.commits.length;
     await old.go();
     const after=stateOf(h);
     console.log(kind,'stale-after-same-paid-rebook',JSON.stringify({before,after,old:old.messages,new:now.messages,prompts:old.prompts.length+now.prompts.length}));
     assert.equal(after.n,baseline?2:1);
     assert.equal(after.bank[1],baseline?8200:8600);
     assert.equal(after.open,baseline?250:650);
     if(!baseline){
       assert.match(old.messages.join(' '),/已變更.*重新開啟/);
       assert.deepEqual(h.state(),prior);assert.equal(h.commits.length,count);
       assert.equal(old.writes.length,0);
       assert.equal(pending.expectedSubcontractSource,shown(h,b).expectedSubcontractSource);
       assert.notEqual(pending.expectedPayableSnapshot,h.call('payablePostingSnapshot',b.payableId));
       await assert.rejects(h.call(pay,pending),/已變更/);
       assert.deepEqual(h.state(),prior);assert.equal(h.commits.length,count);
     }else assert.notEqual(now.writes[0].idempotencyKey,old.writes[0].idempotencyKey);
     const z2=await boot(h.state());assert.deepEqual(stateOf(z2),after);assert.deepEqual(h.prohibited,[]);
     const w=views(z2,z2.call('getState')),month='2026-12';
     assert.equal(w.KusheDashboard.readSnapshot('2026-11').cash,0);
     const vm=w.KusheDashboard.readSnapshot(month);
     assert.equal(vm.cash,baseline?-800:-400);assert.equal(vm.outstandingAP,after.open);
     const kpi=w.providers.ap.read('paid',{month});
     assert.equal(kpi.rows.length,after.n);assert.ok(!kpi.scope.includes('待核對'));
     await w.KusheReports.activate();
     w.nodes.get('#reportsMonth').onchange({target:{value:month}});
     const report=w.nodes.get('#reportsApp').innerHTML.match(/data-kpi="reports.ap"[^>]*>(.*?)<\/article>/)[1];
     assert.equal(Number(report.match(/<strong>(.*?)<\/strong>/)[1].replace(/\D/g,'')),after.open);
     for(const k of ['invoices','projectCosts','materials','inventoryReceipts'])assert.deepEqual(z2.state()[k],base[k]);
     assert.deepEqual(z2.prohibited,[]);
   }
   if(!baseline)await guards(base,a,b);
   await z.call(undo,p.id);
   for(const mode of ['same-form','two-simultaneous','two-sequential','explicit-second']){
    const h=await boot(z.state()),first=form(h,a),second=mode==='same-form'?first:mode==='explicit-second'?null:form(h,a);
    let last=second;
    if(mode==='same-form'||mode==='two-simultaneous')await Promise.all([first.go(),second.go()]);
    else {await first.go();if(!last)last=form(h,a);await last.go()}
    const controls=last===first?[first]:[first,last],writes=controls.flatMap(x=>x.writes),prompts=controls.flatMap(x=>x.prompts);
    const state=stateOf(h);
    console.log(kind,mode,JSON.stringify({state,keys:new Set(writes.map(x=>x.idempotencyKey)).size,prompts:prompts.length,messages:controls.flatMap(x=>x.messages)}));
    const n=mode==='explicit-second'||(baseline&&kind!=='sub'&&mode!=='same-form')?2:1;
    if(mode==='same-form')assert.equal(writes.length,1);
    if(mode==='two-simultaneous')assert.equal(new Set(writes.map(x=>x.idempotencyKey)).size,2);
    assert.equal(state.n,n);assert.equal(h.commits.length,n);
    assert.equal(state.paid,400*n);assert.equal(state.bank[0],20000-415*n);
    assert.equal(state.undo,1);assert.deepEqual(h.prohibited,[]);
    const restored=await boot(h.state());assert.deepEqual(stateOf(restored),state);
   }
 }
})().catch(e=>{console.error(e);process.exitCode=1})

async function guards(base,a,b){
 const h=await boot(base),snapshot=()=>h.call('payablePostingSnapshot',a.payableId);
 const req={...shown(h,a),expectedPayableSnapshot:snapshot()};
 const [one,two]=await Promise.all([h.call(pay,req),h.call(pay,req)]);
 assert.equal(one.id,two.id);assert.equal(h.commits.length,1);
 const reloaded=await boot(h.state());
 assert.equal((await reloaded.call(pay,req)).id,one.id);
 assert.equal(reloaded.commits.length,0);
 await h.call(undo,one.id);
 const clean=h.state();
 // Distinguish complete reversal history from an untouched bill even if all
 // cached fields, including the update timestamp, return to their old values.
 const restored=record(clean);
 restored.payables=record(base.payables);
 const z=await boot(restored);
 await assert.rejects(z.call(pay,{...req,idempotencyKey:'NEW'}),/已變更/);
 await assert.rejects(z.call(pay,req),/已沖回/);
 assert.equal(z.commits.length,0);assert.deepEqual(z.prohibited,[]);
 assert.deepEqual(z.state().payments,[]);
 const missing=form(h,b,true);await missing.go();
 assert.equal(missing.writes.length,0);assert.match(missing.messages.join(' '),/核對功能/);
 const formB=form(h,b),before=snapshot();
 const other=await h.call('savePayable',{vendorId:vendor,date:'2026-10-11',amount:600,
   category:'材料採購',item:'合成另一筆',projectId:'A'});
 await h.call(pay,{...a,payableId:other.id,idempotencyKey:'OTHER'});
 assert.equal(snapshot(),before);
 const pre=h.state(),count=h.commits.length;
 h.fail(true);await formB.go();h.fail(false);
 assert.deepEqual(h.state(),pre);assert.equal(h.commits.length,count);
 await formB.go();
 assert.equal(formB.writes.length,2);
 assert.equal(formB.writes[0].idempotencyKey,formB.writes[1].idempotencyKey);
 assert.equal(h.commits.length,count+1);
 assert.equal(h.state().banks.find(x=>x.id==='ALT').balance,8600);
 assert.deepEqual(h.prohibited,[]);assert.deepEqual(reloaded.prohibited,[]);
}
