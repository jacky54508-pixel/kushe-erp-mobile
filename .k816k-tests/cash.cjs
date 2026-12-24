'use strict';
// Synthetic Store in memory. Run the same file from the parent checkout with --baseline.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const {createHash}=require('node:crypto');
const {boot,newSeed,bank,vendor,otherVendor,record,source}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
const baseline=process.argv.includes('--baseline');
const scripts=['dashboard','payables','banks'].map(name=>[name,fs.readFileSync('assets/js/'+name+'.js','utf8')]);
const months=['2026-11','2026-12','2027-01'];
const seed=newSeed();
for (const k in seed) if (Array.isArray(seed[k]) && !['banks','vendors','projects'].includes(k)) seed[k]=[];
seed.banks=seed.banks.filter(b=>b.id===bank);
seed.meta={};
const incoming={id:'SYN-IN',date:'2026-12-07',bankId:bank,direction:'in',type:'收入',amount:75};
let cases=0;

function views(h,data) {
  const store={getState:()=>data,num:v=>Number(v)||0};
  for (const key of ['businessDate','monthlyPayrollGroups','subcontractPaymentIssue','customerDisplayName',
    'commissionSourceReviews','unbilledWork','projectCustomerDeductions','materialLineAmount'])
    store[key]=(...args)=>h.call(key,...args);
  const window={KuSheERPStore:store,KusheKpi:{register(){}},addEventListener(){}};
  const ctx=vm.createContext({window,document:{addEventListener(){}}});
  for (const [name,script] of scripts) vm.runInContext(script,ctx,{filename:name+'.js',timeout:3000});
  return window;
}

function check(h,label,nov,dec,jan=0,data=h.call('getState')) {
  const before=record(data), state=h.state(), count=h.commits.length;
  const {KusheDashboard:dashboard}=views(h,data), expected=[nov,dec,jan];
  for (const i of [1,0,2,1]) { // Revisit December after switching months.
    const snap=dashboard.readSnapshot(months[i]), reason=label+' '+months[i];
    assert.equal(snap.cash,expected[i],reason);
    if (baseline) { assert.equal(snap.cashIssues,undefined); continue; }
    assert.ok(Array.isArray(snap.cashIssues),reason);
    assert.equal(snap.cashIssues.length>0,Number.isNaN(expected[i]),reason);
    assert.equal(snap.attentions.find(row=>row.type==='淨現金流待核對')?.count || 0,snap.cashIssues.length,reason);
    for (const item of snap.cashIssues) assert.ok(item.ref && item.reason,reason);
    if (Number.isNaN(expected[i]) || Number.isNaN(expected[i-1]))
      assert.equal(snap.deltas.cash.text,'待核對',reason);
  }
  assert.deepEqual(record(data),before,label);
  assert.deepEqual(h.state(),state,label);
  assert.equal(h.commits.length,count,label);
  assert.deepEqual(h.prohibited,[]);
  cases++;
}

