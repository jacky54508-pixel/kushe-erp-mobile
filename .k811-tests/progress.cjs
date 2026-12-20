'use strict';

// K81.1 exercises the unmodified Store in the synthetic in-memory transport.
// --baseline proves the K80 defect. No arguments test the candidate.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {boot, newSeed, bank, source} = require('../.k46-tests/store_fixture.cjs');

const args = require.main === module ? process.argv.slice(2) : [];
const baseline = args.length !== 0;
const k80 = '522a3cd2edc57c881c235ae6d74b07e8980d2267';
const k80Hash = 'ca6fc41a2eee12191bd44c0a0315c859c0d5a3d1cd3b5da71531f6108a34067d';
function storeSource(args) {
  if (!args.length) return source;
  let old;
  if (args.length === 1 && args[0] === '--baseline') {
    old = execFileSync('git', ['show', k80 + ':assets/js/erp-store.js'], {
      cwd: path.resolve(__dirname, '..'), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
      env: {...process.env, GIT_NO_LAZY_FETCH: '1'}
    });
  } else if (args.length === 2 && args[0] === '--baseline-file') {
    old = fs.readFileSync(args[1], 'utf8');
  } else throw Error('Usage: node progress.cjs [--baseline | --baseline-file PATH]');
  assert.equal(createHash('sha256').update(old).digest('hex'), k80Hash, 'Expected the released K80 Store');
  return old;
}
const tested = storeSource(args);
const month = '2026-11';
const workDate = month + '-01';
const progressHouse = 'SYN-81-P';
const actualHouse = 'SYN-81-A';
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

async function daily(h, employees, project, customer, mixed, house) {
  const lines = [{item:'SYN-PROGRESS', unit:'式', qty:mixed ? '' : '1', price:mixed ? 0 : 100000,
    pricingType:'lump_sum', lumpSumAmount:100000}];
  if (mixed) lines.push({item:'SYN-ACTUAL', unit:'式', qty:'1', price:10000, pricingType:'actual'});
  const {quotation} = await h.call('saveQuotationBundle', {
    project, customer, date:'2026-10-15', status:'已確認', taxMode:'未稅',
    pricingMode:mixed ? 'mixed' : 'lump_sum', lumpSumTotal:mixed ? 0 : 100000, lines
  }, '', {projectPrices:[], priceSourcePrefix:'quotation'});
  const choices = h.call('confirmedQuotationItems', project, customer)
    .filter(item => item.quotationId === quotation.id);
  assert.equal(choices.length, mixed ? 2 : 1);
  assert.equal(choices[0].lumpSumAmount, 100000);

  // Match applyChoice + readDailyDraft. A progress quantity is positive,
  // and the read-only price field contains the full contract amount.
  const draft = {
    date:workDate, employeeIds:employees, commissionRateRule:'agreed-percent-v1',
    commissionRates:Object.fromEntries(employees.map(id => [id, '25'])), commissionBases:{},
    workRates:{}, workOnly:false, commissionEnabled:true, workMode:'none', workQty:0, note:'SYN',
    lines:choices.map(q => {
      const progress = q.pricingType === 'lump_sum';
      const inputPrice = progress ? q.lumpSumAmount : q.price;
      return {project, house:progress ? house : actualHouse, item:q.item, itemName:q.item,
        unit:q.unit, qty:progress ? '2' : '1', inputPrice, unitPrice:inputPrice, taxMode:q.taxMode,
        billable:!progress, sourceType:'quotation', pricingType:q.pricingType,
        quotationId:q.quotationId, quotationLineId:q.quotationLineId, quotationNo:q.quotationNo,
        quoteId:q.quotationId, quoteLineId:q.quotationLineId, lumpSumAmount:q.lumpSumAmount, workItemId:''};
    })
  };
  return {batch:await saveDraft(h, draft), draft};
}

async function saveDraft(h, draft) {
  const snapshot = h.call('dailyDraftSnapshot', draft, '', h.state());
  return h.call('saveDailyBatch', draft, '', {
    strictRows:true, draftRowKeys:draft.lines.map((_, i) => 'SYN-ROW-' + i),
    expectedDailyDraftSnapshot:snapshot, expectedDraftPrincipal:'SYN-OWNER'
  });
}

function unbilled(h, project, expectedActual) {
  const groups = h.call('unbilledWork', {project});
  assert.equal(groups.length, 1);
  const group = groups[0];
  assert.equal(group.contractAmount, 100000);
  assert.equal(group.contractDetails.length, 1);
  assert.equal(group.contractDetails[0].billedAmount, 0);
  assert.equal(group.contractDetails[0].remainingAmount, 100000);
  assert.equal(group.actualAmount, expectedActual);
  assert.equal(group.amount, expectedActual + 100000);
  assert.equal(group.details.length, expectedActual ? 1 : 0);
  return group;
}

