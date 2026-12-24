'use strict';
// Render both invoices and reports against the in-memory ledger without using a live account.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const {boot,newSeed,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const A='SYN-K30-BILL-A', B='SYN-K30-BILL-B';
const money=s=>Number(s.replace(/[^0-9-]/g,''));

async function screens(seed,duplicate){
  const h=await boot(seed), initial=h.state(), providers={}, nodes=new Map();
  const store={load:async()=>{}};
  for(const name of ['getState','num','invoiceRows','monthlyPayrollGroups','invoiceAllowanceRows']){
    store[name]=(...args)=>h.call(name,...args);
  }
  const document={addEventListener(){},querySelectorAll:()=>[],querySelector:key=>{
    if(!nodes.has(key))nodes.set(key,{querySelector:document.querySelector});
    return nodes.get(key);
  }};
  const window={KuSheERPStore:store,addEventListener(){},KusheDashboard:{readSnapshot:()=>({})},
    KusheProjectFinance:{profitStrip:()=>''},KusheKpi:{
      attrs:key=>' data-kpi="'+key+'"',register:(key,p)=>providers[key]=p,
      model:(name,opts)=>{const [key,kpi]=name.split('.');return providers[key].read(kpi,opts)}
    }};
  const ctx=vm.createContext({document,window});
  for(const name of ['invoices','reports'])
    vm.runInContext(fs.readFileSync('assets/js/'+name+'.js','utf8'),ctx,{filename:name,timeout:3000});
  await window.KusheInvoices.activate();
  await window.KusheReports.activate();
  const change=(selector,month)=>nodes.get(selector).onchange({target:{value:month}});
  function check(month,totals,warn){
    change('#invoiceMonth',month);
    change('#reportsMonth',month);
    for(const name of ['invoices','reports']){
      const html=nodes.get('#'+name+'App').innerHTML;
      assert.equal(html.includes('筆銷項發票待核對'),warn);
      if(warn)assert.match(html,/2 筆銷項發票待核對，稅額 [^0-9]*10,000、含稅 [^0-9]*210,000/);
      assert(!html.includes('筆進項發票待核對'));
      for(const [i,field] of ['net','tax','gross'].entries()){
        const id='output-'+field;
        const card=html.split('data-kpi="'+name+'.'+id+'"')[1];
        assert.equal(money(card.match(/<strong>(.*?)<\/strong>/)[1]),totals[i]);
        const detail=providers[name].read(id);
        assert.equal(detail.columns.includes('待核對原因'),warn);
        assert.equal(detail.rows.reduce((sum,r)=>sum+money(r.cells.at(i-3)),0),totals[i]);
        if(warn)assert.equal(detail.rows.filter(r=>r.cells.at(-4).includes('重複')).length,2);
      }
      if(name==='invoices'){
        const panels=html.split('<div class="mobile-invoices">');
        assert.equal(panels.length,2);
        for(const panel of panels)assert.equal((panel.match(/data-invoice-issue/g)||[]).length,warn?2:0);
      }
    }
  }
  check('2026-11',duplicate?[280000,14000,294000]:[180000,9000,189000],duplicate&&!baseline);
  check('2026-12',[0,0,0],false);
  if(duplicate&&!baseline){
    change('#invoiceMonth','2026-11');
    assert(!providers.reports.read('output-tax').columns.includes('待核對原因'));
    assert.throws(()=>window.KusheInvoices.openOriginalBillingInvoice(A),/唯一|重複/);
    const read=store.invoiceRows;
    store.invoiceRows=()=>read().map(r=>r.salesIssue?{...r,salesIssue:'<b data-test-tag>內容</b>'}:r);
    window.KusheInvoices.render();
    const html=nodes.get('#invoicesApp').innerHTML;
    assert(html.includes('&lt;b data-test-tag&gt;')&&!html.includes('<b data-test-tag>'));
  }
  assert.deepEqual(h.state(),initial);assert.equal(h.commits.length,0);assert.deepEqual(h.prohibited,[]);
}

(async()=>{
  const data=newSeed();data.settings.defaultTax=5;
  const h=await boot(data);
  for(const [sourceId,invoiceNumber] of [[A,'ZZ00000101'],[B,'ZZ00000102']]){
    await h.call('saveInvoice',{sourceId,billingId:sourceId,invoiceNumber,status:'issued',
      invoiceType:'output',invoiceDate:'2026-11-05'},sourceId+'-INVOICE');
  }
  assert.deepEqual(h.prohibited,[]);
  const original=h.state();
  await screens(original,false);
  const legacy=record(original),old=legacy.invoices.find(i=>i.sourceId===A);
  delete old.billingId;
  delete old.sourceId;
  delete old.sourceType;
  old.note='原請款單';
  await screens(legacy,true);
  const copy=record(original.invoices.find(i=>i.sourceId===A));
  Object.assign(copy,{id:'SYN-COPY',invoiceId:'SYN-COPY'});
  original.invoices.push(copy);
  await screens(original,true);
  copy.status='void';
  await screens(original,false);
  console.log(baseline?'Reproduced duplicate included without a warning':'PASS sales summaries, original totals, desktop and mobile details, void exclusion, read-only views');
})().catch(e=>{console.error(e);process.exitCode=1});
