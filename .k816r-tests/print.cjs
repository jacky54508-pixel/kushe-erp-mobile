'use strict';
process.env.PYTHONDONTWRITEBYTECODE='1';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {boot,bank,record}=require('../.k46-tests/store_fixture.cjs');
const {browserSeed}=require('../.k816n-tests/payroll.cjs');
const template=fs.readFileSync('commission-settlement-print.html','utf8').match(/<script>([\s\S]*?)<\/script>/)[1];

function render(location){
  const nodes={paper:{},printDoc:{disabled:true},exportPdf:{disabled:true},closeDoc:{}};
  let prints=0;
  const env={location,atob,URL,URLSearchParams,document:{getElementById:id=>nodes[id]},
    setTimeout:fn=>fn(),print:()=>prints++};
  env.window=env;
  vm.runInNewContext(template,env,{timeout:3000});
  return {nodes,prints,ready:env.__commissionSettlementPrintReady,data:env.__commissionSettlementPrintData,
    html:nodes.paper.innerHTML};
}
function send(h,settlement,state,mode='export'){
  let url;
  const alerts=[],location={href:'https://example.invalid/index.html',assign:v=>url=new URL(v)};
  const window={KushePhase1:{toast:s=>alerts.push(s)},
    KuSheERPStore:{payrollTransferIssue:(...args)=>h.call('payrollTransferIssue',...args)}};
  for(const name of ['display-sort','commission-settlement-print']){
    vm.runInNewContext(fs.readFileSync('assets/js/'+name+'.js','utf8'),{window,URL,location,btoa},{timeout:3000});
  }
  const before=record([settlement,state]);
  window.KusheCommissionSettlementPrint[mode](settlement,state);
  assert.deepEqual(record([settlement,state]),before);
  return {url,alerts};
}
async function run(){
  const single=await browserSeed(),start=await boot(single);
  const share=start.call('projectCommissionSettlementPreview','E','P').availableAllocations.find(a=>a.house==='B');
  await start.call('addProjectCommissionSettlement',{employeeId:'E',projectId:'P',bankId:bank,
    date:single.commissionSettlements[0].date,fee:15,feePayer:'recipient',selectionKeys:[share.allocationKey],
    idempotencyKey:'SYN-R-B',note:'<合成>'});
  assert.deepEqual(start.prohibited,[]);
  const h=await boot(start.commits[0]),state=h.state(),names=new Set();
  for(const row of state.commissionSettlements){
    const {url,alerts}=send(h,row,state);
    assert.deepEqual(alerts,[]);
    const page=render(url);
    assert.equal(page.ready,true);assert.equal(page.prints,1);
    for(const key of ['exportPdf','printDoc'])assert.equal(page.nodes[key].disabled,false);
    assert.match(page.html,/本次結算總額/);assert.match(page.html,/員工簽名/);
    assert.doesNotMatch(page.html,/抽成比例|undefined|NaN/);
    assert.ok(page.data.fileName.endsWith('_'+row.id+'.pdf'));names.add(page.data.fileName);
    assert.equal(page.data.allocations[0].rate,undefined);
    if(row.amount===600){
      assert.match(page.html.replace(/\s/g,''),/公司負擔.*\$15.*員工實收.*\$600.*銀行實扣.*\$615/);
    }else{
      assert.match(page.html.replace(/\s/g,''),/員工負擔.*\$15.*員工實收.*\$285.*銀行實扣.*\$300/);
      assert.match(page.html,/&lt;合成&gt;/);
    }
    assert.equal(render(send(h,row,state,'open').url).prints,0);
    for(const change of [d=>d.total++,d=>d.allocations=[],d=>d.transfer.employeeNetAmount++,
      d=>delete d.transfer.fee,d=>d.transfer.actualDebit++,d=>d.transfer.feePayer='other']){
      const bad=record(page.data);change(bad);
      url.hash=encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(bad)))));
      const blocked=render(url);
      assert.match(blocked.html,/結算單待核對/);assert.doesNotMatch(blocked.html,/員工簽名/);
      assert.ok(!blocked.ready);assert.equal(blocked.prints,0);
      for(const id of ['exportPdf','printDoc'])assert.equal(blocked.nodes[id].disabled,true);
    }
  }
  assert.equal(names.size,2);
  const old={id:'OLD',amount:900,allocations:[{house:'B',amount:300},{house:'A',amount:600}]};
  const legacy=render(send(h,old,{}).url);
  assert.equal(legacy.prints,1);
  assert.deepEqual(record(legacy.data.allocations.map(r=>r.house)),['A','B']);
  assert.match(legacy.html,/僅列結算本金/);assert.doesNotMatch(legacy.html,/員工實收|銀行實扣/);
  const historical={...old,allocationVersion:1,bankTransactionId:'OLD-TX'};
  const oldBank={bankTransactions:[{id:'OLD-TX',fee:15,feePayer:'recipient',employeeNetAmount:885,actualDebit:900}]};
  assert.equal(render(send(h,historical,oldBank).url).data.transfer,undefined);
  assert.deepEqual(h.state(),state);assert.deepEqual(h.prohibited,[]);assert.equal(h.commits.length,0);
  for(const change of [
    (s,r)=>r.allocations[0].amount=590,(s,r)=>r.allocations=[],(s,r)=>r.allocations=[null],
    (s,r)=>delete r.allocationVersion,(s,r)=>r.allocations[0].allocationKey='OTHER',
    (s,r)=>r.amount=0,s=>s.bankTransactions=[],s=>s.bankTransactions.push({...s.bankTransactions[0],id:'DUP'}),
    s=>s.bankTransactions[0].employeeNetAmount=585,s=>delete s.bankTransactions[0].fee
  ]){
    const bad=record(single);change(bad,bad.commissionSettlements[0]);
    const test=await boot(bad),saved=test.state();
    for(const mode of ['export','open']){
      const {url,alerts}=send(test,saved.commissionSettlements[0],saved,mode);
      assert.equal(url,undefined);assert.match(alerts[0],/結算單待核對/);
    }
    assert.deepEqual(test.state(),saved);assert.deepEqual(test.prohibited,[]);assert.equal(test.commits.length,0);
  }
  console.log('PASS settlement preview, fee payers, names, sorting, invalid transfers and malformed print data');
}
run().catch(error=>{console.error(error);process.exitCode=1});