async function billWork(h, group, includeContract = false) {
  const d = group.details[0];
  assert.equal(d.pricingType, 'actual');
  assert.equal(d.house, actualHouse);
  assert.equal(d.dailyLogIds.length, 2);
  const ref = {workItemId:d.workItemId, sourceGroupKey:d.sourceGroupKey, sourceItemIndex:d.sourceItemIndex,
    dailyLogIds:d.dailyLogIds, date:d.date, pricingType:d.pricingType, taxMode:d.taxMode,
    quotationId:d.quotationId, quotationLineId:d.quotationLineId};
  const lines = [{date:d.date, house:d.house, item:d.item, unit:d.unit, price:d.price, qty:d.qty,
    note:d.note, pricingType:d.pricingType, taxMode:d.taxMode, sourceRefs:[ref]}];
  const sourceContractRefs = [];
  if (includeContract) {
    const c = group.contractDetails[0];
    sourceContractRefs.push({contractKey:c.contractKey, quotationId:c.quotationId,
      quotationLineId:c.quotationLineId, quotationNo:c.quotationNo, item:c.item, contractAmount:100000,
      priorBilled:0, billingAmount:20000, pricingType:'lump_sum'});
    lines.unshift({date:'2026-11-02', house:'', item:c.item, unit:'式', price:20000, qty:1,
      note:'總價／進度請款', pricingType:'lump_sum', taxMode:'未稅', sourceRefs:[], sourceContractRefs});
  }
  const bill = await h.call('createBilling', {
    date:'2026-11-02', project:group.projectId, projectName:group.projectName,
    customer:group.customerId, customerName:group.customerName, sourceItemRefs:[ref],
    sourceContractRefs, lines, taxMode:'未稅', invoiceStatus:'invoice_pending', retentionMode:'none'
  });
  assert.equal(bill.amount, includeContract ? 30000 : 10000);
  assert.equal(bill.tax, includeContract ? 1500 : 500);
  assert.equal(bill.total, includeContract ? 31500 : 10500);
  assert.equal(bill.sourceContractRefs.length, includeContract ? 1 : 0);
  const ar = h.state().receivables.filter(row => row.billingId === bill.id);
  assert.equal(ar.length, 1);
  assert.equal(ar[0].amount, bill.total);
  return ar[0];
}

async function receive(h, ar, amount, date) {
  await h.call('addReceipt', {date, receivableId:ar.id, amount, cashAmount:amount, bankId:bank,
    bankAccountId:bank, paymentMethod:'銀行轉帳', collectionType:'bank', fee:0, feePayer:'company',
    idempotencyKey:'SYN-R-' + date});
}

function ledger(h, ar, received, wages = 0) {
  const s = h.state();
  const balance = s.banks.find(x => x.id === bank);
  assert.equal(balance.income, received);
  assert.equal(balance.expense, wages);
  assert.equal(balance.balance, 20000 + received - wages);
  const tx = s.bankTransactions.filter(x => x.bankAccountId === bank || x.bankId === bank);
  const incoming = tx.filter(x => x.direction === 'in');
  const outgoing = tx.filter(x => x.direction === 'out');
  assert.equal(tx.length, incoming.length + outgoing.length);
  assert.equal(sum(incoming, 'amount'), received);
  assert.equal(sum(outgoing, 'amount'), wages);
  if (!ar) return;
  const receipts = s.receipts.filter(x => x.receivableId === ar.id);
  assert.equal(receipts.length, received === 10500 ? 2 : received === 4000 ? 1 : 0);
  assert.equal(incoming.length, receipts.length);
  assert.equal(s.receivables.find(x => x.id === ar.id).received, received);
  for (const receipt of receipts) {
    const linked = incoming.filter(x => x.sourceId === receipt.id && x.id === receipt.bankTransactionId);
    assert.equal(linked.length, 1);
    assert.equal(linked[0].amount, receipt.amount);
    assert.equal(linked[0].billingId, ar.billingId);
  }
}

