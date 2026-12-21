'use strict';
// Replay the same two vendors in both orders. Only the VM sees private readers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const baseline = process.argv.includes('--pr195');
const source = fs.readFileSync('assets/js/payables.js', 'utf8').replace('window.KushePayables = {',
  'window.KushePayables = {filters,filteredRows,buildPayablePresentation,buildVendorGroups,monthlyPaidPrincipal,' +
  (baseline ? '' : 'paymentAttribution,paymentReviewMarkup,'));
const date = '2026-11-30', november = '2026-11', december = '2026-12';
function fixture() {
  const vendors = [{id:'A',name:'模擬甲'}, {id:'B',name:'模擬乙'}];
  const payables = vendors.map(v => ({id:'ap'+v.id, payableNo:'N'+v.id, date, vendor:v.id, vendorName:v.name,
    sourceType:'manual-payable', item:'測試'+v.id, amount:1000, paid:400}));
  const payments = vendors.map(v => ({id:'p'+v.id, payableId:'ap'+v.id, date, bankTransactionId:'tA',
    amount:400, fee:15, actualDebit:415, bankId:'bank'}));
  const bankTransactions = [{id:'tA', sourceType:'payable_payment', sourceId:'pA', payableId:'apA',
    direction:'out', date, payableAmount:400, amount:415, bankId:'bank'}];
  return {vendors,payables,payments,bankTransactions,banks:[{id:'bank'}],projects:[],inventoryReceipts:[],
    materialUsages:[],materials:[],invoices:[]};
}
function read(state, month, filter = {}) {
  const before = structuredClone(state);
  let kpi;
  const window = {KuSheERPStore:{num:n => Number(n) || 0, getState:() => state},
    KusheKpi:{register:(_,v) => { kpi = v; }}, addEventListener() {}};
  vm.runInNewContext(source, {window, document:{addEventListener() {}}}, {timeout:2000});
  const ap = window.KushePayables;
  Object.assign(ap.filters, {paymentMonth:month}, filter);
  const models = ap.filteredRows().map(row => ap.buildPayablePresentation(row,state));
  const groups = ap.buildVendorGroups(models,state);
  const result = kpi.read('paid',{month});
  const ids = Array.from(result.rows, row => row.cells[1]).sort();
  const total = ap.monthlyPaidPrincipal(state,month);
  const displayed = Array.from(groups,g => [g.key,g.selectedPaid]).sort();
  if (!Object.keys(filter).length) {
    assert.equal(displayed.reduce((n,g) => n+g[1],0),total);
    assert.equal(result.rows.reduce((n,r) => n+Number(r.cells[4].replace(/\D/g,'')),0),total);
  }
  let pending = [];
  if (!baseline) {
    const ledger = ap.paymentAttribution(state);
    const review = ledger.review.filter(r => r.date.slice(0,7) === month);
    pending = Array.from(review, r => r.number).sort();
    const html = ap.paymentReviewMarkup(review);
    assert.equal(html.includes('付款待核對'),pending.length>0);
    assert.equal(result.scope.includes('待核對'),pending.length>0);
    assert.ok(!html.includes('<img'));
    for (const model of models) assert.ok(model.paymentMonths.includes(month));
  }
  assert.deepEqual(state, before, 'the projection may not mutate its inputs');
  return {ids,total,displayed,pending};
}

