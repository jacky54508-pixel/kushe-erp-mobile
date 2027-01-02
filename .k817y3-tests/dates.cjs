'use strict';
// Exercise the production read models against a synthetic, in-memory ledger.
// --baseline runs this same file with the reviewed parent as working directory.
const fs=require('node:fs'),vm=require('node:vm');
const {assert,baseline,boot,seed,unchanged}=require(process.cwd()+'/.k817t-tests/fixture.cjs');
const {vendor,source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const dec='2026-12',jan='2027-01',end=dec+'-31',start=jan+'-01';
const fixed=Date.parse('2027-02-01T00:00:00Z');
const clock='globalThis.Date=class extends Date{constructor(...a){super(...(a.length?a:['+fixed+']))} static now(){return '+fixed+'}};\n';

async function example(){
  const s=seed(), employee=s.employees[0].id, project=s.projects[0].id;
  s.settings.defaultTax=5;
  s.billings[0].date=s.receivables[0].date=end;
  s.payroll=[{id:'P1',employee,month:dec,total:2000},{id:'P2',employee,month:jan,total:300}];
  s.attendance=[{id:'SYN-A',employee,project,date:end,days:1,dailyRate:2000,amount:2000}];
  s.commissions=[{id:'SYN-C',employee,project,date:start,commission:300,rate:30,untaxedAmount:1000,status:'已列入薪資'}];
  s.materialUsages=[{id:'SYN-M',date:start,amount:350,project},{id:'SYN-N',date:start,amount:400,project}];
  const h=await boot(s,clock+source);
  const ap=await h.call('savePayable',{vendorId:vendor,date:end,amount:1050,category:'材料採購',item:'合成',projectId:project});
  await h.call('saveInvoice',{invoiceType:'input',sourceId:ap.id,taxMode:'含稅',amount:1050,
    invoiceDate:start,invoiceNumber:'ZZ00000001',status:'issued'});
  assert.deepEqual(h.prohibited,[]);
  const data=h.state();
  data.invoices.push({id:'SYN-OUT',invoiceType:'output',invoiceDate:end,date:end,status:'issued',
    invoiceNumber:'ZZ00000002',netAmount:20000,taxAmount:1000,grossAmount:21000});
  return data;
}
function ui(h){
  const nodes={},providers={};
  const store={load:async()=>{}};
  for(const key of ['getState','num','businessDate','masterOptions','materialInventorySummary','materialLineAmount','commissionSourceReviews',
    'dailyAttendanceReviews','payrollTransferIssue','monthlyPayrollGroups','billingFinancialState','receivableFinancialState',
    'invoiceRows','invoiceAllowanceRows','allowanceAccountingRows','projectCustomerDeductions','customerDisplayName',
    'unbilledWork','dailyWorkAmount','receiptCashAmount','receiptSettlementAmount','receiptDeductions'])
    store[key]=(...args)=>h.call(key,...args);
  const q=k=>nodes[k]??={querySelector:q,querySelectorAll:()=>[],addEventListener(){},dataset:{},insertAdjacentHTML(where,html){this.innerHTML+=html}};
  const document={querySelector:q,querySelectorAll:()=>[],addEventListener(){}};
  const gate={canView:()=>true};
  const window={KuSheERPStore:store,KusheAuthGate:gate,addEventListener(){},KusheKpi:{
    attrs:k=>' data-kpi="'+k+'"',register:(k,v)=>providers[k]=v,
    model:(key,options)=>{const [module,kpi]=key.split('.');return providers[module].read(kpi,options)}
  }};
  const ctx=vm.createContext({window,document,clearTimeout});
  vm.runInContext(clock,ctx);
  for(const file of ['banks','dashboard','materials','invoices','reports'])
    vm.runInContext(fs.readFileSync('assets/js/'+file+'.js','utf8'),ctx,{filename:file,timeout:3000});
  return {q,providers,gate,...window};
}
function panel(html,kind){
  return html.split('<details data-date-review="'+kind+'">')[1]?.split('</details>')[0]||'';
}
const num=s=>Number(s.replace(/[^0-9-]/g,''));
const card=(html,key)=>num(html.split('data-kpi="'+key+'"')[1].match(/<strong>(.*?)<\/strong>/)[1]);
let count=0;
async function check(label,data,work){
  const h=await boot(data,clock+source);
  await unchanged(h,async()=>{
    const v=ui(h);
    assert.ok(Object.isFrozen(h.call('getState')));
    await v.KusheReports.activate();
    await v.KusheInvoices.activate();
    v.KusheMaterials.activate(); await v.KusheMaterials.render();
    async function select(month){
      const {q}=v;
      for(const id of ['reportsMonth','invoiceMonth'])q('#'+id).onchange({target:{value:month}});
      const picker=q('#materialUsageMonth');
      picker.value=month; picker.onchange(); await v.KusheMaterials.render();
      return ['reports','invoices','materials'].map(k=>q('#'+k+'App').innerHTML);
    }
    await work(v,select);
  });
  count++;
  console.log('PASS',label);
}
async function run(){
  const s=await example(),broken=structuredClone(s);
  broken.attendance[0].date=dec+'-32';
  broken.commissions[0].date=jan+'-00';
  broken.materialUsages[0].date=jan+'-32';
  for(const row of broken.invoices)row.invoiceDate=row.date=row.invoiceType==='input'?jan+'-32':dec+'-32';
  for(const [tag,data] of [['clean',s],['impossible days',broken]]){
    await check(tag,data,async(v,select)=>{
      for(const month of [dec,jan]){
        const first=month===dec, warn=!baseline&&data===broken;
        const [report,invoice,materials]=await select(month);
        const snap=v.KusheDashboard.readSnapshot(month);
        assert.equal(snap.payrollTotal,first?2000:300);
        assert.equal(snap.reportProjects[0].totalCost,3050);
        assert.equal(snap.reportProjects[0].profit,16950);
        assert.equal(card(materials,'materials.amount'),first?0:750);
        assert.equal(card(report,'reports.payroll'),first?2000:300);
        assert.equal(Boolean(panel(report,'payroll')),warn);
        assert.equal(panel(report,'material'),panel(materials,'material'));
        assert.equal(Boolean(panel(report,'material')),warn&&!first);
        assert.equal(Boolean(panel(report,'invoice')),warn);
        assert.equal(panel(report,'invoice'),panel(invoice,'invoice'));
        if(warn){
          assert.ok(panel(report,'payroll').includes(first?'$2,000':'$300'));
          assert.ok(panel(report,'invoice').includes(first?'ZZ00000002':'ZZ00000001'));
          if(!first)assert.match(panel(materials,'material'),/\$350/);
        }
        for(const [name,page] of [['reports',report],['invoices',invoice]]){
          for(const [key,tax] of [['output-tax',first?1000:0],['input-tax',first?0:50]]){
            assert.equal(card(page,name+'.'+key),tax);
            const drawer=v.providers[name].read(key);
            assert.equal(drawer.rows.reduce((n,r)=>n+num(r.cells.at(-2)),0),tax);
            if(tax&&warn)assert.match(drawer.rows[0].cells.at(-4),/開票日待核對/);
          }
        }
      }
    });
  }
  if(baseline)return;
  await check('calendar boundaries, unknown month, escaping, permissions',s,async v=>{
    const notice=v.KusheProjectFinance.dateNotice;
    const material=(date,amount=5)=>({materialUsages:[{id:'<b>合成</b>',date,amount}]});
    for(const date of [end,start,'2028-02-29','2000-02-29','2026-04-30']){
      assert.equal(notice('material',material(date)),''); count++;
    }
    for(const date of ['2027-02-29','2100-02-29','2026-04-31',jan+'-00',jan+'-32',jan,start+' ',start+'T00:00:00Z',[start]]){
      const item=notice('material',material(date),String(date).slice(0,7));
      assert.match(item,/原篩選月份/);
      assert.equal(notice('material',material(date),'2028-03'),''); count++;
    }
    for(const date of [undefined,null,'','  ','2027/01/02','2027-00-01','2026-13-01',' '+start,20270101,'<em>合成</em>']){
      for(const month of [dec,jan]){
        const item=notice('material',material(date,0),month);
        assert.match(item,/無法確認月份/);
        assert.match(item,/\$0/);
        assert.doesNotMatch(item,/<b>|<em>/);
      }
      count++;
    }
    const labor={attendance:[{id:'A',date:'',amount:0,fuel:150}],commissions:[{id:'C',date:'',commission:120}]};
    assert.match(notice('workforce',labor),/未列薪/);
    assert.doesNotMatch(notice('payroll',labor),/\$120/);
    assert.match(notice('payroll',labor),/油費 \$150/);
    v.gate.canView=()=>false;
    for(const [kind,data] of [['material',material('2027/01/02')],['payroll',labor]]){
      assert.match(notice(kind,data),/待核對/);
      assert.doesNotMatch(notice(kind,data),/<li>|\$|合成/);
    }
  });
  for(const valid of [false,true]){
    const copy=structuredClone(s);
    copy.invoices=copy.invoices.filter(r=>r.invoiceType==='input');
    Object.assign(copy.billings[0],{invoiceStatus:'invoiced',invoiceNo:'ZZ00000003',invoiceDate:valid?start:''});
    await check('projected sales invoice '+(valid?'with a real issue day':'using the bill date'),copy,async(v,select)=>{
      const row=v.KusheInvoices.reviewedRows().find(r=>r.invoiceNumber==='ZZ00000003');
      assert.ok(row.virtual);
      assert.equal(row.invoiceDate,valid?start:end);
      for(const month of [dec,jan]){
        const [report,invoice]=await select(month);
        const review=panel(invoice,'invoice');
        assert.equal(review,panel(report,'invoice'));
        assert.equal(review.includes('ZZ00000003'),!valid&&month===dec);
      }
    });
  }
  await check('material filter and detail',broken,async(v,select)=>{
    const current=structuredClone(broken.materialUsages[0]);
    const filtered=key=>{
      const n=v.q('#materialUsageProject');
      n.value=key;
      n.onchange();
    };
    filtered('not-this-project');
    let page=(await select(jan))[2];
    assert.equal(panel(page,'material'),'');
    assert.equal(card(page,'materials.amount'),0);
    filtered(current.project);
    page=(await select(jan))[2];
    assert.match(panel(page,'material'),/SYN-M/);
    assert.equal(card(page,'materials.amount'),750);
    assert.equal(v.providers.materials.read('amount').rows.length,2);
  });
  for(const [label,change,months] of [
    ['legacy date',r=>{delete r.invoiceDate},[]],
    ['conflicting aliases',r=>{r.date=end},[dec,jan]],
    ['payable date fallback',r=>{delete r.invoiceDate;delete r.date},[dec]],
    ['unknown date',r=>{r.invoiceDate=r.date='2027/01/02'},[dec,jan]],
    ['void',r=>{r.invoiceDate=r.date=jan+'-32';r.status='void'},[]],
    ['pending',r=>{r.invoiceDate=r.date=jan+'-32';r.status='pending';r.invoiceNumber=r.number=''},[]]
  ]){
    const copy=structuredClone(s);
    change(copy.invoices.find(r=>r.invoiceType==='input'));
    await check(label,copy,async(v,select)=>{
      for(const month of [dec,jan]){
        const [report,invoice]=await select(month);
        const review=panel(report,'invoice');
        assert.equal(review,panel(invoice,'invoice'));
        assert.equal(Boolean(review),months.includes(month),label+' '+month);
        if(label==='payable date fallback'&&month===dec)assert.match(review,/原發票日期空白.*畫面帶入/);
        if(label==='conflicting aliases')assert.equal(card(report,'reports.input-tax'),month===jan?50:0);
      }
    });
  }
}
run().then(()=>console.log('PASS',baseline?'parent':'candidate',count,'checks')).catch(e=>{console.error(e);process.exitCode=1});