function payroll(h, employees, project, expected, unlocked) {
  const groups = h.call('monthlyPayrollGroups').filter(x => x.month === month);
  const pool = h.call('commissionReleasePool').filter(x => x.month === month);
  assert.equal(groups.length, 2);
  assert.equal(pool.length, 2);
  let payable = 0;
  for (const id of employees) {
    const row = pool.find(x => x.employeeId === id);
    const group = groups.find(x => x.employeeId === id);
    assert.equal(row.house, actualHouse);
    assert.equal(row.amount, expected);
    assert.equal(row.unlocked, unlocked);
    assert.equal(row.settled, false);
    assert.equal(group.commission, expected);
    assert.equal(group.total, expected);
    assert.equal(group.paid, 0);
    const plan = h.call('salaryPaymentPlan', group.key, [row.allocationKey]);
    assert.equal(plan.currentPayable, unlocked ? expected : 0);
    assert.equal(plan.selectedPayable, unlocked ? expected : 0);
    assert.equal(plan.allowed, unlocked);
    const preview = h.call('projectCommissionSettlementPreview', id, project, [row.allocationKey]);
    assert.equal(preview.allowed, unlocked);
    if (unlocked) assert.equal(preview.total, expected);
    payable += plan.currentPayable;
  }
  return payable;
}

async function testPayment(h, group, ar) {
  const plan = h.call('salaryPaymentPlan', group.key);
  assert.equal(plan.available.length, 1);
  const input = {payrollId:group.primaryPayrollId, date:'2026-11-05', bankId:bank,
    fee:0, feePayer:'company', paymentMethod:'銀行轉帳', note:'',
    commissionSelectionKeys:[plan.available[0].allocationKey]};
  const before = h.state();
  await assert.rejects(h.call('addSalaryPayment', {...input, amount:52500, idempotencyKey:'SYN-EXCESS'}),
    /不可超過目前已解鎖可付款金額/);
  assert.deepEqual(h.state(), before, 'Rejected overpayment changed the snapshot');
  assert.equal(h.commits.length, 0);
  const paid = await h.call('addSalaryPayment', {...input, amount:2500, idempotencyKey:'SYN-VALID'});
  assert.equal(paid.commissionAmount, 2500);
  assert.equal(paid.baseAmount, 0);
  const tx = h.state().bankTransactions.filter(x => x.sourceId === paid.id);
  assert.equal(tx.length, 1);
  assert.equal(tx[0].id, paid.bankTransactionId);
  assert.equal(tx[0].amount, 2500);
  assert.equal(h.call('salaryPaymentPlan', group.key).currentPayable, 0);
  ledger(h, ar, 10500, 2500);
  assert.equal(h.commits.length, 1);
}

async function start(store, mixed, house) {
  const seed = newSeed();
  seed.settings.defaultTax = 5;
  const employees = seed.employees.slice(0, 2).map(x => x.id);
  const {id:project, customer} = seed.projects[0];
  const h = await boot(seed, store);
  const {batch, draft} = await daily(h, employees, project, customer, mixed, house);
  return {seed, h, employees, project, customer, batch, draft};
}

// Other tests can import this K80 snapshot without running the CLI cases.
async function historicalFixture(file) {
  const old = storeSource(file ? ['--baseline-file', file] : ['--baseline']);
  const {h, employees, project, customer, batch, draft} = await start(old, true, actualHouse);
  const unbilledSnapshot = h.state();
  const ar = await billWork(h, unbilled(h, project, 10000));
  await receive(h, ar, 4000, '2026-11-03');
  await receive(h, ar, 6500, '2026-11-04');
  assert.equal(payroll(h, employees, project, 52500, true), 105000);
  ledger(h, ar, 10500);
  assert.deepEqual(h.prohibited, []);
  const snapshot = h.state();
  return {snapshot, employees, project, customer, ar:snapshot.receivables.find(x=>x.id===ar.id), batch,
    oldSource:old, unbilledSnapshot, draft};
}
module.exports = {historicalFixture};

