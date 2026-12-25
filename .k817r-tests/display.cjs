'use strict';
// Render the actual billing views into inert nodes. All data and writes use the in-memory fixture.
process.env.PYTHONDONTWRITEBYTECODE='1';
const {boot,newSeed,bank,record}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const baseline=process.argv.includes('--baseline'),bill='SYN-K30-BILL-C',ar=bill+'-AR';
const source=fs.readFileSync('assets/js/billing.js','utf8').replace('window.KusheBilling={',
  'window.KusheBilling={openEditReceipt,openEmployeeCashHandover,cancelEmployeeCashHandoverAction,deleteReceiptAction,renderEmployeeCashPanel,employeeCashFilters,receiptDetailMarkup,receivableHistoryPresentation,mobileReceivableSection,');
const text=html=>html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
const content=n=>[n.textContent,...n.children.map(content)].filter(Boolean).join(' ');
const date='2026-11-30',deposit='2026-12-02',byId=r=>'代收單號 '+r.id;
function setup(sameName){
  const d=newSeed();
  for(const [k,id] of Object.entries({banks:bank,billings:bill,receivables:ar,projects:'SYN-K30-PROJECT-C'}))
    d[k]=d[k].filter(r=>r.id===id);
  for(const k of ['receipts','retentionReceipts','bankTransactions','salaryPayments','payroll','dailyLogs',
    'attendance','invoices','commissions','materialUsages','payables','payments','commissionSettlements'])d[k]=[];
  d.employees=[{id:'A',name:'合成甲'},{id:'B',name:sameName?'合成甲':'合成乙'}];d.meta={};
  return boot(d);
}
function ui(h,accept=false){
  let panel='',overlay='';
  const providers={},prompts=[],notices=[],state=h.call('getState');
  function node(){
    return {children:[],style:{},append(...nodes){this.children.push(...nodes)},after(n){panel=n.innerHTML},
      querySelector:q=>q==='#employeeCashHandoverForm'?form:node(),querySelectorAll:()=>[],addEventListener(){}};
  }
  const form={...node(),elements:{date:{value:deposit},bankId:{value:bank},note:{value:'SYN'}}};
  const document={body:{appendChild(n){overlay=n.innerHTML}},createElement:node,addEventListener(){},
    querySelectorAll:()=>[],querySelector:q=>q==='.erp-detail-overlay'?null:node()};
  const store=new Proxy({getState:()=>state},{get:(o,k)=>k==='CUSTOMER_DEDUCTION_CATEGORIES'?undefined:o[k]||((...args)=>h.call(k,...args))});
  const window={KuSheERPStore:store,addEventListener(){},KushePhase1:{toast:m=>notices.push(m)},
    confirm:m=>{prompts.push(m);return accept},KusheKpi:{register:(k,v)=>providers[k]=v}};
  vm.runInNewContext(source,{window,document,console,setInterval(){},setTimeout(){}});
  const api=window.KusheBilling;
  return {prompts,notices,state,api,
    render:(filter={})=>{Object.assign(api.employeeCashFilters,{query:'',employee:'',month:'',monthBasis:'collected'},filter);api.renderEmployeeCashPanel();return panel},
    rows:k=>providers['employee-cash'].read(k).rows,
    open:id=>{api.openEmployeeCashHandover(id,state);return overlay},
    submit:()=>form.onsubmit({preventDefault(){},submitter:{disabled:false}}),
    remove:id=>api.deleteReceiptAction(id,ar,state),
    cancel:id=>api.cancelEmployeeCashHandoverAction(id,state),
    history:()=>{const html=api.receiptDetailMarkup(ar,state),rows=api.receivableHistoryPresentation(state,ar).payments;
      const mobile=api.mobileReceivableSection('本期收款紀錄',rows,['日期','付款','扣款','沖銷','狀態','入帳','備註'],ar,'payment');
      return {html,mobile:content(mobile)}}
  };
}
async function create(h,id,key,note=''){
  return h.call('addReceipt',{date,amount:400,receivableId:ar,collectionType:'employee_cash',collectorEmployeeId:id,note,idempotencyKey:key});
}
async function paired(sameName){
  const h=await setup(sameName);
  await create(h,'A','SYN-1');await create(h,sameName?'B':'A','SYN-2','第二筆 <TEST>');
  const state=h.state(),rows=state.receipts,u=ui(h),panel=u.render();
  const options=panel.match(/<select id="employeeCashEmployee">([\s\S]*?)<\/select>/)[1];
  const desktop=Array.from(panel.matchAll(/<tr class="employee-cash-row [\s\S]*?<\/tr>/g),m=>text(m[0]));
  const mobile=Array.from(panel.matchAll(/<article class="employee-cash-mobile-card [\s\S]*?<\/article>/g),m=>text(m[0]));
  const forms=rows.map(r=>{const f=ui(h);return {f,body:f.open(r.id)}});
  for(const views of [desktop,mobile,forms.map(item=>text(item.body))]){
    assert.equal(views.length,2);assert.equal(new Set(views).size,baseline?1:2);
    if(!baseline)for(const r of rows){
      const label=sameName?'合成甲（編號 '+r.collectorEmployeeId+'）':'合成甲';
      assert.ok(views.some(v=>v.includes(byId(r))&&v.includes(label)),label);
    }
  }
  assert.doesNotMatch(panel,/<TEST>/);
  if(!baseline){
    assert.match(panel,/第二筆 &lt;TEST&gt;/);
    if(sameName){for(const id of ['A','B'])assert.ok(options.includes('合成甲（編號 '+id+'）'))}
    else assert.doesNotMatch(options,/編號/);
    const holders=u.rows('holders');assert.equal(holders.length,sameName?2:1);
    assert.equal(new Set(holders.map(x=>x.cells[0])).size,holders.length);
    assert.equal(new Set(u.rows('pending').map(x=>x.cells.at(-1))).size,2);
    for(const r of rows){
      u.render({query:r.id});assert.equal(u.rows('pending').length,1);assert.equal(u.rows('pending')[0].id,r.id);
    }
    if(sameName){u.render({employee:'B'});assert.equal(u.rows('pending').length,1)}
    u.render({query:'第二筆'});assert.equal(u.rows('pending').length,1);
  }
  assert.deepEqual(h.state(),state);
  await Promise.all(forms.map(t=>t.f.submit()));
  const posted=h.state();assert.equal(posted.banks[0].balance,20800);assert.equal(posted.bankTransactions.length,2);
  const x=ui(h),prompts=[];
  x.render({monthBasis:'handover',month:'2026-11'});assert.equal(x.rows('completed').length,0);
  x.render({monthBasis:'handover',month:'2026-12'});assert.equal(x.rows('completed').length,2);
  for(const r of rows){await x.cancel(r.id);prompts.push(x.prompts.at(-1));if(!baseline)assert.ok(prompts.at(-1).includes(byId(r)))}
  assert.equal(new Set(prompts).size,baseline?1:2);
  assert.deepEqual(h.state(),posted);
  for(const [i,r] of rows.entries()){
    await ui(h,true).cancel(r.id);assert.equal(h.state().banks[0].balance,20400-i*400);
    assert.equal(h.state().receivables[0].received,800);
  }
  assert.deepEqual(h.prohibited,[]);
}
async function history(posted){
  const h=await setup(true),r=await create(h,'A','SYN-3');
  if(posted)await h.call('completeEmployeeCashHandover',r.id,{date:deposit,bankId:bank});
  const u=ui(h),s=h.state(),{html,mobile}=u.history();
  assert.equal(html.includes('data-edit-receipt='),baseline||!posted);
  assert.equal(mobile.includes('編輯'),baseline||!posted);
  assert.ok(html.includes('data-delete-receipt=')&&mobile.includes('刪除'));
  assert.ok(html.includes('data-summary="'+(baseline?'實際匯款':'客戶付款')+'"'));
  if(!baseline){
    for(const v of [html,mobile])assert.ok(v.includes(byId(r))&&v.includes('合成甲（編號 A）'));
    if(posted){u.api.openEditReceipt(r.id);assert.match(u.notices.at(-1),/已繳回/)}
    await u.remove(r.id);assert.ok(u.prompts[0].includes(byId(r)));
    assert.match(u.prompts[0],/未收金額將增加/);
    assert.match(u.prompts[0],posted?/撤銷繳回/:/銀行餘額不變/);
  }
  assert.deepEqual(h.state(),s);
  const confirm=ui(h,true);await confirm.remove(r.id);
  assert.match(confirm.notices.at(-1),posted||baseline?/銀行入帳已沖回/:/銀行餘額不變/);
  assert.equal(h.state().receivables[0].received,0);assert.equal(h.state().bankTransactions.length,0);
  assert.equal(h.state().banks[0].balance,20000);assert.deepEqual(h.prohibited,[]);
}
async function reviewOnly(){
  const h=await setup(true),r=await create(h,'A','SYN-BROKEN');
  const pending=h.state();
  await h.call('completeEmployeeCashHandover',r.id,{date:deposit,bankId:bank});
  const posted=h.state();
  pending.receipts[0].handoverBankId=bank;
  posted.receipts[0].collectorEmployeeId='B';
  for(const example of [pending,posted]){
    const trial=await boot(example),before=trial.state(),u=ui(trial),panel=u.render();
    assert.equal((panel.match(/data-employee-cash-review/g)||[]).length,2);
    assert.doesNotMatch(panel,/data-employee-cash-(handover|cancel)=/);
    for(const view of [u.history().html,u.history().mobile]){
      assert.ok(view.includes(byId(r)));
      assert.doesNotMatch(view,/data-edit-receipt=|data-delete-receipt=|編輯|刪除收款/);
    }
    assert.deepEqual(trial.state(),before);assert.equal(trial.commits.length,0);assert.deepEqual(trial.prohibited,[]);
  }
}
(async()=>{
  if(!baseline)await reviewOnly();
  for(const value of [true,false]){await paired(value);await history(value)}
  console.log(baseline?'BASELINE indistinguishable collections, editable deposited receipt and incorrect pending deletion notice':
    'PASS distinct handover and cancellation, same names and different instalments, filters, history, actions and balances');
})().catch(error=>{console.error(error);process.exitCode=1});
