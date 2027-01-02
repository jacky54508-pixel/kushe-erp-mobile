'use strict';
// Run from the reviewed parent with --baseline to reproduce the old drill-down.
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,boot,seed,unchanged}=require(process.cwd()+'/.k817t-tests/fixture.cjs');
const dec='2026-12',jan='2027-01';
let now=Date.parse('2026-12-31T15:59:59Z');
class Clock extends Date {
  constructor(...args){super(...(args.length?args:[now]))}
  static now(){return now}
}
function example(){
  const s=seed();
  s.projects.push({...s.projects[0],id:'SYN-OTHER',name:'合成乙案'});
  s.employees.push({id:'SYN-EMP',name:'合成乙員'});
  s.materialUsages=[
    ['D1',dec+'-31',300,0],['D2',dec+'-30',50,1],
    ['J1',jan+'-01',400,0],['J2',jan+'-32',75,1]
  ].map(([id,date,amount,i])=>({id,date,amount,quantity:1,unitPrice:amount,
    employee:s.employees[i].id,project:s.projects[i].id,material:s.materials[i].id,note:i?'乙組':'甲組'}));
  return s;
}
function ui(h){
  const nodes={},providers={},routes=[],card={dataset:{projectHomeKpiAction:'materials'}};
  const qa=k=>k==='[data-project-home-kpi-action]'?[card]:[];
  const q=k=>nodes[k]??={querySelector:q,querySelectorAll:qa,addEventListener(){},classList:{add(){}},closest(){return null},
    dataset:{},children:[],insertAdjacentHTML(where,html){this.innerHTML+=html}};
  const document={querySelector:q,querySelectorAll:qa,addEventListener(){}};
  const store={load:async()=>{}};
  for(const key of ['getState','num','masterOptions','inventoryReceiptPayablePreview','businessDate','materialLineAmount',
    'materialInventorySummary','materialPaymentIssue','subcontractPaymentIssue','commissionSourceReviews',
    'dailyAttendanceReviews','monthlyPayrollGroups','billingFinancialState','receivableFinancialState','invoiceRows',
    'invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductions','customerDisplayName','unbilledWork',
    'dailyWorkAmount','receiptCashAmount','receiptSettlementAmount','receiptDeductions'])
    store[key]=(...args)=>h.call(key,...args);
  const window={KuSheERPStore:store,addEventListener(){},KusheAuthGate:{canView:()=>true},KushePaymentCalendar:{mount(){}},
    KusheSearchInput:{bind(input,commit){input.commit=commit},cancelWithin(){}},
    KusheKpi:{attrs:()=>'',register:(k,v)=>providers[k]=v},
    KushePhase1:{navigate(route,options){
      routes.push([route,options?.usageMonth]);
      window.KusheProjects.deactivate();
      window.KusheMaterials.activate(options);
    }}};
  const ctx=vm.createContext({window,document,Date:Clock,clearTimeout,requestAnimationFrame:()=>1});
  for(const file of ['dashboard','projects','materials'])
    vm.runInContext(fs.readFileSync('assets/js/'+file+'.js','utf8'),ctx,{filename:file,timeout:3000});
  return {q,card,providers,routes,...window};
}
async function run(){
  const s=example(),h=await boot(s);
  await unchanged(h,async()=>{
    const {q,card,providers,routes,KusheProjects:projects,KusheMaterials:materials}=ui(h);
    async function verify(month,amount,ids){
      await materials.render();
      const html=q('#materialsApp').innerHTML;
      assert.equal(html.match(/id="materialUsageMonth"[^>]*value="([^"]*)"/)[1],month);
      assert.equal(html.match(/材料金額<\/span><strong>([^<]+)/)[1],amount);
      const filters=html.split('class="material-usage-filters"')[1].split('</button>')[0];
      const selected=Array.from(filters.matchAll(/<option value="([^"]+)" selected/g),m=>m[1]);
      const {employee,project,material}=s.materialUsages[0];
      assert.deepEqual(selected,ids.length===1?[employee,project,material]:[]);
      assert.equal(filters.match(/id="materialUsageQuery"[^>]*value="([^"]*)"/)[1],ids.length===1?'甲組':'');
      const rows=providers.materials.read('amount').rows;
      assert.deepEqual(Array.from(rows,r=>r.id).sort(),ids);
      for(const {id,cells} of rows){
        const src=s.materialUsages.find(row=>row.id===id);
        assert.equal(cells[0],src.date);
        assert.equal(cells[6],'$'+src.amount);
      }
      assert.equal(html.includes('data-date-review="material"'),ids.includes('J2'));
    }
    async function narrow(month){
      const first=s.materialUsages[0];
      for(const [key,value] of Object.entries({Month:month,Employee:first.employee,Project:first.project,Material:first.material})){
        const field=q('#materialUsage'+key);
        field.value=value; field.onchange();
      }
      q('#materialUsageQuery').commit('甲組');
      await materials.render();
      materials.deactivate(); materials.activate(); // Ordinary menu preserves all filters.
      await verify(month,month===dec?'$300':'$400',[month===dec?'D1':'J1']);
    }
    async function open(month,amount,key){
      materials.deactivate(); await projects.activate();
      const html=q('#projectsApp').innerHTML;
      assert.match(html,/data-project-home-kpi-action="materials"/);
      assert.equal(html.match(/本月材料成本<\/span><strong>([^<]+)/)[1],amount);
      if(!key)now+=2000; // The displayed December card survives midnight in Taipei.
      let prevented=false;
      if(key)card.onkeydown({key,preventDefault(){prevented=true}});
      else card.onclick();
      assert.equal(prevented,key===' ');
      assert.deepEqual(routes.splice(0),[['materials',baseline?undefined:month]]);
    }
    await open(dec,'$350');
    await verify(...(baseline?['','$825',['D1','D2','J1','J2']]:[dec,'$350',['D1','D2']]));
    for(const month of [dec,jan]){
      await narrow(month);
      await open(jan,'$475',month===dec?'Enter':' ');
      if(!baseline)await verify(jan,'$475',['J1','J2']);
      else await verify(month,month===dec?'$300':'$400',[month===dec?'D1':'J1']);
    }
  });
  console.log('PASS',baseline?'reproduced all-month and stale-filter mismatches':'Taipei card month, usage filters, details, date warning, no writes');
}
run().catch(error=>{console.error(error);process.exitCode=1});