function history(h) {
  const s=record(seed), date='2026-12-09', sourceNo='SYN-MERGED';
  const vendorName=s.vendors.find(v=>v.id===vendor).name;
  const ap={id:'OLD',sourceType:'material-merged',sourceId:'U',usageIds:['U'],date,
    vendor,vendorName,sourceNo,amount:400,paid:400,payDate:date};
  s.payables=[ap];
  s.materialUsages=[{id:'U',vendor,amount:400,project:s.projects[0].id}];
  s.invoices=[{invoiceType:'input',invoiceNumber:'SYN-INV',vendor,vendorName,sourceNo,
    netAmount:400,taxAmount:20,grossAmount:420}];
  s.bankTransactions=[{id:'OLD-TX',vendor,direction:'out',amount:420,date,sourceNo,
    sourceType:'payable',sourceId:'FORMER',bankId:bank}];
  const truth=views(h,s).KushePayables.historicalTaxPaymentTruth(ap,s);
  assert.ok(truth?.verified);
  assert.deepEqual([truth.netAmount,truth.bankAmount],[400,420]);
  check(h,'verified legacy tax-inclusive debit',0,-420,0,s);
  s.bankTransactions[0].date='2026-11-30'; // Keep the old AP date and payDate in December.
  assert.ok(views(h,s).KushePayables.historicalTaxPaymentTruth(ap,s)?.verified);
  check(h,'historical bank date overrides AP header',-420,baseline?-400:0,0,s);
  const direct=record(seed);
  direct.payables=[{id:'AP',date,amount:300,paid:300,payDate:date,vendor,sourceType:'manual-payable'}];
  direct.payments=[{id:'legacy-AP',payableId:'AP',amount:300,actualDebit:300,date,bankId:bank,
    legacy:true,bankTransactionId:'D'}];
  direct.bankTransactions=[{id:'D',sourceType:'payable',sourceId:'AP',bankId:bank,date,
    vendor,direction:'out',amount:300}];
  check(h,'legacy direct AP debit',0,-300,0,direct);
  if (!baseline) {
    for (const changes of [{direction:'in'}, {sourceId:'WRONG'}, {bankId:'UNKNOWN'}, {amount:301}]) {
      const copy=record(direct);
      Object.assign(copy.bankTransactions[0],changes);
      check(h,'legacy link conflict '+JSON.stringify(changes),0,NaN,0,copy);
    }
    const orphan=record(direct);
    orphan.payables=[];
    orphan.payments=[];
    check(h,'orphan legacy statement',0,NaN,0,orphan);
  }
  direct.bankTransactions=[];
  delete direct.payments[0].bankTransactionId;
  check(h,'legacy summary without modern bank link',0,-300,0,direct);
  direct.payments[0].bankTransactionId='GONE';
  check(h,'legacy payment explicitly names missing statement',0,baseline?-300:NaN,0,direct);
  delete direct.payments[0].bankTransactionId;
  for (const field of ['paymentTransactionId','bankTransactionId']) {
    direct.payables[0][field]='GONE';
    check(h,'legacy AP explicitly names missing statement via '+field,0,baseline?-300:NaN,0,direct);
    delete direct.payables[0][field];
  }
}

