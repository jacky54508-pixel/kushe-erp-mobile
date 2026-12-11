'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {copy, fixtures, CUSTOMER, OLD, NEW, seed, boot, group, rename, allowance} = require('./fixture.cjs');
const checks = [];
const ledgerCollections = ['billings','receivables','quotations','invoices','receipts',
  'retentionReceipts','bankTransactions','banks','commissions','payroll','salaryPayments','dailyLogs'];
const equal = (actual, expected, label) => { assert.deepEqual(copy(actual), copy(expected), label); checks.push(label); };
const truth = (value, label) => { assert(value, label); checks.push(label); };

async function displayAndPreservation() {
  const c = await boot(), original = c.state();
  truth(typeof c.store.customerDisplayName === 'function', 'central display API is exposed');
  const beforeFinancial = fixtures.ids.map(id => copy(c.call('billingFinancialState', id)));
  await rename(c);
  const changed = c.state(), committedCount = c.commits.length;
  equal(changed.customers.find(row => row.id === CUSTOMER).name, NEW, 'real saveCustomer changes master name');
  for (const key of ledgerCollections) equal(changed[key], original[key], 'rename leaves stored ' + key + ' exact');
  for (const key of ['externalBillingDocuments','billingAllowances','retentionClaimPlans'])
    equal(changed.meta[key] || [], original.meta[key] || [], 'rename leaves metadata ' + key + ' exact');
  for (const name of ['billings','receivables','quotations','receipts','retentionReceipts','bankTransactions']) {
    const row = changed[name].find(row => row.customer === CUSTOMER || row.customerId === CUSTOMER || fixtures.ids.includes(row.billingId));
    truth(row, name + ' linked fixture exists');
    equal(c.call('customerDisplayName', row, row.customerName), NEW, name + ' resolves master by explicit identity');
  }
  const invoice = c.call('invoiceRows').find(row => row.sourceId === fixtures.ids[0]);
  equal(invoice.party, NEW, 'output-invoice view uses renamed customer without rewriting stored buyer');
  const retention = c.call('retentionClaimRows', fixtures.ids[1] + '-AR', '2026-12-11')[0];
  truth(retention.valid, 'retention fixture remains valid');
  equal(retention.customerName, NEW, 'retention reminder uses renamed customer');
  const contract = c.call('unbilledWork', {}).find(row => row.contractDetails.some(line => line.quotationId === 'SYN-CUSTOMER-LINK-QUOTE'));
  truth(contract, 'unbilled contract fixture exists');
  equal(contract.customerName, NEW, 'unbilled confirmed quotation follows master');
  for (let i = 0; i < fixtures.ids.length; i++) {
    const result = copy(c.call('billingFinancialState', fixtures.ids[i]));
    equal(result.original, beforeFinancial[i].original, 'billing original five amounts stable ' + i);
    equal(result.effective, beforeFinancial[i].effective, 'billing effective five amounts stable ' + i);
    equal(result.settlement, beforeFinancial[i].settlement, 'billing settlement amounts stable ' + i);
  }
  equal(c.state(), changed, 'all display/read paths leave entire published snapshot exact');
  equal(c.commits.length, committedCount, 'all display/read paths perform no commits');
  equal(c.prohibited, [], 'all display/read paths use no persistence or network');
  const reloaded = await boot(changed);
  equal(reloaded.call('customerDisplayName', {customer: CUSTOMER,customerName: OLD}, OLD), NEW, 'rename survives Store reload');
}

async function identityGuards() {
  const c = await boot(), data = c.state();
  data.customers.find(row => row.id === CUSTOMER).name = NEW;
  data.customers.push({id: 'SYN-OTHER-CUSTOMER', name: '虛構其他客戶'});
  const name = (row, source = data) => c.call('customerDisplayName', row, OLD, source);
  equal(name(CUSTOMER), NEW, 'direct stable customer ID resolves');
  equal(name({customer: CUSTOMER,customerId: CUSTOMER}), NEW, 'matching aliases resolve');
  equal(name({customer: CUSTOMER,customerId: 'SYN-OTHER-CUSTOMER'}), OLD, 'conflicting customer aliases retain snapshot');
  equal(name({customer: 'SYN-MISSING',project: 'SYN-K30-PROJECT-A'}), OLD, 'missing explicit customer never falls through to project');
  equal(name({customerName: NEW}), OLD, 'same customer name alone never establishes identity');
  const duplicate = copy(data); duplicate.customers.push({id: CUSTOMER,name: '虛構重複 ID'});
  equal(name({customer: CUSTOMER}, duplicate), OLD, 'duplicate master ID retains saved name');
  const reassigned = copy(data); reassigned.projects.find(row => row.id === 'SYN-K30-PROJECT-A').customer = 'SYN-OTHER-CUSTOMER';
  equal(name({customer: CUSTOMER,project: 'SYN-K30-PROJECT-A'}, reassigned), NEW, 'record customer ID survives later project reassignment');
  equal(name({billingId: fixtures.ids[0]}), NEW, 'explicit billing link resolves');
  equal(name({receivableId: fixtures.ids[0] + '-AR'}), NEW, 'explicit receivable link resolves');
  const twoCustomers = copy(data);
  twoCustomers.billings.find(row => row.id === fixtures.ids[1]).customer = 'SYN-OTHER-CUSTOMER';
  twoCustomers.receivables.find(row => row.billingId === fixtures.ids[1]).customer = 'SYN-OTHER-CUSTOMER';
  equal(name({billingId: fixtures.ids[0],receivableId: fixtures.ids[1] + '-AR'}, twoCustomers), OLD,
    'contradictory source links never select one customer');
  const sameName = copy(data); sameName.customers.find(row => row.id === 'SYN-OTHER-CUSTOMER').name = NEW;
  equal(name({customer: 'SYN-OTHER-CUSTOMER'}, sameName), NEW, 'same text different IDs remain separately addressable');
  equal(c.state().customers.find(row => row.id === CUSTOMER).name, OLD, 'explicit source-state lookup does not mutate live master');
}

