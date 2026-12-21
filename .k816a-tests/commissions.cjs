'use strict';
// Synthetic UI only. The VM exposes private renderers without changing the shipped module.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../assets/js/commissions.js'), 'utf8')
  .replace(/window\.KusheCommissions\s*=\s*\{/, 'window.KusheCommissions = { filters, workforceSnapshot, workforceKpis, commissionSection, summarySection, renderProjectCommissionSettlementDrawer,');

const state = {employees:[{id:'e'}], projects:[{id:'p'}], banks:[], payroll:[], attendance:[], dailyLogs:[]};
state.commissions = ['a','b','c','d'].map((id,i)=>({
  id, employee:'e', project:'p', date:id==='b'?'2026-11-11':'2026-12-11', status:'已列入薪資',
  commission:[1500,2000,500,100][i], untaxedAmount:10000, rate:[15,20,5,1][i], sourceNo:i<2?'duplicate':'normal'
}));
const before = JSON.stringify(state);
let allocations = state.commissions.map((row,i)=>({
  commissionId:row.id, allocationKey:row.id+'.key', house:i===3?'B':'<A>', date:row.date,
  amount:row.commission, untaxedAmount:row.untaxedAmount, sourceConflict:i<2, unlocked:i>=2, settled:i===1
}));
let reviews = allocations.slice(0,2).map(({commissionId})=>({commissionId}));
let kpi, selected, selectAll, toggle;
const store = {
  getState:()=>state, masterOptions:key=>state[key], commissionSourceReviews:()=>reviews,
  commissionBillingLink:()=>({kind:'linked',billing:{id:'source'}}), grossFromUntaxed:n=>n, payrollHistoryLock:()=>({locked:false}),
  monthlyPayrollGroups:()=>[{employeeId:'e',month:'2026-12',commissionReviews:reviews,paid:100,total:2100,outstanding:2000}],
  projectCommissionSettlementPreview(employee, project, keys) {
    selected = Array.from(keys);
    const payable = allocations.filter(r=>r.unlocked && (!keys.length || keys.includes(r.allocationKey)));
    return {availableAllocations:allocations, allowed:!!payable.length, total:payable.reduce((sum,r)=>sum+r.amount,0), blockers:[]};
  }
};
const window = {KuSheERPStore:store, addEventListener(){}, KusheKpi:{register:(_,api)=>{kpi=api}}};
const selector = {addEventListener(){}};
const checkbox = {dataset:{settlementHouse:'<A>'}, checked:false, addEventListener:(_,fn)=>{toggle=fn}};
const form = {elements:{employeeId:selector,projectId:selector}, addEventListener(){},
  querySelectorAll:key=>key==='[data-settlement-house]'?[checkbox]:[],
  querySelector:key=>key==='[data-settlement-select-all]'?{addEventListener:(_,fn)=>{selectAll=fn}}:null};
const layer = {dataset:{}, classList:{add(){}}, querySelector:()=>form};
vm.runInNewContext(source, {window, document:{querySelector:()=>layer}, requestAnimationFrame:fn=>fn()}, {timeout:2000});
const ui = window.KusheCommissions;
ui.filters.month = '2026-12';
const view = ui.workforceSnapshot(), table = ui.commissionSection(state,view.rows);
assert.equal(view.rows.length,3);
assert.equal(view.totalCommission,null);
assert.equal((table.match(/data-source-conflict="true"/g)||[]).length,2); // One row, desktop + mobile
assert.match(table,/同來源抽成重複，待核對/);
assert.match(table,/1,500/);
assert.match(ui.summarySection(state,[],view.rows),/有付款紀錄，待核對/);
assert.equal((ui.workforceKpis(view).match(/<strong>待核對/g)||[]).length,2);
assert.match(kpi.read('commission').rows.find(r=>r.id==='a').cells[4],/待核對/);
assert.equal(kpi.read('unpaid').rows[0].cells[2],'待核對');

ui.renderProjectCommissionSettlementDrawer('e','p');
assert.deepEqual(selected.sort(),['c.key','d.key']);
assert.match(layer.innerHTML,/data-settlement-conflicts/);
assert.match(layer.innerHTML,/已發/);
assert.match(layer.innerHTML,/暫停發放/);
assert.match(layer.innerHTML,/&lt;A&gt;/);
assert.doesNotMatch(layer.innerHTML,/<A>/);
toggle();
assert.deepEqual(selected,['d.key']);
checkbox.checked = true;
toggle();
assert.deepEqual(selected.sort(),['c.key','d.key']);
checkbox.checked = false;
toggle();
selectAll();
assert.deepEqual(selected.sort(),['c.key','d.key']);
allocations = allocations.slice(0,2);
ui.renderProjectCommissionSettlementDrawer('e','p');
assert.deepEqual(selected,[]);
assert.match(layer.innerHTML,/type="submit" disabled/);

ui.filters.month = '2026-11';
assert.match(ui.commissionSection(state,ui.workforceSnapshot().rows),/>已發</);
ui.filters.month = '2026-12';
ui.filters.query = 'normal';
assert.equal(ui.workforceSnapshot().totalCommission,600);
reviews = [];
ui.filters.query = '';
assert.equal(ui.workforceSnapshot().totalCommission,2100);
assert.doesNotMatch(ui.workforceKpis(ui.workforceSnapshot()),/待核對/);
assert.equal(JSON.stringify(state),before);
console.log('PASS K81.6A commission views, mixed-house selection, stale selections and retained evidence');
