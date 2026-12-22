'use strict';
// Use the Store's decimal calculator and the shipped views, without loading storage or auth.
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const projects=[{id:'A',name:'同名'},{id:'B',name:'同名'},{id:'C',name:'唯一'}];
const data={projects,employees:[],vendors:[],materials:[{id:'M',name:'測試材料',unitPrice:999}],materialUsages:[
  {id:'legacy',projectId:'A',projectName:'同名',quantity:2.01,unitPrice:50},
  {id:'saved',project:'A',quantity:2,unitPrice:90,amount:17},
  {id:'free',project:'B',amount:0,quantity:3,unitPrice:10},
  {id:'unique',projectName:'唯一',amount:' ',quantity:3,unitPrice:10},
  {id:'unclear',projectName:'同名',amount:60},
  {id:'unknown',date:'2025-10-15',projectId:'A',quantity:3},
  {id:'invalid',date:'2025-10-15',projectId:'A',amount:-1,quantity:3,unitPrice:10}
].map(row=>({material:'M',date:'2026-11-03',...row}))};
const before=structuredClone(data),providers={};
let modal;
const window={addEventListener(){},KusheKpi:{register(key,definition){providers[key]=definition;}}};
const document={addEventListener(){},createElement:()=>({querySelectorAll:()=>[],querySelector:()=>({})}),
  body:{appendChild(node){modal=node;}}};
function load(name){
  const script=fs.readFileSync(__dirname+'/../assets/js/'+name+'.js','utf8')
    .replace('window.KusheMaterials={','window.KusheMaterials={usageSection,usageFilters,openEmployeeAssignment,');
  vm.runInNewContext(script,{window,document},{timeout:3000,filename:name+'.js'});
}
load('erp-store');
const {materialLineAmount,num}=window.KuSheERPStore;
window.KuSheERPStore={getState:()=>data,masterOptions:key=>data[key],num,materialLineAmount};
load('materials');
// Standalone materials previews can load before dashboard.js.
const standalone=providers.materials.read('amount').rows;
assert.equal(standalone.find(r=>r.id==='saved').cells[6],'$17');
assert.equal(standalone.find(r=>r.id==='unknown').cells[6],'待核對');
load('dashboard');
const ui=window.KusheMaterials;
function view(project,total){
  ui.usageFilters.project=project;
  const html=ui.usageSection(data);
  assert.ok(html.includes('<span>材料金額</span><strong>'+total+'</strong>'));
  assert.doesNotMatch(html,/NaN|undefined|Infinity/);
  const rows=providers.materials.read('amount').rows;
  for(const {cells} of rows){
    assert.ok(html.includes('<td class="num"><b>'+cells[6]+'</b></td>'));
    assert.ok(html.includes('<dt>金額</dt><dd>'+cells[6]+'</dd>'));
  }
  return Object.fromEntries(rows.map(r=>[r.id,r.cells[6]]));
}
assert.deepEqual(view('A','待核對'),{legacy:'$101',saved:'$17',unknown:'待核對',invalid:'待核對'});
assert.deepEqual(view('B','$0'),{free:'$0'});
assert.deepEqual(view('C','$30'),{unique:'$30'});
assert.equal(view('','待核對').unclear,'$60');
assert.match(providers.materials.read('amount').rows.find(r=>r.id==='unclear').cells[2],/待核對/);
ui.usageFilters.month='2026-11';
assert.deepEqual(view('A','$118'),{legacy:'$101',saved:'$17'});
assert.equal(view('','$208').unclear,'$60');
ui.openEmployeeAssignment('legacy');
assert.match(modal.innerHTML,/金額<\/span><strong>\$101<\/strong>/);
ui.openEmployeeAssignment('unknown');
assert.match(modal.innerHTML,/金額<\/span><strong>待核對<\/strong>/);
assert.deepEqual(data,before);
console.log('PASS materials ledger, project filters, desktop/mobile totals, KPI and assignment preview');