async function invoiceNameFallbackGuards() {
  const OTHER='SYN-INVOICE-OTHER-CUSTOMER',otherName='虛構其他客戶名稱',savedName='虛構發票自身保存名稱';
  const cases=[
    ['missing invoice customer never borrows another billing customer',
      {customerId:'SYN-INVOICE-MISSING-CUSTOMER'},'',()=>{}],
    ['conflicting invoice customer aliases never borrow the billing label',
      {customer:CUSTOMER,customerId:OTHER},'',()=>{}],
    ['duplicate billing references never choose the first source label',{},'',state=>{
      const first=state.billings.find(row=>row.id===fixtures.ids[0]);
      state.billings.push({...copy(first),customer:OTHER,customerName:otherName});
    }],
    ['invoice own saved party survives an inconsistent source',
      {customerId:'SYN-INVOICE-MISSING-CUSTOMER',party:savedName},savedName,()=>{}],
    ['input invoice vendor party is unaffected by customer name linkage',
      {invoiceType:'input',sourceType:'legacy_invoice',customerId:CUSTOMER,party:'虛構廠商保存名稱'},'虛構廠商保存名稱',()=>{}]
  ];
  for(const [label,overrides,expected,mutate] of cases){
    const data=seed();
    data.customers.find(row=>row.id===CUSTOMER).name=NEW;
    data.customers.push({id:OTHER,name:otherName});
    const row={id:'SYN-INVOICE-NAME-GUARD',invoiceType:'output',sourceType:'billing',
      sourceId:fixtures.ids[0],party:'',status:'pending',netAmount:100,taxAmount:5,grossAmount:105,...overrides};
    data.invoices.push(row);mutate(data);
    const c=await boot(data),before=c.state();
    const view=c.call('invoiceRows').find(item=>item.id===row.id);
    truth(view,label+': target invoice remains present');
    equal(view.party,expected,label);
    equal([view.netAmount,view.taxAmount,view.grossAmount],[100,5,105],label+': amounts unchanged');
    equal(c.state(),before,label+': complete stored snapshot unchanged');
    equal(c.commits.length,0,label+': no commits');
    equal(c.prohibited,[],label+': no external access');
  }
}

async function prints() {
  const c = await boot(); c.printers();
  const original = c.state(), bills = original.billings.filter(row => fixtures.ids.slice(0,2).includes(row.id));
  const baseline = copy(c.env.KusheBillingPrint.buildExternalView(bills[0]));
  const quote = original.quotations.find(row => row.id === 'SYN-CUSTOMER-LINK-QUOTE');
  const quoteBefore = copy(c.env.KusheQuotationPrint.prepare(quote).view);
  const bundleBefore = copy(c.env.KusheBillingBundlePrint.buildCombinedView(bills));
  await rename(c);
  const after = c.state(), writes = c.commits.length;
  const single = copy(c.env.KusheBillingPrint.buildExternalView(bills[0]));
  equal(single.customer, NEW, 'single current print header follows master');
  equal({...single,customer: OLD}, baseline, 'single print other fields and amount projections stay exact');
  equal(c.env.KusheBillingPrint.buildExternalView(bills[0], {edition: 'original'}).customer, OLD,
    'explicit original-print edition retains historical name');
  const prepared = copy(c.env.KusheQuotationPrint.prepare(quote).view);
  equal(prepared.customer, NEW, 'quotation prepare reads master at export');
  equal({...prepared,customer: OLD}, quoteBefore, 'quotation prices notes and lines remain exact');
  const bundle = copy(c.env.KusheBillingBundlePrint.buildCombinedView(bills));
  equal(bundle.customer, NEW, 'live combined print header follows master');
  truth(bundle.fileName.includes(NEW), 'live combined print filename uses new name');
  equal(bundle.billings, bundleBefore.billings, 'live combined per-source amounts and details remain exact');
  equal(bundle.totals, bundleBefore.totals, 'live combined totals remain exact');
  const other = {...bills[1],customer: 'SYN-OTHER-CUSTOMER',customerName: OLD};
  assert.throws(() => c.env.KusheBillingBundlePrint.buildCombinedView([bills[0],other]));
  checks.push('same display name but different customer IDs still cannot combine');
  await rename(c, '虛構新名 & "工程" <script>公司');
  equal(c.env.KusheQuotationPrint.prepare(quote).view.customer, '虛構新名 & "工程" <script>公司',
    'presentation payload preserves characters for renderer escaping');
  const final = c.state();
  c.env.KusheBillingPrint.buildExternalView(bills[0]);
  equal(c.state(), final, 'print builders do not rewrite any stored snapshots');
  equal(c.commits.length, writes + 1, 'only explicit synthetic rename creates a commit');
  equal(c.prohibited, [], 'print builders never access external persistence or network');
}

