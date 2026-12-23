'use strict';
// Both modes use the checkout under test and a memory-only synthetic Store.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs'), vm = require('node:vm');
const {boot, newSeed, vendor, otherVendor, record} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');
const source = fs.readFileSync('assets/js/payables.js','utf8');
const seed = newSeed(), project = seed.projects[0].id, second = 'SYN-SAME-NAME';
seed.projects.push({...seed.projects[0],id:second});
const date = '2026-12-02', item = '合成外包', amount = '1500';
const manual = (extra={}) => ({kind:'manual',values:{date,item,amount,category:'外包／協力廠商',
  vendorId:vendor,projectId:project,payeeName:'',...extra}});
const cost = (extra={},costId='') => ({kind:'cost',costId,values:{date,description:item,amount,
  category:'外包',vendor,project,createPayable:true,...extra}});
const standalone = cost({createPayable:false});

function readers(h) {
  const window = {KuSheERPStore:{num:n=>Number(n)||0,
    subcontractPaymentIssue:(data,bill)=>h.call('subcontractPaymentIssue',data,bill)},
    KusheKpi:{register(){}}, addEventListener(){}};
  vm.runInNewContext(source,{window,document:{addEventListener(){}}},{filename:'payables.js',timeout:2000});
  return window.KusheSubcontract;
}

async function baseline() {
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '232dd00877ed9d3d3bd71820aad1901dd79be7412364979cd1064f3466cb89a0');
  const a = await boot(seed), b = await boot(seed);
  await a.call('savePayable',manual().values);
  assert.equal(a.state().payables[0].amount,1500);
  assert.equal(a.state().projectCosts.length,0);
  const costs = () => b.state().projectCosts.reduce((n,c)=>n+c.amount,0);
  await b.call('saveProjectCost',standalone.values);
  assert.equal(costs(),1500);
  const {review} = readers(b);
  for (const request of [manual(),cost(),standalone]) assert.equal(review(b.call('getState'),request).matches.length,0);
  await b.call('saveProjectCost',cost().values);
  assert.equal(costs(),3000);
  assert.deepEqual(b.state().payables.map(p=>p.amount),[1500]);
  const damaged=b.state(), linked=damaged.projectCosts.find(row=>row.createPayable);
  linked.payableId='';
  damaged.payables[0].sourceId='';
  const c=await boot(damaged);
  const edit=cost({amount:'1700'},linked.id);
  assert.equal(review(c.call('getState'),edit).matches.length,0);
  await c.call('saveProjectCost',edit.values,linked.id);
  assert.deepEqual(c.state().payables.map(p=>p.amount).sort(),[1500,1700]);
  assert.deepEqual([...a.prohibited,...b.prohibited,...c.prohibited],[]);
  console.log('Reproduced K81.6H manual AP without cost, duplicate 1500 + 1500, disconnected AP 1500 + 1700');
}

function edits(h,id) {
  const {costEditIssue}=readers(h);
  let count=0;
  function exercise(change, expected, patch={}) {
    const s=h.state(), c=s.projectCosts.find(row=>row.id===id), p=s.payables[0];
    change(c,p,s);
    const req=cost({amount:'1700',...patch},id), before=structuredClone([s,req]);
    const issue=costEditIssue(s,req);
    if(expected)assert.match(issue,expected);
    else assert.equal(issue,'');
    assert.deepEqual([s,req],before);
    count++;
  }
  exercise(()=>{},null);
  exercise(()=>{},null,{vendor:otherVendor});
  exercise(()=>{},null,{createPayable:false});
  for (const damage of [
    (c,p)=>{c.payableId='';p.sourceId='';},
    (c,p,s)=>{s.payables=[];}, c=>{c.payableId='';},
    (c,p)=>{p.sourceId='';}, c=>{c.createPayable=false;},
    (c,p)=>{p.sourceType='manual-payable';},
    (c,p,s)=>{s.payables.push({...p,id:'SECOND'});},
    (c,p,s)=>{s.projectCosts.push({...c,id:'ALSO'});},
    (c,p,s)=>{s.materialUsages=[{payableId:p.id}];}
  ]) exercise(damage,/一一對應/);
  exercise((c,p,s)=>{s.projectCosts.push({...c});},/唯一辨識/);
  exercise((c,p,s)=>{s.projectCosts=[];},/唯一辨識/);
  exercise((c,p)=>{c.payableId='';p.sourceId='';},/一一對應/,{category:'運費',createPayable:false});
  exercise(c=>{c.vendorId=vendor;},/廠商編號/,{vendor:otherVendor});
  exercise((c,p)=>{p.vendorId=vendor;},/廠商編號/,{vendor:otherVendor});
  exercise(c=>{c.projectId=second;},/案場編號/);
  exercise(c=>{c.vendorId=vendor;},null);
  exercise((c,p,s)=>{c.createPayable=false;c.payableId='';s.payables=[];},null);
  console.log('PASS',count,'read-only edit checks covering saved aliases and lost, ambiguous or valid original links');
}