async function scenario(mixed, house) {
  const {seed, h, employees, project, batch} = await start(tested, mixed, house);
  const expected = mixed ? (baseline ? 52500 : 2500) : 0;
  const logs = h.state().dailyLogs.filter(x => x.batchId === batch);
  assert.equal(logs.length, 2);
  for (const log of logs) {
    const progress = log.items.find(x => x.pricingType === 'lump_sum');
    assert.equal(progress.qty, 2);
    assert.equal(progress.inputPrice, 100000);
    assert.equal(progress.lumpSumAmount, 100000);
    assert.equal(progress.price, 0);
    assert.equal(progress.billable, false);
    assert.equal(progress.untaxedSubtotal, 0);
    assert.equal(log.commissionBaseAmount, expected * 4);
    assert.equal(log.commission, expected);
    assert.equal(log.performance, expected * 2);
  }
  const work = unbilled(h, project, mixed ? 10000 : 0);
  ledger(h, null, 0);
  if (!mixed) {
    assert.equal(h.commits.length, 2);
    const reopened = await boot(h.commits.at(-1), tested);
    for (const current of [h, reopened]) {
      assert.equal(current.state().commissions.filter(x => x.date === workDate).length, 0);
      assert.equal(current.call('commissionReleasePool').filter(x => x.month === month).length, 0);
      assert.equal(current.call('monthlyPayrollGroups').filter(x => x.month === month).length, 0);
      unbilled(current, project, 0);
      ledger(current, null, 0);
      assert.deepEqual(current.prohibited, []);
    }
    console.log('PASS K81.1 progress only, zero commission and zero salary payable');
    return;
  }

  const ar = await billWork(h, work);
  unbilled(h, project, 0);
  ledger(h, ar, 0);
  assert.equal(payroll(h, employees, project, expected, false), 0);
  await receive(h, ar, 4000, '2026-11-03');
  ledger(h, ar, 4000);
  assert.equal(payroll(h, employees, project, expected, false), 0);
  await receive(h, ar, 6500, '2026-11-04');
  assert.equal(h.commits.length, 5);
  const reopened = await boot(h.commits.at(-1), tested);
  for (const current of [h, reopened]) {
    assert.equal(payroll(current, employees, project, expected, true), baseline ? 105000 : 5000);
    ledger(current, ar, 10500);
    unbilled(current, project, 0);
    assert.deepEqual(current.state().salaryPayments, seed.salaryPayments);
    assert.deepEqual(current.prohibited, []);
  }
  if (baseline) {
    console.log('REPRODUCED K80: two employees payable 52500 each, total 105000, received 10500, contract unbilled 100000');
    return;
  }
  const group = reopened.call('monthlyPayrollGroups').find(x => x.month === month);
  await testPayment(reopened, group, ar);
  unbilled(reopened, project, 0);
  assert.deepEqual(reopened.prohibited, []);
  console.log('PASS K81.1 mixed', house === actualHouse ? 'same house' : 'separate houses',
    'payable 2500 each, total 5000, received 10500, contract unbilled 100000, excess payment rejected');
}

async function adjustBasis(h, employee, project, basis) {
  const group = h.call('monthlyPayrollGroups').find(g => g.month === month && g.employeeId === employee);
  return h.call('updatePayrollAdjustments', group.key, {
    projectCommissionBases:{[project]:basis}, expectedAdjustmentSnapshot:h.call('payrollAdjustmentSnapshot', group.key)
  });
}

async function mixedBillGuard() {
  const {h, employees, project} = await start(tested, true, actualHouse);
  await billWork(h, unbilled(h, project, 10000), true);
  const before = h.state();
  assert.equal(h.call('projectCommissionBasisAmounts', employees[0], month, project).resolved, false);
  await assert.rejects(adjustBasis(h, employees[0], project, 'taxIncluded'), /總價進度款/);
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, 3);
  assert.deepEqual(h.prohibited, []);
  console.log('PASS K81.1 combined contract and actual bill blocks basis change without writes');
}

async function separateProgress() {
  const {h, employees, project, draft} = await start(tested, true, actualHouse);
  const extra = await saveDraft(h, {...draft, date:'2026-11-02', lines:[draft.lines[0]]});
  await billWork(h, unbilled(h, project, 10000));
  const progress = () => h.state().dailyLogs.filter(log => log.batchId === extra);
  const before = progress();
  assert.equal(before.length, 2);
  assert.ok(before.every(log => log.commission === 0 && log.commissionBaseAmount === 0));
  const basis = h.call('projectCommissionBasisAmounts', employees[0], month, project);
  assert.equal(basis.resolved, true);
  assert.equal(basis.preTax, 10000);
  assert.equal(basis.taxIncluded, 10500);
  for (const [name, amount] of [['taxIncluded', 2625], ['preTax', 2500]]) {
    await adjustBasis(h, employees[0], project, name);
    const groups = h.call('monthlyPayrollGroups').filter(g => g.month === month);
    assert.equal(groups.find(g => g.employeeId === employees[0]).commission, amount);
    assert.equal(groups.find(g => g.employeeId === employees[1]).commission, 2500);
    const rows = progress();
    const changed = rows.find(log => log.employee === employees[0]);
    assert.equal(changed.commissionBasis, name);
    assert.ok(Number.isFinite(Date.parse(changed.updatedAt)));
    assert.deepEqual(rows, before.map(log => log.employee === employees[0]
      ? {...log, commissionBasis:name, updatedAt:changed.updatedAt} : log));
    assert.equal(h.call('commissionReleasePool').filter(x => x.month === month).length, 2);
    unbilled(h, project, 0);
    ledger(h, null, 0);
  }
  assert.deepEqual(h.prohibited, []);
  console.log('PASS K81.1 a separate progress-only day does not block or dilute actual commission');
}

if (require.main === module) (async () => {
  await scenario(true, actualHouse);
  if (!baseline) {
    await scenario(true, progressHouse);
    await scenario(false, progressHouse);
    await mixedBillGuard();
    await separateProgress();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
