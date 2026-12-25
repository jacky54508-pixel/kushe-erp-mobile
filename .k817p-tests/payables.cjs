'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,vendor,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const baseline=process.argv.includes('--baseline');
const kinds=['manual','single','monthly','sub'];
const pay='addPayablePayment',undo='deletePayablePayment',edit='updatePayablePayment';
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
 const c={...a,date:'2026-12-02',amount:450,fee:5,idempotencyKey:'PAY-C'};
 assert.deepEqual(h.prohibited,[]);
 return {kind,id,base,a,b,c};
}
function shown(h,o){return {...o,expectedSubcontractSource:h.call('subcontractPaymentSnapshot',h.state().payables.find(x=>x.id===o.payableId))}}
function views(h,data){
 const store={getState:()=>data,load:async()=>{}};
 for(const fn of ['num','employeeCashCollectionDate','materialLineAmount','monthlyPayrollGroups','commissionSourceReviews','billingFinancialState','receivableFinancialState','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductionCost','projectCustomerDeductions','customerDisplayName','unbilledWork','dailyWorkAmount','receiptCashAmount','receiptDeductionAmount','receiptSettlementAmount','receiptDeductions','retentionClaimRows','receivableChequeRows','manualPaymentIssue','manualDebitIssue','subcontractDebitIssue','materialPaymentIssue','subcontractLedgerIssue','payrollTransferIssue','subcontractPaymentIssue'])store[fn]=(...args)=>h.call(fn,...args);
 store.businessDate=()=> '2026-12-25';
 const providers={},nodes=new Map(),document={addEventListener(){},querySelectorAll(){return[]},querySelector(q){if(!nodes.has(q))nodes.set(q,{querySelector:s=>document.querySelector(s)});return nodes.get(q)}};
 const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{register:(k,v)=>providers[k]=v,attrs:key=>' data-kpi="'+key+'"',model:(k,opt)=>{const [p,a]=k.split('.');return providers[p].read(a,opt)}}};
 const ctx=vm.createContext({window,document,console,setInterval(){}});
 for(const file of ['project-history-k36','retention-claims','receivable-cheques','dashboard','payables','banks','projects','billing-allowance-ui','billing','reports']){
   const source=fs.readFileSync('assets/js/'+file+'.js','utf8').replace('window.KusheBanks = {','window.KusheBanks = {bankMonthView,bankReconciliationView,');
   vm.runInContext(source,ctx,{timeout:3000,filename:file+'.js'});
 }
 return {data,providers,nodes,...window};
}
const source=fs.readFileSync('assets/js/payables.js','utf8').replace('window.KushePayables = {','window.KushePayables = {openEditPayment,');
// Two independent form instances use the actual submit handler and one
// in-memory Store. Only DOM adapters and FormData are synthetic.
function form(h,id,o,missing=false){
 const nodes=new Map(),messages=[],prompts=[],writes=[];
 function node(){return {querySelector:q=>{if(!nodes.has(q))nodes.set(q,node());return nodes.get(q)},querySelectorAll:()=>[],dataset:{},addEventListener(){},setAttribute(){},hasAttribute(){return false},prepend(){},append(){},remove(){},focus(){},scrollIntoView(){},replaceChildren(){}}}
 let html='';
 const document={...node(),createElement:node,body:{appendChild(el){if(el.innerHTML?.includes('editPayablePaymentForm'))html=el.innerHTML}}};
 const store=new Proxy({},{get:(_,k)=>{
   if(missing&&k==='payablePostingSnapshot')return undefined;
   return (...args)=>{if(k===edit)writes.push(args[1]);return h.call(k,...args)};
 }});
 const window={addEventListener(){},KuSheERPStore:store,KusheKpi:{register(){}},KushePhase1:{toast:text=>messages.push(text)},confirm:text=>{prompts.push(text);return true}};
 const fields={};
 class FormData{get(key){return String(fields[key]??'')}}
 vm.runInNewContext(source,{document,window,console,FormData,setTimeout(){},clearTimeout(){},setInterval(){}});
 window.KushePayables.openEditPayment(id);
 // Read the actual synthetic defaults rendered by the form. The old form
 // receives just a new note, leaving every other field exactly as shown.
 for(const [_,name,value] of html.matchAll(/<input name="(\w+)"[^>]*?value="([^"]*)"/g))fields[name]=value;
 for(const [_,name,options] of html.matchAll(/<select name="(\w+)"[^>]*>(.*?)<\/select>/g)){
   const m=options.match(/<option([^>]*)selected[^>]*>(.*?)<\/option>/);
   fields[name]=m?.[1].match(/value="([^"]*)"/)?.[1]??m?.[2];
 }
 const p=h.state().payments.find(t=>t.id===id);
 for(const key of ['amount','date','fee','bankId','feePayer','paymentMethod','note'])assert.equal(fields[key],String(p[key]),key);
 for(const k of Object.keys(fields))if(k in o)fields[k]=o[k];
 const frm=nodes.get('#editPayablePaymentForm');assert.ok(frm?.onsubmit,messages);
 return {go:()=>frm.onsubmit({preventDefault(){}}),messages,prompts,writes,fields};
}
const counts={audits:0,months:0,reloads:0,rollback:0,invalid:0,staleOverwrite:0,staleRejected:0,queueOverwrite:0,queueRejected:0};
const debit=r=>r.amount+(r.feePayer==='company'?r.fee:0);
const sum=(rows,f)=>rows.reduce((v,x)=>v+f(x),0);
const money=x=>String(x).includes('待核對')?NaN:Number(String(x).replace(/[^0-9-]/g,''));
async function audit(h,base,rows) {
 const saved=h.state(),n=h.commits.length;
 const w=views(h,h.call('getState')),s=w.data,ap=s.payables[0],paid=sum(rows,x=>x.amount),last=[...rows].sort((x,y)=>y.date.localeCompare(x.date))[0];
 assert.equal(s.payments.length,rows.length);assert.equal(s.bankTransactions.length,rows.length);
 assert.deepEqual([ap.amount,ap.paid,ap.fee,ap.status,ap.payDate,ap.bankId,ap.feeParty],
  [1050,paid,sum(rows,x=>x.fee),paid===1050?'已付清':'部分付款',last.date,last.bankId,last.feePayer==='company'?'公司負擔':'收款人負擔']);
 for(const k of ['materials','inventoryReceipts','invoices','projectCosts','materialUsages'])assert.deepEqual(record(s[k]),base[k],k);
 for(const r of rows){
  const p=s.payments.find(q=>q.id===r.id),t=s.bankTransactions.find(q=>q.id===r.bankTransactionId);
  assert.deepEqual([p.payableId,p.bankTransactionId,p.bankId,p.bankAccountId,p.date,p.amount,p.fee,p.feePayer,p.actualDebit,p.idempotencyKey,p.note],
   [ap.id,r.bankTransactionId,r.bankId,r.bankId,r.date,r.amount,r.fee,r.feePayer,debit(r),r.idempotencyKey,r.note||'']);
  assert.deepEqual([t.payableId,t.sourceId,t.bankId,t.bankAccountId,t.date,t.payableAmount,t.amount,t.fee,t.feePayer,t.actualDebit],
   [ap.id,r.id,r.bankId,r.bankId,r.date,r.amount,debit(r),r.fee,r.feePayer,debit(r)]);
 }
 for(const bank of s.banks){
  const expense=sum(rows.filter(q=>q.bankId===bank.id),debit);
  assert.deepEqual([bank.expense,bank.balance],[expense,bank.openingBalance-expense]);
 }
 const reconc=w.KusheBanks.bankReconciliationView(s);
 assert.equal(reconc.abnormalCount,0);
 assert.equal(reconc.normalCount,rows.length);
 await w.KusheReports.activate();
 let opening=29000;

 for(const month of ['2026-11','2026-12']){
  const current=rows.filter(q=>q.date.startsWith(month)),expense=sum(current,debit),principal=sum(current,x=>x.amount);
  const home=w.KusheDashboard.readSnapshot(month),ledger=w.KusheBanks.bankMonthView(s,month);
  const items=w.providers.ap.read('paid',{month}).rows;
  assert.equal(items.length,current.length);
  assert.equal(sum(items,q=>money(q.cells[4])),principal);
  w.nodes.get('#reportsMonth').onchange({target:{value:month}});
  const html=w.nodes.get('#reportsApp').innerHTML;
  const report=money(html.split('data-kpi="reports.ap"')[1].match(/<strong>(.*?)<\/strong>/)[1]);
  assert.deepEqual([ledger.monthOpening,ledger.monthExpense,ledger.monthClosing],[opening,expense,opening-expense]);
  assert.deepEqual([home.outstandingAP,report,home.cash,home.bank,home.cashIssues.length],
   [1050-paid,1050-paid,expense?-expense:0,29000-sum(rows,debit),0]);
  opening-=expense;
  counts.months++;
 }
 assert.deepEqual(h.state(),saved);assert.equal(h.commits.length,n);assert.deepEqual(h.prohibited,[]);counts.audits++;

}
async function reload(h,base,rows){
 const z=await boot(h.state());counts.reloads++;
 assert.deepEqual(await audit(z,base,rows),await audit(h,base,rows));
 return z;
}
async function stale(kind,seed,base,a,b,queue=false){
 const h=await boot(seed),v={...a,note:'SYN-OLD-NOTE'},u={...b,note:'SYN-NEW'};
 const old=form(h,a.id,{note:v.note}),next=form(h,a.id,u);
 const originalFields=record(old.fields);
 const snapshot=h.call('payablePostingSnapshot',a.payableId);
 if(queue)await Promise.all([next.go(),old.go()]);
 else {
   await next.go();
   assert.equal(h.commits.length,1,next.messages);
   await audit(h,base,[u]);
   await old.go();
 }
 // On the parent, only a change of subcontract principal is already blocked.
 const overwritten=baseline && !(kind==='sub'&&a.amount!==b.amount);
 assert.equal(h.commits.length,overwritten?2:1);
 assert.equal(next.writes.length,1);
 const first=h.commits[0].payments[0];
 assert.deepEqual([first.id,first.amount,first.bankId,first.date,first.feePayer,first.note],[u.id,u.amount,u.bankId,u.date,u.feePayer,u.note]);
 assert.equal(old.prompts.length,0);assert.equal(next.prompts.length,0);
 if(!baseline){
   assert.equal(next.writes[0].expectedPayableSnapshot,snapshot);
   assert.equal(old.writes.length,queue?1:0);
   if(queue)assert.equal(old.writes[0].expectedPayableSnapshot,snapshot);
   if(queue||kind!=='sub'||a.amount===b.amount)assert.match(old.messages.join(' '),/已變更.*重新開啟/);
   assert.deepEqual(old.fields,originalFields);
   assert.deepEqual(h.state(),h.commits[0]);
   assert.doesNotMatch(JSON.stringify(h.state()),/expectedPayableSnapshot/);
 }
 const rows=[overwritten?v:u];
 await reload(h,base,rows);
 if(queue)counts[overwritten?'queueOverwrite':'queueRejected']++;
 else counts[overwritten?'staleOverwrite':'staleRejected']++;
 if(!baseline){
   // A fresh form must still permit editing the note.
   const fresh=form(h,a.id,{note:'SYN-REVIEWED'});
   await fresh.go();
   assert.equal(h.commits.length,2);
   await audit(h,base,[{...u,note:'SYN-REVIEWED'}]);
 }
}
async function scope(seed,a){
 const h=await boot(seed);
 const unavailable=form(h,a.id,{note:'SYN-MISSING'},true);
 await unavailable.go();
 assert.match(unavailable.messages[0],/核對功能/);
 assert.equal(unavailable.writes.length,0);assert.equal(h.commits.length,0);
 const selected=form(h,a.id,{note:'SYN-FIRST-BILL'});
 const snapshot=h.call('payablePostingSnapshot',a.payableId);
 const other=await h.call('savePayable',{vendorId:vendor,date:'2026-10-11',amount:600,
   category:'材料採購',item:'合成另一筆',projectId:'A'});
 const different={...a,payableId:other.id,idempotencyKey:'OTHER'};
 const second=await h.call(pay,different);
 assert.equal(h.call('payablePostingSnapshot',a.payableId),snapshot);
 const unchanged=h.state(),n=h.commits.length;
 await assert.rejects(h.call(edit,second.id,{...different,expectedPayableSnapshot:snapshot,note:'SYN-WRONG'}),
   err=>err.code==='STALE_PAYABLE_EDIT');
 assert.deepEqual(h.state(),unchanged);assert.equal(h.commits.length,n);
 await selected.go();
 assert.equal(h.commits.length,n+1);
 assert.equal(h.state().payments.find(p=>p.id===a.id).note,'SYN-FIRST-BILL');
 assert.deepEqual(h.state().payments.find(p=>p.id===second.id),unchanged.payments.find(p=>p.id===second.id));
 assert.deepEqual(h.prohibited,[]);
}
async function controls(seed,base,a,b,c){
 let h=await boot(seed);
 await audit(h,base,[a]);
 const request={...b,amount:600,note:'SYN-NEW'};
 const fresh=form(h,a.id,request);
 h.fail(true);const old=h.state();await fresh.go();
 assert.deepEqual(h.state(),old);assert.equal(h.commits.length,0);assert.match(fresh.messages[0],/Simulated/);counts.rollback++;
 h.fail(false);await fresh.go();assert.equal(h.commits.length,1);
 await audit(h,base,[request]);
 h=await reload(h,base,[request]);
 const other=await h.call(pay,shown(h,c)),second={...c,id:other.id,bankTransactionId:other.bankTransactionId};
 await audit(h,base,[request,second]); // fully paid
 for(const invalid of [{amount:601},{date:'2026-11-31'},{bankId:'SYN-NONE'},{fee:650},{amount:0},{fee:-2}]){
  const snapshot=h.state(),n=h.commits.length;
  await assert.rejects(h.call(edit,a.id,shown(h,{...request,...invalid})));
  assert.deepEqual(h.state(),snapshot);assert.equal(h.commits.length,n);counts.invalid++;
 }
 const third={...request,amount:320,fee:7,bankId:bank,date:'2026-11-28',feePayer:'company',note:'SYN-RETURN'};
 await form(h,a.id,third).go();
 await audit(h,base,[third,second]);
 h=await reload(h,base,[third,second]);
 await h.call(undo,a.id);
 await reload(h,base,[second]);
 if(!baseline)await scope(seed,a);
}
(async()=>{
 for (const kind of kinds){
  const {a,b,c,base}=await prepare(kind),h=await boot(base),p=await h.call(pay,shown(h,a));
  const orig={...a,id:p.id,bankTransactionId:p.bankTransactionId},next={...orig,date:b.date,fee:b.fee,bankId:b.bankId,feePayer:b.feePayer};
  await stale(kind,h.state(),base,orig,next);
  await stale(kind,h.state(),base,orig,{...next,amount:600});
  await stale(kind,h.state(),base,orig,next,true);
  await controls(h.state(),base,orig,next,c);
 }
 assert.deepEqual([counts.staleOverwrite,counts.staleRejected,counts.queueOverwrite,counts.queueRejected],
   baseline?[7,1,4,0]:[0,8,0,4]);
 console.log(baseline?'BASELINE stale edits reproduced':'PASS payable edits, stale forms, rollback, month views and scope',counts);
})().catch(e=>{console.error(e);process.exitCode=1});