async function run() {
  if (baseline) assert.equal(createHash('sha256').update(scripts[0][1]).digest('hex'),
    'a83ff4408358df6b1b7b2c3629d970d160e1b0c28cd57c0f40f15d280b2945b1');
  // The existing cross-year edit posts on 2027-01-01. Exercise it as an actual
  // posting on that day, even when the runner's calendar is still in December.
  const clock = `globalThis.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : ['2027-01-01T04:00:00Z'])); }
    static now() { return Date.parse('2027-01-01T04:00:00Z'); }
  };\n`;
  const h=await boot(seed,clock+source);
  const {payableId}=await h.call('saveProjectCost',{date:'2026-11-01',vendor,project:seed.projects[0].id,
    amount:1500,category:'外包',description:'合成外包',createPayable:true});
  function ledger(label,paid,nov,dec,jan=0) {
    const s=h.state();
    assert.equal(s.payables[0].paid,paid,label);
    assert.equal(s.banks[0].balance,20000+nov+dec+jan,label);
    assert.equal(s.projectCosts[0].amount,1500,label);
    check(h,label,nov,dec,jan);
  }
  const add=(amount,date,feePayer)=>h.call('addPayablePayment',{payableId,bankId:bank,
    date,amount,fee:15,feePayer,paymentMethod:'銀行轉帳',idempotencyKey:'SYN-'+date});
  ledger('unpaid',0,0,0);
  const first=await add(600,'2026-11-10','company');
  ledger('company fee',600,-615,0);
  const second=await add(900,'2026-12-03','recipient');
  ledger('recipient fee',1500,-615,-900);
  const missing=h.state();
  missing.bankTransactions=missing.bankTransactions.filter(t=>t.sourceId!==second.id);
  check(h,'missing December debit',-615,baseline?-1500:NaN,0,missing);
  missing.bankTransactions.push(incoming);
  check(h,'missing despite unrelated income',-615,baseline?75:NaN,0,missing);
  history(h);
  if (baseline) return console.log('Reproduced K81.6J missing December debit: -1500 or +75; November remains -615');

  const damage={
    duplicateID:(s,t)=>s.bankTransactions.push({...t}),
    duplicateSource:(s,t)=>s.bankTransactions.push({...t,id:'DUP'}),
    wrongDebit:(s,t)=>{t.amount=901;},
    wrongBankActualDebit:(s,t)=>{t.actualDebit=899;},
    wrongPaymentActualDebit:s=>{s.payments.find(p=>p.id===second.id).actualDebit=899;},
    missingTransactionDate:(s,t)=>{delete t.date;},
    missingPaymentDate:s=>{delete s.payments.find(p=>p.id===second.id).date;},
    wrongPrincipal:(s,t)=>{t.payableAmount=901;},
    wrongFeePayer:(s,t)=>{t.feePayer='company';},
    wrongDirection:(s,t)=>{t.direction='in';},
    wrongVendor:(s,t)=>{t.vendor=otherVendor;},
    wrongAccount:(s,t)=>{t.bankAccountId='WRONG';},
    wrongAP:(s,t)=>{t.payableId='WRONG';},
    wrongSource:(s,t)=>{t.sourceId='WRONG';},
    wrongDate:(s,t)=>{t.date='2026-12-04';},
    noModernLink:s=>{
      s.bankTransactions=s.bankTransactions.filter(t=>t.sourceId!==second.id);
      delete s.payments.find(p=>p.id===second.id).bankTransactionId;
    },
    missingPayment:s=>{s.payments=s.payments.filter(p=>p.id!==second.id);},
    orphan:s=>s.bankTransactions.push({id:'ORPHAN',date:'2026-12-07',bankId:bank,direction:'out',
      amount:300,sourceType:'payable_payment',sourceId:'UNKNOWN'}),
    wrongMonth:(s,t)=>{t.date='2027-01-02';}
  };
  for (const [name,mutate] of Object.entries(damage)) {
    const s=h.state();
    mutate(s,s.bankTransactions.find(t=>t.sourceId===second.id));
    check(h,name,-615,NaN,name==='wrongMonth'?NaN:0,s);
  }
  const partial=h.state();
  partial.bankTransactions=partial.bankTransactions.filter(t=>t.sourceId!==first.id);
  check(h,'missing first debit only',NaN,-900,0,partial);
  const undated=h.state();
  delete undated.payments.find(p=>p.id===first.id).date;
  check(h,'undated first payment must not taint the final month',NaN,-900,0,undated);
  const lost=record(missing);
  lost.payments=lost.payments.filter(p=>p.id!==second.id);
  check(h,'unexplained paid balance despite unrelated deposit',-615,NaN,0,lost);
  lost.bankTransactions=lost.bankTransactions.filter(t=>t.id!==incoming.id);
  check(h,'missing both payment and debit',-615,NaN,0,lost);
  const mixed=h.state();
  mixed.bankTransactions.push(incoming);
  check(h,'complete and unrelated income',-615,-825,0,mixed);
  const edit=date=>h.call('updatePayablePayment',second.id,{date,bankId:bank,amount:700,fee:10,feePayer:'company'});
  await edit('2026-12-04');ledger('edit debit',1300,-615,-710);
  await edit('2027-01-01');ledger('move to January',1300,-615,0,-710);
  await edit('2026-11-30');ledger('two installments in November',1300,-1325,0);
  const incomplete=h.state();
  incomplete.bankTransactions=incomplete.bankTransactions.filter(t=>t.sourceId!==second.id);
  check(h,'one of two debits missing in same month',NaN,0,0,incomplete);
  await h.call('deletePayablePayment',second.id);ledger('reverse second',600,-615,0);
  await h.call('deletePayablePayment',first.id);ledger('reverse first',0,0,0);
  console.log('PASS',cases,'cash-flow scenarios, monthly isolation, legacy evidence and no writes on read');
}
run().catch(error=>{console.error(error.stack);process.exitCode=1;});