let checks = 0;
function verify(h) {
  const {reviewCosts} = readers(h);
  return (request,status,...expected) => {
    const before=h.state(), commits=h.commits.length, draft=structuredClone(request);
    const read=()=>record(reviewCosts(h.call('getState'),draft));
    const result=read();
    assert.deepEqual(read(),result);
    assert.deepEqual(draft,request);
    assert.deepEqual(h.state(),before);
    assert.equal(h.commits.length,commits);
    assert.deepEqual(h.prohibited,[]);
    assert.equal(result.status,status,JSON.stringify(request));
    assert.deepEqual(result.matches.map(m=>[m.id,m.link]).sort(),expected.sort(),JSON.stringify(request));
    checks++;
  };
}

async function run() {
  if (process.argv.includes('--baseline')) return baseline();
  const h=await boot(seed), check=verify(h);
  check(manual(),'missing');
  check(cost(),'none');
  const a=await h.call('saveProjectCost',standalone.values);
  const single=[a.id,'standalone'];
  for (const req of [manual(),cost(),standalone]) check(req,'similar',single);
  check(cost({},a.id),'none');
  check(manual({projectId:''}),'none');
  check(manual({category:'材料採購'}),'none');
  check(cost({category:'運費'}),'none');
  assert.equal(seed.vendors.find(v=>v.id===vendor).name,seed.vendors.find(v=>v.id===otherVendor).name);
  for (const patch of [{vendorId:otherVendor},{projectId:second},{date:'2026-12-03'},{amount:'1600'}])
    check(manual(patch),'missing');
  for (const patch of [{vendor:otherVendor},{project:second},{date:'2026-12-03'},{amount:'1600'}])
    check(cost(patch),'none');
  const b=await h.call('saveProjectCost',cost().values);
  edits(h,b.id);
  const linked=[b.id,'synced'];
  for (const req of [manual(),cost(),standalone]) check(req,'similar',single,linked);
  check(cost({},a.id),'similar',linked);
  check(cost({createPayable:false},b.id),'similar',single);
  const unknown=await boot(seed);
  const unnamed=await unknown.call('saveProjectCost',{...standalone.values,vendor:''});
  for (const req of [manual(),cost(),standalone]) verify(unknown)(req,'similar',[unnamed.id,'standalone']);
  for (const damage of [
    (c,p,s)=>{s.payables=[];}, (c,p)=>{p.amount=1000;},
    c=>{c.payableId='';}, (c,p)=>{p.sourceId='OTHER';}, c=>{c.createPayable=false;}
  ]) {
    const s=h.state();
    damage(s.projectCosts.find(c=>c.id===b.id),s.payables[0],s);
    const damaged=verify(await boot(s));
    for (const req of [manual(),cost(),standalone]) damaged(req,'similar',single,[b.id,'review']);
  }
  const legacy=unknown.state();
  const row=legacy.projectCosts[0];
  Object.assign(row,{category:'外包／協力廠商',project:'',projectId:project,vendorId:vendor,item});
  const old=verify(await boot(legacy));
  old(manual({item:'另一筆工程'}),'similar',[row.id,'standalone']);
  old(manual({vendorId:otherVendor}),'missing');
  old(cost({category:'協力廠商'},row.id),'none');
  row.vendor=otherVendor;
  verify(await boot(legacy))(manual(),'similar',[row.id,'review']);
  legacy.projectCosts.push({...row,description:'第二筆同編號成本'});
  verify(await boot(legacy))(cost({},row.id),'similar',[row.id,'review'],[row.id,'review']);
  const edited=await boot(seed);
  const entry=await edited.call('saveProjectCost',standalone.values);
  verify(edited)(cost({},entry.id),'none');
  const result=await edited.call('saveProjectCost',cost().values,entry.id);
  const snapshot=edited.state();
  assert.equal(snapshot.projectCosts.length,1);
  assert.equal(snapshot.projectCosts[0].amount,1500);
  assert.deepEqual(snapshot.payables.map(p=>[p.id,p.sourceId,p.amount]),[[result.payableId,entry.id,1500]]);
  assert.deepEqual(snapshot.banks,seed.banks);
  assert.deepEqual(edited.prohibited,[]);
  console.log('PASS',checks,'read-only subcontract cost reviews, separate entry paths, identities, edits and broken links');
}
run().catch(error=>{console.error(error.stack);process.exitCode=1;});
