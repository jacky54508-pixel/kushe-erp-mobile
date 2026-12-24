'use strict';
// Actual invoice and reports modules, synthetic Store, intercepted editor writes.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {boot,newSeed,vendor,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');

async function fixture(){
  const s=newSeed();
  for(const [key,value] of Object.entries(s)){
    if(Array.isArray(value)&&key!=='vendors')s[key]=[];
  }
  s.settings.defaultTax=5;
  const h=await boot(s);
  for(const [i,amount] of [1050,1050,420,840].entries()){
    const date=i===3?'2026-12-02':'2026-11-30';
    const {id}=await h.call('savePayable',{date,vendorId:vendor,amount,item:'合成測試'});
    await h.call('saveInvoice',{invoiceType:'input',sourceId:id,amount,taxMode:'含稅',status:'issued',
      invoiceDate:date,invoiceNumber:'ZZ0000000'+i});
  }
  assert.deepEqual(h.prohibited,[]);
  const data=h.state(),first=data.invoices.find(i=>i.invoiceNumber==='ZZ00000000');
  first.invoiceNumber=first.number='ZZ00000001';
  return {data,first};
}

async function screens(seed,duplicate,mixed=false){
  const h=await boot(seed),before=h.state();
  const providers={},nodes=new Map(),document={addEventListener(){},querySelectorAll:()=>[],querySelector:key=>{
    if(!nodes.has(key))nodes.set(key,{querySelector:document.querySelector});
    return nodes.get(key);
  }};
  const store={load:async()=>{}};
  for(const key of ['getState','num','monthlyPayrollGroups','invoiceRows','invoiceAllowanceRows',
      'inputInvoiceSourceIds','invoiceAmounts','materialMonthlySettlementPreview']){
    store[key]=(...args)=>h.call(key,...args);
  }
  const window={KuSheERPStore:store,KusheKpi:{attrs:key=>' data-kpi="'+key+'"',
    register:(k,p)=>providers[k]=p,model:(key,opt)=>providers[key.split('.')[0]].read(key.split('.')[1],opt)},
    KusheDashboard:{readSnapshot:()=>({})},KusheProjectFinance:{profitStrip:()=>''},addEventListener(){}};
  const context=vm.createContext({window,document});
  for(const name of ['invoices','reports']){
    vm.runInContext(fs.readFileSync('assets/js/'+name+'.js','utf8'),context,{filename:name,timeout:3000});
  }
  await window.KusheInvoices.activate();
  await window.KusheReports.activate();
  const currency=value=>Number(value.replace(/[^0-9-]/g,''));
  const selected=(key,month)=>nodes.get('#'+key).onchange({target:{value:month}});
  function check(month,expected,warn){
    selected('invoiceMonth',month);
    selected('reportsMonth',month);
    const invoice=nodes.get('#invoicesApp').innerHTML,report=nodes.get('#reportsApp').innerHTML;
    const views=invoice.split('<div class="mobile-invoices">');
    assert.equal(views.length,2);
    for(const view of views)assert.equal((view.match(/data-invoice-issue/g)||[]).length,warn?2:0);
    for(const [key,page] of [['invoices',invoice],['reports',report]]){
      assert.equal(page.includes('data-input-review-summary'),warn);
      if(warn)assert.match(page,/2 筆進項發票待核對，稅額 [^0-9]*100、含稅 [^0-9]*2,100/);
      const values=['net','tax','gross'].map(k=>{
        const field=page.split('data-kpi="'+key+'.input-'+k+'"')[1];
        const details=providers[key].read('input-'+k);
        assert.equal(details.scope.includes('待核對'),warn);
        assert.equal(details.columns.includes('待核對原因'),warn);
        if(warn)assert.equal(details.rows.filter(r=>r.cells.at(-4)!=='—').length,2);
        assert.deepEqual(record([-3,-2,-1].map(i=>details.rows.reduce((sum,r)=>sum+currency(r.cells.at(i)),0))),expected);
        return currency(field.match(/<strong>(.*?)<\/strong>/)[1]);
      });
      assert.deepEqual(values,expected);
      assert.ok(!providers[key].read('output-tax').scope.includes('待核對'));
    }
    assert.equal(currency(report.match(/reports-tax-difference"[\s\S]*?<strong>(.*?)<\/strong>/)[1]),-expected[1]);
  }
  if(mixed){
    selected('invoiceMonth','2026-11');
    selected('reportsMonth','2026-11');
    const html=nodes.get('#reportsApp').innerHTML;
    assert.match(html,/1 筆銷項發票待核對/);
    assert.ok(!html.includes('筆進項發票待核對'));
    assert.match(providers.reports.read('output-tax').scope,/銷項發票待核對/);
    assert.ok(!providers.reports.read('input-tax').scope.includes('待核對'));
    assert.equal((nodes.get('#invoicesApp').innerHTML.match(/銷項待核對/g)||[]).length,2);
    assert.equal(h.commits.length,0);
    assert.deepEqual(h.prohibited,[]);
    assert.deepEqual(h.state(),before);
    return;
  }
  check('2026-11',duplicate?[2400,120,2520]:[1400,70,1470],duplicate);
  check('2026-12',[800,40,840],false);
  if(duplicate){
    // Changing the invoice page month cannot change the report drawer's scope.
    selected('invoiceMonth','2026-11');
    assert(!providers.reports.read('input-tax').scope.includes('待核對'));
    const read=store.invoiceRows;
    store.invoiceRows=()=>read().map(r=>r.inputIssue?{...r,inputIssue:'<b data-fiction>模擬</b>'}:r);
    window.KusheInvoices.render();
    const page=nodes.get('#invoicesApp').innerHTML;
    assert.ok(page.includes('&lt;b data-fiction&gt;')&&!page.includes('<b data-fiction>'));
    store.invoiceRows=read;
  }else{
    // Re-check at submit even if no input event has fired since the last preview.
    const clean=seed.invoices.find(r=>r.invoiceNumber==='ZZ00000002');
    const button={dataset:{editInvoice:clean.id,source:clean.sourceId}};
    const fields={sourceId:clean.sourceId,invoiceNumber:clean.invoiceNumber,status:'issued',
      invoiceDate:clean.invoiceDate,amount:'420',taxMode:'含稅'};
    const elements=Object.fromEntries(Object.entries(fields).map(([k,value])=>
      [k,{value,addEventListener(type,fn){this[type]=fn;}}]));
    const form={elements,querySelector:document.querySelector};
    document.querySelectorAll=k=>k==='[data-edit-invoice]'?[button]:[];
    document.createElement=()=>({querySelector:()=>form,querySelectorAll:()=>[]});
    document.body={appendChild(){}};
    const requests=[];
    store.inputInvoiceReview=request=>{
      requests.push(request);
      return h.call('inputInvoiceReview',request);
    };
    selected('invoiceMonth','2026-11');
    button.onclick();
    const submit=nodes.get('button[type="submit"]'),warning=nodes.get('[data-input-invoice-review]');
    assert.ok(!submit.disabled && warning.hidden);
    assert.equal(requests.at(-1).taxMode,'含稅');
    assert.equal(requests.at(-1).amount,'420');
    for(const [key,value] of [['amount','0'],['invoiceNumber','ZZ00000001']]){
      elements[key].value=value;
      await form.onsubmit({preventDefault(){}});
      assert.ok(submit.disabled && !warning.hidden && warning.textContent);
      elements[key].value=fields[key];
      elements[key].input();
      assert.ok(!submit.disabled && warning.hidden);
    }
  }
  assert.equal(h.commits.length,0);
  assert.deepEqual(h.prohibited,[]);
  assert.deepEqual(h.state(),before);
}
(async()=>{
  const {data,first}=await fixture();
  await screens(data,true);
  first.status='void';
  await screens(data,false);
  Object.assign(first,{status:'issued',invoiceType:'output',type:'進項',number:'ZZ00000000',invoiceNumber:'ZZ00000000'});
  await screens(data,false,true);
  console.log('PASS input invoice warnings, desktop and mobile HTML, card and report totals, month, void, live form checks and escaping');
})().catch(e=>{console.error(e);process.exitCode=1});