async function savedGroups(withAllowance) {
  const c = await boot(); c.printers();
  const doc = await group(c);
  if (withAllowance) await allowance(c, doc.id);
  const before = c.state(), beforeIndex = copy(c.call('externalBillingDocumentIndex').documents[0]);
  const beforeAdjustment = copy(c.env.KusheBillingAdjustmentPrint.forGroup(doc.id));
  await rename(c);
  const after = c.state(), writes = c.commits.length;
  const current = copy(c.call('externalBillingDocumentIndex').documents.find(row => row.document.id === doc.id));
  equal(current.issues, [], 'saved group stays valid after rename, allowance=' + withAllowance);
  equal(current.termsChanged, false, 'name-only change is not termsChanged, allowance=' + withAllowance);
  equal(current.settlementChanged, beforeIndex.settlementChanged, 'rename adds no settlement difference, allowance=' + withAllowance);
  equal(current.document, beforeIndex.document, 'saved document/history is exact, allowance=' + withAllowance);
  equal(current.documentSnapshot, beforeIndex.documentSnapshot, 'stored document fingerprint is exact, allowance=' + withAllowance);
  equal(current.totals, beforeIndex.totals, 'source financial totals unchanged, allowance=' + withAllowance);
  equal(current.sources[0].document.customerName, NEW, 'current live group source reflects master, allowance=' + withAllowance);
  equal(c.env.KusheBillingAdjustmentPrint.forGroup(doc.id), beforeAdjustment,
    'allowance projection accepts name-only change with exact money, allowance=' + withAllowance);
  for (const key of ledgerCollections) equal(after[key], before[key], 'group rename preserves ' + key + ', allowance=' + withAllowance);
  equal(after.meta.externalBillingDocuments, before.meta.externalBillingDocuments, 'saved group source snapshots are never rewritten');
  const mutations = [
    ['customer ID', state => state.billings.find(row => row.id === fixtures.ids[0]).customer = 'SYN-WRONG'],
    ['original work line', state => state.billings.find(row => row.id === fixtures.ids[0]).lines[0].item = 'SYN-ALTERED-WORK'],
    ['money alias', state => state.billings.find(row => row.id === fixtures.ids[0]).preTaxAmount++],
    ['saved customer ID', state => state.meta.externalBillingDocuments[0].sourceSnapshots[0].customerId = 'SYN-WRONG'],
    ['saved amount anchor', state => state.meta.externalBillingDocuments[0].sourceSnapshots[0].anchors.untaxed++],
  ];
  for (const [label, mutate] of mutations) {
    const bad = copy(after); mutate(bad);
    let invalid;
    try { invalid = await boot(bad); }
    catch (error) {
      // An existing allowance may reject inconsistent source input during
      // admission, before any display or print consumer can observe it.
      assert(withAllowance && error.code === 'ALLOWANCE_SOURCE_INVALID', label + ': unexpected admission error ' + error);
      checks.push(label + ' blocked during Store admission before print');
      continue;
    }
    invalid.printers();
    const row = invalid.call('externalBillingDocumentIndex').documents.find(row => row.document.id === doc.id);
    truth(row.issues.length > 0 || row.termsChanged, label + ' remains blocked, allowance=' + withAllowance);
    if (withAllowance) {
      assert.throws(() => invalid.env.KusheBillingAdjustmentPrint.forGroup(doc.id), label);
      checks.push(label + ' also blocks allowance print');
    }
    equal(invalid.state(), bad, 'negative-case read never rewrites invalid input: ' + label);
  }
  equal(c.state(), after, 'saved group readers leave source state exact');
  equal(c.commits.length, writes, 'saved group readers perform zero commits');
  equal(c.prohibited, [], 'saved group checks never contact external services');
}

(async () => {
  await displayAndPreservation();
  await identityGuards();
  await invoiceNameFallbackGuards();
  await prints();
  await savedGroups(false);
  await savedGroups(true);
  const result = {status:'PASS',scope:'synthetic exact Store writers and readonly display/print projections',
    checks,checkCount:checks.length,productionDataTouched:false,externalWrites:0};
  const at = process.argv.indexOf('--output');
  if (at >= 0) { const target = path.resolve(process.argv[at+1]);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(result,null,2)+'\n'); }
  console.log(JSON.stringify(result,null,2));
})().catch(error => {console.error(error);process.exitCode=1;});