if (baseline) {
  const state = fixture();
  assert.deepEqual(read(state,november).ids,['NA']);
  state.payments.reverse();
  assert.deepEqual(read(state,november).ids,['NB']);
  console.log('PR #195 reproduced: reversing payment order moved the same debit from A to B');
} else {
  let count = 0;
  function check(name, edit, ids, pending, month=november, total=400*ids.length) {
    for (const reverse of [false,true]) {
      const s = fixture();
      edit(s,s.bankTransactions[0]);
      if (reverse) {
        s.payments.reverse(); s.bankTransactions.reverse(); s.payables.reverse(); s.vendors.reverse();
      }
      const result = read(s,month);
      assert.deepEqual(result.ids,ids,name);
      assert.deepEqual(result.pending,pending,name);
      assert.equal(result.total,total,name);
      if (ids.length === 1) assert.deepEqual(result.displayed,[['vendor:'+ids[0].slice(1),total]],name);
      count++;
    }
  }
  const both = ['NA','NB'];
  check('bank names A',()=>{},['NA'],['NB']);
  check('bank names B',(s,t)=>{t.sourceId='pB';t.payableId='apB';},['NB'],['NA']);
  check('different amount on false claim',s=>{s.payments[1].amount=990;},['NA'],['NB']);
  check('alias only',(s,t)=>{delete t.sourceId;t.paymentId='pA';},['NA'],['NB']);
  check('aliases conflict',(s,t)=>{t.paymentId='pB';},[],both);
  check('payable conflicts',(s,t)=>{t.payableId='apB';},[],both);
  check('bank vendor conflicts',(s,t)=>{t.vendor='B';},[],both);
  check('debit principal conflicts',(s,t)=>{t.payableAmount=410;},[],both);
  check('no reverse',(s,t)=>{delete t.sourceId;delete t.payableId;},[],both);
  check('duplicate debit ID',(s,t)=>s.bankTransactions.push({...t}),[],both);
  check('duplicate payment ID',s=>{s.payments[1].id='pA';},[],both);
  check('two reverse links',(s,t)=>s.bankTransactions.push({...t,id:'t2'}),[],both);
  check('missing referenced debit',s=>{s.bankTransactions=[];},[],both);
  check('missing declared ID despite other match',s=>{s.payments[0].bankTransactionId='gone';},[],both);
  check('same debit claimed by salary',s=>{s.salaryPayments=[{bankTransactionId:'tA'}];},[],both);
  check('valid standalone older payment',s=>{delete s.payments[1].bankTransactionId;},both,[]);
  check('ordinary debits',(s,t)=>{
    s.payments[1].bankTransactionId='tB';
    s.bankTransactions.push({...t,id:'tB',sourceId:'pB',payableId:'apB'});
  },both,[]);
  check('cross-month valid',s=>{s.payments[1].date='2026-12-01';},['NA'],[]);
  check('cross-month false claim',s=>{s.payments[1].date='2026-12-01';},[],['NB'],december);
  for (const [month,pending] of [[november,['NA']],[december,['NB']]]) {
    check('resolve before month filter',(s,t)=>{
      s.payments[1].date='2026-12-01';delete t.sourceId;delete t.payableId;
    },[],pending,month);
  }
  check('two valid installments, one competing payment',(s,t)=>{
    s.payments.push({...s.payments[0],id:'pC',bankTransactionId:'tC',amount:250});
    s.bankTransactions.push({...t,id:'tC',sourceId:'pC',payableAmount:250,amount:265});
  },['NA','NA'],['NB'],november,650);
  function historical(s) {
    s.payments=[];
    s.payables.length=1;
    Object.assign(s.payables[0],{sourceType:'material-merged',amount:400,sourceId:'u',
      usageIds:['u'],sourceNo:'materials'});
    s.materialUsages=[{id:'u',vendor:'A',amount:400}];
    s.invoices=[{invoiceType:'input',invoiceNumber:'synthetic',vendor:'A',vendorName:'模擬甲',
      sourceNo:'materials',netAmount:400,taxAmount:20,grossAmount:420}];
    s.bankTransactions=[{id:'old',vendor:'A',direction:'out',amount:420,date,
      sourceNo:'materials',sourceType:'payable',sourceId:'former-ap',bankId:'bank'}];
  }
  check('verified historical principal',historical,['NA'],[]);
  check('ambiguous historical statements',s=>{
    historical(s);
    s.payables.push({...s.payables[0],id:'apC',payableNo:'NC'});
  },[],['NA','NC']);
  const s=fixture();
  assert.deepEqual(read(s,november,{vendor:'B'}).displayed,[]);
  assert.deepEqual(read(s,november,{query:'測試B'}).displayed,[]);
  assert.deepEqual(read(s,november,{vendor:'A'}).displayed,[['vendor:A',400]]);
  s.payables[1].payableNo='<img src=x>';
  assert.deepEqual(read(s,november).pending,['<img src=x>']);
  console.log('PASS',count,'ordered debit ownership checks plus vendor, search, escaping and immutable reads');
}
