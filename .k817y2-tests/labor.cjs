'use strict';
// Use the candidate checkout or run from the reviewed parent with --baseline.
// The real Store runs in memory. The UI only reads its frozen snapshots.
const fs=require('node:fs'), vm=require('node:vm');
const {assert,baseline,boot,seed,unchanged}=require(process.cwd()+'/.k817t-tests/fixture.cjs');
const {source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const now=Date.parse('2027-02-01T08:00:00+08:00');
const clock='globalThis.Date=class extends Date{constructor(...a){super(...(a.length?a:['+now+']))} static now(){return '+now+'}};\n';
const dec='2026-12', jan='2027-01', end=dec+'-31', start=jan+'-01';
const currency=new Intl.NumberFormat('zh-TW',{style:'currency',currency:'TWD',maximumFractionDigits:0});
const money=n=>Number.isFinite(n)?currency.format(n):'待核對';

function example(){
  const s=seed(), employee=s.employees.at(-1).id, project=s.projects[0].id;
  s.billings[0].date=s.receivables[0].date=end;
  s.payroll=[{id:'SYN-DEC',employee,month:dec,total:2000},{id:'SYN-JAN',employee,month:jan,total:300}];
  s.attendance=[{id:'SYN-A',date:end,employee,project,amount:2000,days:1,dailyRate:2000}];
  s.commissions=[{id:'SYN-C',date:start,employee,project,status:'已列入薪資',untaxedAmount:1000,rate:30,commission:300}];
  return s;
}
function link(s,kind,date){
  const row=s[kind][0], id='SYN-LOG-'+kind;
  Object.assign(row,{sourceType:'daily-log',sourceId:id});
  const fields=kind==='attendance' ? {workMode:'daily',workQty:1,workRate:2000} :
    {workMode:'none',performance:1000,rate:30,commission:300};
  s.dailyLogs.push({id,date,employee:row.employee,project:row.project,...fields});
}
function secondWorker(s){
  const employee=s.employees[0].id, project='SYN-SECOND';
  s.projects.push({id:project,name:'合成乙',customer:s.projects[0].customer});
  for (const date of [end,start]){
    s.attendance.push({id:'SYN-ATT-'+date,date,employee,project,amount:600,days:1,dailyRate:600});
    s.payroll.push({id:'SYN-PAY-'+date,month:date.slice(0,7),employee,total:600});
  }
}

function display(h,data){
  const store={getState:()=>data,load:async()=>{}};
  for(const key of ['num','businessDate','commissionSourceReviews','dailyAttendanceReviews',
    'payrollTransferIssue','monthlyPayrollGroups','billingFinancialState','receivableFinancialState','invoiceRows',
    'invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductions','customerDisplayName',
    'unbilledWork','dailyWorkAmount','receiptCashAmount','receiptSettlementAmount','receiptDeductions'])
    store[key]=(...args)=>h.call(key,...args);
  const providers={},input={},host={querySelector:q=>q==='#reportsMonth'?input:null};
  const document={addEventListener(){},querySelector:q=>q==='#reportsApp'?host:{},querySelectorAll:()=>[]};
  const window={KuSheERPStore:store,addEventListener(){},KusheKpi:{attrs:()=>'',register:(k,v)=>providers[k]=v}};
  const context=vm.createContext({window,document});
  vm.runInContext(clock,context);
  for(const file of ['billing-allowance-ui','banks','dashboard','projects','reports']){
    const script=fs.readFileSync('assets/js/'+file+'.js','utf8')
      .replace('window.KusheProjects={','window.KusheProjects={projectMetrics,');
    vm.runInContext(script,context,{filename:file+'.js',timeout:3000});
  }
  return {host,input,providers,...window};
}

let cases=0;
async function check(label,edit,{labor=2300,wages=[2000,300],payment=false,other=false,misplaced=false}={}){
  const s=example();
  edit(s);
  if(other) secondWorker(s);
  const h=await boot(s,clock+source);
  await unchanged(h,async()=>{
    const data=h.call('getState'), primary=data.projects[0], employee=data.employees.at(-1);
    for (const rows of [data.attendance,data.commissions,data.dailyLogs,data.payroll])
      assert.ok(Object.isFrozen(data)&&Object.isFrozen(rows)&&rows.every(Object.isFrozen));
    const {host,input,providers,KusheDashboard:home,KusheReports:reports,KusheProjects:projects}=display(h,data);
    const p=projects.projectMetrics(primary), profit=20000-labor, margin=profit/20000*100;
    const expected=[labor,labor,profit,margin];
    assert.deepEqual([p.laborCost,p.totalCost,p.profit,p.margin],expected,label);
    await reports.activate();
    for (const [i,month] of [dec,jan].entries()){
      const tag=label+' '+month, wage=wages[i], paid=payment&&month===dec?2000:0;
      const total=misplaced&&i===1?NaN:wage+(other?600:0), outstanding=total-paid;
      const snap=home.readSnapshot(month);
      assert.equal(snap.verifiedRevenue,month===dec?20000:0,tag);
      assert.equal(snap.payrollTotal,total,tag);
      assert.equal(snap.payrollOpen,outstanding,tag);
      if(Number.isFinite(total)) assert.equal(snap.payrollPaid,paid,tag);
      assert.equal(snap.cash,payment&&month===jan?-2000:0,tag);
      for (const list of [snap.projects,snap.reportProjects]){
        const row=list.find(r=>r.id===primary.id);
        assert.deepEqual([row.labor,row.totalCost,row.profit,row.margin],expected,tag);
        if(other) assert.equal(list.find(r=>r.id==='SYN-SECOND').profit,-1200,tag);
      }
      assert.equal(snap.profitTotals.profit,misplaced?NaN:profit-(other?1200:0),tag);
      if (misplaced) {
        assert.equal(snap.reportProjects.find(p=>p.id==='SYN-OTHER').profit,NaN,tag);
        assert.equal(snap.payrollRows.find(r=>r.employeeId===employee.id).laborPending,undefined,tag);
      }
      input.onchange({target:{value:month}});
      const html=host.innerHTML;
      if (!baseline) {
        assert.equal(html.includes('data-labor-review'),Number.isNaN(labor)||misplaced,tag+' labor alert');
        assert.equal(html.includes('data-payroll-review'),Number.isNaN(total),tag+' payroll alert');
        assert.doesNotMatch(html,/NaN|Infinity|undefined/,tag);
      }
      for (const action of ['payroll','unpaid']){
        const card=html.split('data-kpi="reports.'+action+'"')[1].match(/<strong[^>]*>([^<]+)<\/strong>/)[1];
        assert.equal(card,money(action==='payroll'?total:outstanding),tag);
        const rows=providers.reports.read(action).rows;
        if(other){
          const peer=rows.find(r=>r.cells[1]===data.employees[0].name);
          assert.ok(peer,tag);
          assert.deepEqual(Array.from(peer.cells).slice(2,5),[money(600),money(0),money(600)],tag);
        }
        const matches=rows.filter(r=>r.cells[1]===employee.name);
        const omitted=(action==='unpaid'&&wage===paid)||((baseline||wage===0)&&!data.payroll.some(r=>r.month===month&&r.employee===employee.id));
        assert.equal(matches.length,omitted?0:1,tag+' '+action+' source');
        if(!omitted){
          const cells=matches[0].cells;
          assert.equal(cells[0],month,tag);
          assert.equal(cells[2],money(wage),tag);
          if(Number.isFinite(wage)) assert.equal(cells[3],money(paid),tag);
          assert.equal(cells[4],money(wage-paid),tag);
        }
      }
      const first=html.split('<tbody>')[1].split('</tr>')[0];
      const cells=Array.from(first.matchAll(/<td[^>]*>(.*?)<\/td>/gs),m=>m[1].replace(/<[^>]+>/g,''));
      assert.deepEqual([cells[3],cells[6],cells[7]],expected.slice(0,3).map(money),tag);
      if(!Number.isFinite(labor)) assert.equal(cells[8],'待核對',tag);
    }
    assert.equal(h.call('getState'),data);
    assert.equal(h.commits.length,0);
  });
  cases++;
}

async function run(){
  const disputed={labor:NaN,wages:[NaN,NaN]};
  await check('standalone sources',()=>{});
  await check('matching daily sources',s=>{link(s,'attendance',end);link(s,'commissions',start)});
  await check('fuel belongs to payroll',s=>{s.attendance[0].fuel=150;s.payroll[0].total=2150},{wages:[2150,300]});
  await check('unreleased commission',s=>{s.commissions[0].status='未列入薪資';s.payroll.pop()},{wages:[2000,0]});
  await check('zero amounts',s=>{s.attendance[0].amount=0;s.commissions[0].commission=0},{labor:0,wages:[0,0]});
  await check('December salary paid in January',s=>{
    const bank=s.banks[0],pay=s.payroll[0];
    s.bankTransactions.push({id:'SYN-TX',sourceType:'payroll',sourceId:pay.id,employee:pay.employee,
      month:dec,date:start,amount:2000,direction:'out',type:'支出',bankId:bank.id});
    Object.assign(pay,{payDate:start,paymentTransactionId:'SYN-TX',bankId:bank.id});
    bank.expense=2000;bank.balance-=2000;
  },{payment:true});
  await check('missing summaries',s=>s.payroll=[],{wages:baseline?[0,0]:[NaN,NaN]});
  await check('missing January only',s=>s.payroll.pop(),{wages:baseline?[2000,0]:[2000,NaN]});
  await check('missing costs',s=>{delete s.attendance[0].amount;delete s.commissions[0].commission},
    baseline?{labor:0,wages:[0,0]}:disputed);
  await check('attendance crosses year',s=>{
    link(s,'attendance',end);s.attendance[0].date=start;
  },baseline?{wages:[2000,2300]}:disputed);
  await check('commission crosses year',s=>link(s,'commissions',end),baseline?{}:disputed);
  await check('duplicate attendance',s=>{
    link(s,'attendance',end);s.attendance.push({...s.attendance[0],id:'SYN-COPY',date:start});
  },disputed);
  for(const kind of ['attendance','commissions']){
    const attendance=kind==='attendance';
    await check(kind+' isolation',s=>link(s,kind,attendance?start:end),{other:true,...(baseline?{}:disputed)});
    await check(kind+' missing amount',s=>delete s[kind][0][attendance?'amount':'commission'],
      {labor:baseline?(attendance?300:2000):NaN,wages:attendance?[baseline?0:NaN,300]:[2000,baseline?0:NaN]});
  }
  if (!baseline) {
    const december={labor:NaN,wages:[NaN,300]}, january={labor:NaN,wages:[2000,NaN]};
    await check('same-month different day',s=>link(s,'attendance','2026-12-30'),december);
    await check('lost wage rate on log',s=>{
      link(s,'attendance',end); delete s.dailyLogs[0].workRate;
    },december);
    await check('lost commission on log',s=>{
      link(s,'commissions',start); delete s.dailyLogs[0].commission;
    },january);
    await check('wrong wage amount',s=>{link(s,'attendance',end);s.attendance[0].amount=1800},december);
    await check('wrong commission amount',s=>{link(s,'commissions',start);s.commissions[0].commission=600},january);
    await check('null commission',s=>s.commissions[0].commission=null,january);
    await check('blank wages',s=>s.attendance[0].amount=' ',december);
    await check('negative wages',s=>s.attendance[0].amount=-20,december);
    await check('broken source',s=>Object.assign(s.attendance[0],{sourceType:'daily-log',sourceId:'UNKNOWN'}),december);
    await check('duplicate row ID',s=>s.attendance.push({...s.attendance[0]}),december);
    await check('duplicate original ID',s=>{
      link(s,'attendance',end);s.dailyLogs.push({...s.dailyLogs[0]});
    },december);
    await check('same day distinct entries',s=>s.attendance.push({...s.attendance[0],id:'SYN-A2'}),
      {labor:4300,wages:[4000,300]});
    await check('legacy payroll name',s=>{
      delete s.payroll[0].employee;
      s.payroll[0].employeeName=s.employees.at(-1).name;
    });
    await check('extra claim not a second wage',s=>{
      const row=s.commissions[0];
      Object.assign(row,{sourceType:'billing',sourceId:s.billings[0].id,billingId:s.billings[0].id});
      s.commissions.push({...row,id:'SYN-PENDING',date:end,status:'未列入薪資'});
    },{labor:NaN});
    await check('work without fixed project',s=>{
      link(s,'attendance',end);
      for(const row of [s.dailyLogs[0],s.attendance[0]])
        Object.assign(row,{project:'',projectName:'無固定案場／純點工',workOnly:true});
    },{labor:300});
    await check('work and commission share log',s=>{
      link(s,'attendance',end);
      Object.assign(s.dailyLogs[0],{performance:1000,rate:30,commission:300});
      Object.assign(s.commissions[0],{sourceType:'daily-log',sourceId:s.dailyLogs[0].id,date:end});
      s.payroll.pop();
    },{wages:[2300,0]});
    await check('two workers, one omitted summary',s=>s.payroll.pop(),{wages:[2000,NaN],other:true});
    await check('original remains payable with another worker copy',s=>{
      link(s,'attendance',end);
      const employee=s.employees[0].id;
      s.attendance.push({...s.attendance[0],id:'SYN-COPY',employee,date:start,project:'SYN-OTHER'});
      s.projects.push({id:'SYN-OTHER',name:'合成丙',customer:s.projects[0].customer});
      s.payroll.push({employee,month:jan,id:'SYN-OTHER-MONTH',total:2000});
    },{misplaced:true});
  }
  await check('clean again',()=>{},{other:true});
  console.log(baseline?'BASELINE reproduced labor and payroll discrepancies':'PASS labor, payroll, employee details, project profit and cross-year payments',cases,'frozen cases');
}
run().catch(error=>{console.error(error);process.exitCode=1});
