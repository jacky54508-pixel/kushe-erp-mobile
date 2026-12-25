'use strict';
// Exercise the actual modal handlers and registration forms on inert DOM nodes.
// The browser test separately covers native validity, events and CSS.
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,boot,seed,bank,ar}=require('./fixture.cjs');
const script=fs.readFileSync('assets/js/receivable-cheques.js','utf8');
const issuer='合成甲票行',other='合成乙票行';
const spec=(purpose,issuerBank=issuer,number='AB0001')=>({purpose,number,amount:400,issuerBank,drawer:'SYN',note:'SYN',receivedDate:'2026-11-28',dueDate:'2026-12-01',reminderDays:3});
const save=(h,v,id)=>h.call('saveReceivableCheque',ar,{...v,idempotencyKey:'syn-'+(h.commits.length+1),expectedSnapshot:h.call('receivableChequeSnapshot',ar)},id||'');
function screen(h){
 let root;
 const events={},notices=[],calls=[];
 const node=()=>{const children=new Map();
   const n={isConnected:false,dataset:{},elements:{chequeNumber:{value:''},chequeDrawer:{closest:()=>({after(){}})}},textContent:'',innerHTML:'',style:{},setAttribute(){},removeAttribute(){},addEventListener(){},remove(){n.isConnected=false},reportValidity(){return true},focus(){},
    querySelector(s){if(!children.has(s))children.set(s,node());return children.get(s)},querySelectorAll(s){return [n.querySelector(s)]}};
   return n;
 };
 const body={append(n){root=n;n.isConnected=true}};
 const document={createElement:node,body,addEventListener(){}};
 const store=new Proxy({},{get:(_,method)=>(...a)=>{calls.push(method);return h.call(method,...a)}});
 const window={KuSheERPStore:store,KushePhase1:{toast:m=>notices.push(m)},addEventListener:(type,f)=>events[type]=f};
 vm.runInNewContext(script,{window,document,console,requestAnimationFrame:f=>f(),setInterval(){}},{filename:'receivable-cheques.js'});
 const open=id=>window.KusheCheques.openDetail(ar,id);
 const click=kind=>root.querySelector('#cheque'+kind).onclick();
 const action=kind=>{
   assert.ok(root.innerHTML.includes('id="cheque'+kind+'"'),root.innerHTML);
   click(kind);
   assert.ok(root.innerHTML.includes('id="cheque'+kind+'Form"'),root.innerHTML);
   return root.innerHTML;
 };
 const fill=(kind,patch={})=>{
   const form=root.querySelector('form');
   const defaults={Edit:{chequeNumber:'AB0001',chequeDueDate:'2026-12-01',chequeReminderDays:'3',chequeIssuerBank:issuer,chequeDrawer:'SYN',receivedDate:'2026-11-28',amount:'400',note:'SYN'},Cancel:{reason:'合成取消'},Clear:{date:'2026-12-03',bankId:bank,fee:'15',feePayer:'company',note:'SYN',confirmed:true}};
   for(const [k,v] of Object.entries({...defaults[kind],...patch}))form.elements[k]={value:v,checked:v===true};
   if(form.oninput)form.oninput();
   return {form,submit:()=>form.onsubmit({preventDefault(){}})};
 };
 return {open,manager:()=>window.KusheCheques.openManager(),action,click,fill,calls,notices,update:()=>events['kushe:data-updated'](),html:()=>root.innerHTML,preview:()=>root.querySelector('#chequeBankCredit').textContent,feedback:()=>root.querySelector('.cheque-feedback').textContent};
}
function tally(h){const d=h.state(),a=d.receivables[0];assert.deepEqual(h.prohibited,[]);return [a.received,a.retentionReceived||0,d.banks[0].balance,d.bankTransactions.length]}
async function standard(purpose){
 const h=await boot(seed()),row=await save(h,spec(purpose)),u=screen(h);
 assert.deepEqual(tally(h),[0,0,20000,0]);
 u.open(row.id);u.action('Edit');const edit=u.fill('Edit',{amount:'500'});
 await Promise.all([edit.submit(),edit.submit()]);await edit.submit();
 assert.equal(h.commits.length,2);assert.equal(h.state().receivables[0].receivableCheques[0].amount,500);
 assert.deepEqual(tally(h),[0,0,20000,0]);
 const pending=h.state();
 for(const what of ['Cancel','Clear']){
   const x=await boot(pending),p=screen(x);p.open(row.id);p.action(what);
   const job=p.fill(what);
   if(what==='Clear')assert.equal(p.preview(),'$485');
   await Promise.all([job.submit(),job.submit()]);await job.submit();
   assert.equal(x.commits.length,1,p.feedback());
   assert.deepEqual(tally(x),what==='Cancel'?[0,0,20000,0]:purpose==='retention'?[0,500,20485,1]:[500,0,20485,1]);
   assert.doesNotMatch(p.html(),/id="cheque(?:Edit|Cancel|Clear)"/);
   const after=await boot(x.state());assert.deepEqual(tally(after),tally(x));
   assert.equal(after.call('receivableChequeCapacity',ar,purpose).reserved,0);
   await assert.rejects(save(x,spec(purpose,issuer,'ab 0001')),/票號|重複|核對/);
   assert.equal(x.commits.length,1);
 }
 for(const what of ['Edit','Cancel','Clear'])for(const event of [false,true]){
   const x=await boot(pending),p=screen(x);p.open(row.id);p.action(what);
   const job=p.fill(what);
   await save(x,{...spec(purpose),amount:501},row.id);
   if(event)p.update();
   const before=x.state();await job.submit();
   assert.deepEqual(x.state(),before);assert.equal(x.commits.length,1);assert.match(p.feedback(),/已變動|已由其他操作更新/);
   assert.deepEqual(tally(x),[0,0,20000,0]);
 }
 console.log('PASS',purpose,'edit/cancel/clear double submit + after-success retry, two reloads, cleared/cancelled duplicate blocks, stale forms 6/6');
}
async function sameNo(purpose){
 const h=await boot(seed()),t1=await save(h,spec(purpose));
 await assert.rejects(save(h,spec(purpose,issuer,'AB 0001')),/票號|重複|核對/);
 const t2=await save(h,spec(purpose,other));
 const u=screen(h);
 u.open(t2.id);u.action('Edit');await u.fill('Edit',{chequeIssuerBank:issuer}).submit();
 assert.match(u.feedback(),/票號|重複|核對/);assert.equal(h.commits.length,2);
 for(const action of ['Clear','Cancel']){
   const forms=[t1,t2].map(r=>{u.open(r.id);assert.ok(u.html().includes(r.issuerBank));return u.action(action)});
   if(baseline)assert.equal(forms[0],forms[1]);
   else{
     assert.notEqual(forms[0],forms[1]);
     forms.forEach((text,i)=>{
       for(const fact of [[issuer,other][i],'SYN','2026-11-28','2026-12-01','AB0001','$400',purpose==='retention'?'保留款':'本期應收'])
         assert.ok(text.includes(fact),fact);
     });
   }
 }
 for(const id of [t1.id,t2.id]){
   u.open(id);u.action('Clear');await u.fill('Clear').submit();
   assert.equal(h.state().bankTransactions[0].chequeId,id);
   assert.match(u.html(),/已於 2026-12-03 確認入帳 \$385/);
 }
 assert.deepEqual(tally(h),purpose==='retention'?[0,800,20770,2]:[800,0,20770,2]);
 console.log('PASS',purpose,'duplicate registration/edit blocked, distinct issuers credited by correct IDs',tally(h));
}
const billjs=fs.readFileSync('assets/js/billing.js','utf8').replace('window.KusheBilling={','window.KusheBilling={openReceipt,openRetentionReceipt,');
async function register(h,purpose,number){
 let overlay,hint;
 const notices=[],values={chequeNumber:number,chequeDueDate:'2026-12-01',chequeReminderDays:'3',chequeIssuerBank:issuer,chequeDrawer:'SYN',date:'2026-11-28',amount:'400',cashAmount:'400',note:'SYN',collectionType:'bank',paymentMethod:'支票',fee:'0',feePayer:'company',bankId:'',bankAccountId:'',collectorEmployeeId:''};
 const node=()=>{const els=new Map();return {style:{},dataset:{},options:[],parentElement:{firstChild:{nodeType:3}},addEventListener(){},setAttribute(){},insertAdjacentHTML(){},closest(){return this},before(){},after(n){if(n.className==='cheque-entry-note')hint=n},focus(){},remove(){},prepend(){},reportValidity(){return true},querySelector(q){
 if(q==='#retentionReceiptForm'||q==='#receiptEditorForm')return form;
 const name=q.match(/^\[name="(\w+)"\]/);if(name)return form.elements[name[1]];
 if(!els.has(q))els.set(q,node());return els.get(q)},querySelectorAll(){return []}}};
 const form=node();form.elements=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,{...node(),value:v}]));
 const document={createElement:node,body:{appendChild(n){overlay=n}},querySelector(){return null},querySelectorAll(){return []},addEventListener(){}};
 const store=new Proxy({},{get:(_,k)=>k==='CUSTOMER_DEDUCTION_CATEGORIES'?undefined:(...args)=>h.call(k,...args)});
 const window={KuSheERPStore:store,KusheKpi:{register(){}},KushePhase1:{toast:m=>notices.push(m)},addEventListener(){}};
 const ctx=vm.createContext({window,document,console,setInterval(){},setTimeout(){},requestAnimationFrame:f=>f()});
 vm.runInContext(script,ctx);vm.runInContext(billjs,ctx);
 const ret=purpose==='retention';window.KusheBilling[ret?'openRetentionReceipt':'openReceipt'](ar);
 assert.ok(overlay&&overlay.innerHTML.includes(ret?'retentionReceiptForm':'receiptEditorForm'),notices.join(' '));
 await form.onsubmit({preventDefault(){},submitter:form.querySelector('button[type="submit"]')});
 return {notices,hint};
}
async function width(purpose){
  const h=await boot(seed());
  await register(h,purpose,'AB00123');
  assert.equal(h.commits.length,1);
  const before=h.state();
  await register(h,purpose,'ab 00123');assert.deepEqual(h.state(),before);
  const attempt=await register(h,purpose,'AB００１２３');
  if(!baseline){
    assert.deepEqual(h.state(),before);assert.equal(h.commits.length,1);
    assert.match(attempt.notices.join(' '),/票號|重複|核對/);
    const near=await register(h,purpose,'AB-00123');
    assert.ok(near.hint.textContent&&!near.hint.hidden);
  }
  assert.equal(h.commits.length,2);
  const tickets=h.state().receivables[0].receivableCheques;
  assert.deepEqual(tickets.map(t=>t.number),['AB00123',baseline?'AB００１２３':'AB-00123']);
  assert.deepEqual(tally(h),[0,0,20000,0]);
  for(const t of tickets){
    const u=screen(h);u.open(t.id);u.action('Clear');await u.fill('Clear',{fee:'0'}).submit();
  }
  assert.deepEqual(tally(h),purpose==='retention'?[0,800,20800,2]:[800,0,20800,2]);
  assert.deepEqual(tally(await boot(h.state())),tally(h));
}
async function staleDetail(purpose){
  const initial=await boot(seed()),t=await save(initial,spec(purpose));
  for(const kind of ['Clear','Cancel','Edit'])for(const event of [false,true]){
    const h=await boot(initial.state()),u=screen(h);
    u.open(t.id);const old=u.html();assert.ok(old.includes(issuer));
    await save(h,{...spec(purpose,other),drawer:'SYN-OTHER'},t.id);
    const before=h.state();
    if(event)u.update();
    u.click(kind);
    if(baseline){
      assert.ok(u.html().includes('id="cheque'+kind+'Form"'));
      if(kind==='Edit')continue;
      assert.ok(!u.html().includes(other));
      await u.fill(kind).submit();
      assert.equal(h.commits.length,2);
      assert.equal(h.state().receivables[0].receivableCheques[0].status,kind==='Clear'?'cleared':'cancelled');
    }else{
      assert.equal(u.html(),old);assert.match(u.feedback(),/已變動/);
      assert.deepEqual(h.state(),before);assert.equal(h.commits.length,1);
      u.open(t.id);assert.ok(u.html().includes(other));u.action(kind);
    }
    assert.deepEqual(h.prohibited,[]);
  }
}
async function inconsistent(purpose){
  const h=await boot(seed()),t=await save(h,spec(purpose)),u=screen(h);
  u.open(t.id);u.action('Clear');await u.fill('Clear').submit();
  assert.match(u.html(),/已於 2026-12-03 確認入帳 \$385/);
  for(const defect of ['missing-bank','wrong-bank-amount','wrong-receipt-number','reset-pending']){
    const bad=h.state();
    if(defect==='missing-bank')bad.bankTransactions=[];
    else if(defect==='wrong-bank-amount')bad.bankTransactions[0].amount=100;
    else if(defect==='reset-pending')bad.receivables[0].receivableCheques[0].status='pending';
    else bad[purpose==='retention'?'retentionReceipts':'receipts'][0].chequeNumber='OTHER';
    const x=await boot(bad),p=screen(x);p.open(t.id);
    if(baseline){
      if(defect==='reset-pending')assert.match(p.html(),/id="chequeEdit"/);
      else assert.match(p.html(),/已於 2026-12-03 確認入帳 \$385/);
    }else{
      assert.match(p.html(),/data-cheque-review/);
      assert.doesNotMatch(p.html(),/cheque-success|id="cheque(?:Edit|Cancel|Clear)"/);
      p.manager();
      assert.match(p.html(),/待核對 1 張/);
      const count=defect==='reset-pending'?1:0;
      assert.ok(p.html().includes('待兌現 <b>'+count+' 張'));
      assert.ok(p.html().includes('票面合計 <b>$'+count*400+'</b>'));
    }
    assert.deepEqual(x.state(),bad);assert.equal(x.commits.length,0);assert.deepEqual(x.prohibited,[]);
  }
}
(async()=>{
  for(const purpose of ['current','retention']){
    await standard(purpose);await width(purpose);await sameNo(purpose);
    await staleDetail(purpose);await inconsistent(purpose);
  }
  console.log(baseline?'BASELINE full-width duplicate entry, indistinguishable confirmations, stale detail, inconsistent clearance':
    'PASS both purposes: actual registration forms, width guard, optional hint, distinct issuers, stale detail and inconsistent records');
})().catch(error=>{console.error(error);process.exitCode=1});
