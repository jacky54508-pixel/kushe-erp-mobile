'use strict';
// Synthetic, in-memory Store and read-only invoice and report screens.
process.env.PYTHONDONTWRITEBYTECODE="1";
const {execFileSync}=require('node:child_process'),fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm');
const {boot,newSeed,vendor}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const spec=JSON.parse(execFileSync('python3',['.p41-k31-tests/fixture.py']));
const A='SYN-K30-BILL-A',B='SYN-K30-BILL-B',AP='S-AP1',NUM='ZZ00008161',NUM2='ZZ00008162';
const out=(sourceId,invoiceNumber=NUM,status='issued',invoiceDate='2026-11-04')=>({invoiceType:'output',sourceId,billingId:sourceId,invoiceNumber,status,invoiceDate});
const inp=(status='issued',invoiceNumber=NUM2,invoiceDate='2026-11-04')=>({invoiceType:'input',sourceId:AP,amount:2000,taxMode:'未稅',invoiceNumber,status,invoiceDate});
async function seed(){
 const s=newSeed(); s.settings.defaultTax=5;
 s.payables.push({id:AP,payableNo:'AP-X',amount:2000,outstanding:2000,paid:0,date:'2026-10-08',sourceType:'manual',vendor,vendorName:'合成廠商'});
 return boot(s);
}
async function report(h,m){
 const before=h.state(),n=h.commits.length,store={load:async()=>{}};
 for(const k of ['getState','num','monthlyPayrollGroups','invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','customerDisplayName','subcontractPaymentIssue','commissionSourceReviews','unbilledWork','projectCustomerDeductions','materialLineAmount','payrollPaymentTruth','payrollTransferIssue','billingFinancialState','receivableFinancialState'])store[k]=(...args)=>h.call(k,...args);
 const providers={},nodes=new Map(),document={addEventListener(){},querySelectorAll:()=>[],querySelector:key=>{
 if(!nodes.has(key))nodes.set(key,{querySelector:document.querySelector});
 return nodes.get(key);}};
 const window={KuSheERPStore:store,KusheKpi:{attrs:k=>' data-kpi="'+k+'"',register:(k,p)=>providers[k]=p,model:(key,opt)=>providers[key.split('.')[0]].read(key.split('.')[1],opt)},addEventListener(){}};
 const context=vm.createContext({window,document});
 for(const name of ['dashboard','payables','banks','reports','invoices']){
 let js=fs.readFileSync('assets/js/'+name+'.js','utf8');
 vm.runInContext(js,context,{filename:name,timeout:3000});}
 await window.KusheInvoices.activate();nodes.get('#invoiceMonth').onchange({target:{value:m}});
 await window.KusheReports.activate();
 nodes.get('#reportsMonth').onchange({target:{value:m}});
 const html=nodes.get('#reportsApp').innerHTML;
 const money=v=>Number(v.replace(/[^0-9-]/g,''));
 const r={};
 for(const key of ['output','input','allowance']){
 const vals=['net','tax','gross'].map(a=>money(html.match(new RegExp('data-kpi="reports.'+key+'-'+a+'"[\\s\\S]*?<strong>(.*?)</strong>'))[1]));
 const rows=providers.reports.read(key+'-tax').rows;
 const details=[-3,-2,-1].map(i=>rows.reduce((sum,r)=>sum+money(r.cells.at(i)),0));
 assert.deepEqual(vals,details);
 const page=nodes.get('#invoicesApp').innerHTML;
 const invCards=['net','tax','gross'].map(a=>money(page.match(new RegExp('data-kpi="invoices.'+key+'-'+a+'"'+String.raw`[\s\S]*?<strong>(.*?)</strong>`))[1]));
 assert.deepEqual(invCards,vals);
 r[key]=[rows.length,...vals];
 }
 r.diff=money(html.match(/reports-tax-difference"[\s\S]*?<strong>(.*?)<\/strong>/)[1]);
 assert.equal(r.diff,r.output[2]+r.allowance[2]-r.input[2]);
 assert.equal(h.commits.length,n);assert.deepEqual(h.prohibited,[]);assert.deepEqual(h.state(),before);
 return r;
}
async function blocked(h,fields,id,reason,method='saveInvoice'){
  const state=h.state(),n=h.commits.length;
  const args=method==='saveInvoice'?[fields,id]:[id,fields];
  await assert.rejects(async()=>h.call(method,...args),reason);
  assert.deepEqual(h.state(),state);
  assert.equal(h.commits.length,n);
  assert.deepEqual(h.prohibited,[]);
}
async function dateAndStatus(){
  const h=await seed();
  const a=await h.call('saveInvoice',out(A)),z=await h.call('saveInvoice',inp());
  assert.equal((await report(h,'2026-11')).diff,4900);
  for(const [request,id] of [[out(A),a.id],[inp(),z.id]]){
    for(const invoiceDate of ['',null,undefined,' ','2026-11-31','2026-02-29','2026-1-5']){
      await blocked(h,{...request,invoiceDate},id,/發票日期/);
    }
    for(const status of ['pending','invoice_pending','待開票']){
      await blocked(h,{...request,status},id,/待開票/);
    }
    for(const invoiceNumber of ['',' － '])await blocked(h,{...request,invoiceNumber},id,/發票號碼/);
    assert.ok(h.call('invoiceEntryReview',request).message==='');
    await h.call('saveInvoice',{...request,note:'SYN-EDIT'},id);
  }
  await blocked(h,{...out(A),billingId:B},a.id,/來源請款單/);
  await blocked(h,out(B,NUM2),a.id,/來源請款單/);
  await blocked(h,{invoiceChoice:'invoice_required',invoiceNo:NUM,invoiceDate:''},A,/發票日期/,'updateBillingInvoice');
  const reload=await boot(h.commits.at(-1));
  assert.equal((await report(reload,'2026-10')).diff,0);
  assert.equal((await report(reload,'2026-11')).diff,4900);
  await reload.call('saveInvoice',out(A,NUM,'issued','2026-12-01'),a.id);
  assert.equal((await report(reload,'2026-11')).diff,-100);
  assert.equal((await report(reload,'2026-12')).diff,5000);
  await reload.call('saveInvoice',out(A,NUM,'void','2026-12-01'),a.id);
  await reload.call('saveInvoice',inp('void'),z.id);
  for(const month of ['2026-11','2026-12'])assert.equal((await report(reload,month)).diff,0);
  const pending=await seed();
  await pending.call('saveInvoice',out(A,'','pending',''));
  await pending.call('saveInvoice',inp('pending','',''));
  assert.equal((await report(pending,'2026-11')).diff,0);
  const leap=await seed();
  await leap.call('saveInvoice',out(A,NUM,'issued','2024-02-29'));
  assert.equal((await report(leap,'2024-02')).diff,5000);
}
async function sales(){
  const h=await seed();
  const a=await h.call('saveInvoice',out(A));
  await h.call('saveInvoice',inp('issued',NUM)); // Opposite directions are independent.
  const before=h.state(),count=h.commits.length;
  for(const number of [NUM,'zz00008161',' ＺＺ－００００８１６１ ','z Z-0000 8161']){
    const r=h.call('invoiceEntryReview',out(B,number));
    assert.ok(!r.blocked && r.confirmation && r.message.includes('SYN-K30-NO-A') &&
      r.message.includes('SYN-K30-NO-B') && r.message.includes('189,000'));
    await blocked(h,out(B,number),'',/銷項發票號碼/);
  }
  assert.deepEqual(h.state(),before);assert.equal(h.commits.length,count);
  const {confirmation}=h.call('invoiceEntryReview',out(B));
  const confirmed={...out(B),confirmedInvoiceSplit:confirmation};
  await blocked(h,{...confirmed,confirmedInvoiceSplit:true},'',/銷項發票號碼/);
  await blocked(h,{...confirmed,invoiceDate:'2026-11-05'},'',/開票日期/);
  const changed=h.state();
  changed.billings.find(row=>row.id===A).number='SYN-CHANGED';
  await blocked(await boot(changed),confirmed,'',/銷項發票號碼/);
  const removed=await boot(h.state());
  await removed.call('saveInvoice',out(A,NUM,'void'),a.id);
  await blocked(removed,confirmed,'',/同號紀錄已變動/);
  const duplicateSource=h.state();
  duplicateSource.billings.push({...duplicateSource.billings.find(r=>r.id===B)});
  await blocked(await boot(duplicateSource),out(B,NUM2),'',/來源請款單不唯一/);
  const other=h.state();
  other.billings.find(row=>row.id===B).customer='SYN-OTHER';
  await blocked(await boot(other),confirmed,'',/客戶/);
  const header=h.state();
  header.invoices=header.invoices.filter(row=>row.id!==a.id);
  await blocked(await boot(header),out(B),'',/銷項發票號碼/);
  const legacy=h.state(),row=legacy.invoices.find(i=>i.id===a.id);
  row.invoiceNo=NUM;delete row.number;delete row.invoiceNumber;
  legacy.billings.find(r=>r.id===A).invoiceNo='';
  await blocked(await boot(legacy),out(B),'',/銷項發票號碼/);
  await blocked(h,{invoiceChoice:'invoice_required',invoiceNo:NUM,invoiceDate:out(B).invoiceDate},B,/銷項發票號碼/,'updateBillingInvoice');
  assert.equal((await report(h,'2026-11')).diff,4900);
  await h.call('saveInvoice',confirmed);
  assert.equal((await report(h,'2026-11')).diff,8900);
  const after=h.state();
  assert.equal(h.commits.length,count+1);
  assert.ok(!JSON.stringify(after).includes('confirmedInvoiceSplit'));
  for(const k of ['payments','receipts','bankTransactions','banks','payroll','payables'])
    assert.deepEqual(after[k],before[k]);
  const parallel=await seed();
  const attempts=await Promise.allSettled([A,B].map(source=>parallel.call('saveInvoice',out(source))));
  assert.equal(attempts.filter(t=>t.status==='fulfilled').length,1);
  assert.match(attempts.find(t=>t.status==='rejected').reason.message,/銷項發票號碼/);
  assert.equal(parallel.commits.length,1);
  assert.deepEqual(parallel.prohibited,[]);
}
async function allowanceAndYear(){
 const pre=await seed();
 const proposal={...spec.inputs[0],date:'2026-11-01'};
 const p=pre.call('billingAllowancePreview',proposal);assert.ok(p.allowed);
 await pre.call('postBillingAllowance',{...proposal,expectedSnapshot:p.snapshot});
 await pre.call('saveInvoice',out(B,NUM));
 const snap=pre.call('billingFinancialState',A).snapshot;
 const nochange=pre.state();
 await blocked(pre,{...out(A,NUM2,"issued",""),expectedFinancialSnapshot:snap},"",/發票日期/);
 await assert.rejects(pre.call('saveInvoice',{...out(A,NUM),expectedFinancialSnapshot:snap}),/發票號碼/);
 assert.deepEqual(nochange,pre.state());
 await pre.call('saveInvoice',{...out(A,'ZZ00008163'),expectedFinancialSnapshot:snap});
 const premd=await report(pre,'2026-11');console.log('PRE',JSON.stringify(premd));
 assert.equal(premd.diff,8500);assert.equal(premd.allowance[2],0);
 const proof=(date,op)=>[{invoiceId:A+'-INVOICE',voucherReference:'SYN-'+op,voucherDate:date,verified:true}];
 const st=await boot(spec.states.issued);
 const post={...spec.inputs[0],date:'2026-11-01',invoiceEvidence:proof('2026-11-01','post')};
 const preview=st.call('billingAllowancePreview',post);assert.ok(preview.allowed,JSON.stringify(preview.blockers));
 const made=await st.call('postBillingAllowance',{...post,expectedSnapshot:preview.snapshot});
 const rev={reverseOf:made.id,date:'2026-12-03',reason:'SYN-REVERSAL',reference:'SYN-CONFIRM',invoiceEvidence:proof('2026-12-03','reverse'),idempotencyKey:'SYN-UNDO',confirmed:true};
 const reverse=st.call('billingAllowancePreview',rev);assert.ok(reverse.allowed,JSON.stringify(reverse.blockers));
 await st.call('reverseBillingAllowance',made.id,{...rev,expectedSnapshot:reverse.snapshot});
 for(const [m,amt] of [['2026-10',5000],['2026-11',-500],['2026-12',500]]){const rr=await report(st,m);console.log(m,JSON.stringify(rr));assert.equal(rr.diff,amt);}
 const nyseed=(await seed()).state();
 for(const r of [...nyseed.billings,...nyseed.receivables,...nyseed.payables]) if(r.id===A||r.billingId===A||r.id===AP)r.date='2025-12-29';
 const ny=await boot(nyseed);
 await ny.call('saveInvoice',out(A,NUM,'issued','2025-12-31'));
 await ny.call('saveInvoice',inp('issued',NUM2,'2026-01-01'));
 for(const [m,amt] of [['2025-12',5000],['2026-01',-100]]){const rr=await report(ny,m);console.log(m,JSON.stringify(rr));assert.equal(rr.diff,amt);}
 for(const handle of [st,pre,ny])assert.deepEqual(handle.prohibited,[]);
}
(async()=>{
  await dateAndStatus();
  await sales();
  await allowanceAndYear();
  console.log('PASS invoice dates, status, sales split confirmation, concurrent writers, tax cards, allowances and year boundary');
})().catch(error=>{console.error(error);process.exitCode=1});
