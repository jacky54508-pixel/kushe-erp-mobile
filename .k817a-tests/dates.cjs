'use strict';

// K81.7A. Real Store with the K46 synthetic in-memory transport. No live accounts or network.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {boot, newSeed, bank, vendor, source} = require('../.k46-tests/store_fixture.cjs');
const [mode, file] = process.argv.slice(2);
const baseline = mode === '--baseline-file';
assert.ok(!mode || (baseline && file), 'Use no arguments or --baseline-file <K81.6Y Store>');
const store = baseline ? require('node:fs').readFileSync(file, 'utf8') : source;
if (baseline) assert.equal(require('node:crypto').createHash('sha256').update(store).digest('hex'),
  '5cf7268a1d2d02c31e7990bf2bee1cfa51bf8ed408954031976b4d8357324262');

// Pin the VM clock only. The production Asia/Taipei formatter and Store stay intact.
const midnight = Date.parse('2026-12-23T16:00:00Z');
const today = '2026-12-24', tomorrow = '2026-12-25', lastMonth = '2026-11-30';
function open(seed, now = midnight) {
  const clock = `globalThis.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [${now}])); }
    static now() { return ${now}; }
  };\n`;
  return boot(seed, clock + store);
}
const ar = 'SYN-K30-BILL-C-AR', employee = 'SYN-EMP', project = 'SYN-PROJECT';
const payrollId = 'SYN-PAYROLL';
const account = h => h.state().receivables.find(a => a.id === ar);
const balance = h => h.state().banks.find(b => b.id === bank).balance;
const entries = h => h.state().bankTransactions.filter(t => t.bankId === bank);
const transfer = {receivableId:ar, amount:400, fee:15, feePayer:'company', bankId:bank, idempotencyKey:'SYN-PAY'};
const custody = {receivableId:ar, amount:400, collectionType:'employee_cash',
  collectorEmployeeId:employee, fee:0, feePayer:'company', idempotencyKey:'SYN-CASH'};
let blockedCount = 0, exposedCount = 0;
const dateError = /日期|今天|今日|未來|代收日|繳回日/;

async function blocked(h, args, pattern = dateError) {
  const before = h.state(), count = h.commits.length;
  await assert.rejects(async () => h.call(...args), pattern, args[0] + ': ' + JSON.stringify(args.at(-1)));
  assert.deepEqual(h.state(), before, 'Rejected operation changed the Store');
  assert.equal(h.commits.length, count, 'Rejected operation committed a snapshot');
  assert.deepEqual(h.prohibited, []);
  blockedCount++;
}
async function future(seed, args, expectedDate, now = midnight) {
  const h = await open(seed, now);
  if (!baseline) return blocked(h, args);
  const row = await h.call(...args);
  assert.equal(row.handedOverAt || row.date, expectedDate);
  assert.equal(h.commits.length, 1);
  assert.deepEqual(h.prohibited, []);
  exposedCount++;
}
function verify(h, change, date) {
  assert.equal(balance(h), 20000 + change);
  assert.deepEqual(entries(h).map(t => [t.date, t.amount, t.direction]),
    change ? [[date, Math.abs(change), change > 0 ? 'in' : 'out']] : []);
  assert.deepEqual(h.prohibited, []);
}

async function setup() {
  const s = newSeed();
  s.employees.push({id:employee, name:'合成員工'});
  s.projects.push({id:project, name:'合成案場'});
  s.attendance.push({id:'DAY', employee, project, date:lastMonth, days:1, dailyRate:2000, amount:2000});
  s.payroll.push({id:payrollId, employee, month:'2026-11', baseSalary:2000, total:2600, commission:600, status:'未付款'});
  s.billings.push({id:'BILL', number:'SIM-1', project, total:6000, receivableId:'AR'});
  s.receivables.push({id:'AR', billingId:'BILL', amount:6000, received:6000});
  s.commissions.push({id:'COM', employee, project, date:lastMonth, untaxedAmount:6000, rate:10, commission:600,
    sourceType:'billing', billingId:'BILL', status:'已列入薪資'});
  const h = await open(s);
  const stock = {material:'material-' + vendor, date:'2026-11-01', quantity:10, unitPrice:100};
  const monthly = await h.call('addInventoryReceipt', {...stock, settlementMode:'monthly-tax', idempotencyKey:'M'});
  const preview = h.call('materialMonthlySettlementPreview', monthly.payableId);
  await h.call('closeMaterialMonthlySettlement', monthly.payableId, preview.snapshot);
  const regular = await h.call('addInventoryReceipt', {...stock, idempotencyKey:'R'});
  assert.ok(regular.payableId && monthly.payableId !== regular.payableId);
  verify(h, 0);
  return {seed:h.state(), monthly:monthly.payableId, regular:regular.payableId};
}

// Load the real bank projection, exposing its private view only in this test VM.
const bankScript = require('node:fs').readFileSync('assets/js/banks.js','utf8')
  .replace('window.KusheBanks = {','window.KusheBanks = {bankReconciliationView,');
async function review(snapshot, expected, reason, now=midnight) {
  const h = await open(snapshot, now), state = h.call('getState'), before = h.state();
  const api = {};
  for (const key of ['num','employeeCashCollectionDate','businessDate','receiptCashAmount',
    'receiptSettlementAmount','receiptDeductionAmount','payrollTransferIssue','subcontractDebitIssue',
    'subcontractPaymentIssue','monthlyPayrollGroups','unbilledWork','commissionSourceReviews',
    'projectCustomerDeductions','materialLineAmount','customerDisplayName'])
    api[key] = (...args) => h.call(key,...args);
  api.getState = () => state;
  const window = {KuSheERPStore:api, addEventListener(){}, KusheKpi:{register(){}}};
  require('node:vm').runInNewContext(bankScript,{window,document:{addEventListener(){}}},{timeout:3000});
  const items = window.KusheBanks.bankReconciliationView(state).items.filter(row =>
    row.transactionIds.some(id=>entries(h).some(t=>t.id===id)) || row.rawSourceType==='employee_cash_pending'
    || row.sourceId===state.receipts.find(r=>r.collectionType==='employee_cash')?.id);
  assert.equal(items.length,1,JSON.stringify(items));
  assert.equal(items[0].status,expected,items[0].description);
  if (reason) assert.match(items[0].description,reason);
  if (expected==='conflict') {
    // A suspect posting must not become a certain number on the home screen.
    for (const file of ['payables','dashboard']) {
      const code = require('node:fs').readFileSync('assets/js/'+file+'.js','utf8');
      require('node:vm').runInNewContext(code,{window,document:{addEventListener(){}}},{timeout:3000});
    }
    const month = items[0].date.slice(0,7);
    const snap = window.KusheDashboard.readSnapshot(month);
    assert.ok(Number.isNaN(snap.cash) && snap.cashIssues.length,items[0].description);
    assert.ok(Number.isFinite(window.KusheDashboard.readSnapshot('2026-08').cash));
  }
  assert.deepEqual(h.state(),before);
  assert.equal(h.commits.length,0);
  assert.deepEqual(h.prohibited,[]);
}

async function payments({seed, monthly, regular}) {
  const debit = {amount:400, fee:15, feePayer:'company', bankId:bank, idempotencyKey:'SYN-DEBIT'};
  for (const [add, edit, request, change] of [
    ['addReceipt', 'updateReceipt', transfer, 385],
    ['addReceipt', 'updateReceipt', custody, 0],
    ['addRetentionReceipt', 'updateRetentionReceipt', transfer, 385],
    ['addPayablePayment', 'updatePayablePayment', {...debit, payableId:monthly}, -415],
    ['addPayablePayment', 'updatePayablePayment', {...debit, payableId:regular}, -415],
    ['addSalaryPayment', 'updateSalaryPayment', {...debit, payrollId}, -415],
    ['addProjectCommissionSettlement', null, {...debit, amount:600, employeeId:employee, projectId:project,
      selectionKeys:['COM']}, -615]
  ]) {
    const input = date => request === custody ? {...request, date, collectedAt:date} : {...request, date};
    await future(seed, [add, input(tomorrow)], tomorrow);
    await future(seed, [add, input(today)], today, midnight - 1);
    // Omitting the date still selects the Taipei business day, unlike an explicit blank.
    const implicit = await open(seed);
    const dated = await implicit.call(add, request);
    assert.equal(dated.date, today);
    verify(implicit, change, today);
    if (!baseline) {
      const nextDay = await open(implicit.state(), midnight + 86400000);
      const retried = await nextDay.call(add, request);
      assert.equal(retried.id, dated.id);
      assert.equal(nextDay.commits.length, 0);
      verify(nextDay, change, today);
      await blocked(implicit, [add, input('')]);
      await blocked(implicit, [add, input(tomorrow)]);
    }
    const h = await open(seed);
    if (!baseline) {
      for (const date of ['2026-11-31', '', '  ', null, [today]]) await blocked(h, [add, input(date)]);
    }
    const posted = await h.call(add, input(today));
    assert.equal(posted.date, today);
    verify(h, change, today);
    const before = h.state();
    if (!baseline) {
      await review(before, request === custody ? 'employee-cash-pending' : 'normal');
      await review(before,'conflict',/晚於今天/,midnight-1);
    }
    const replay = await h.call(add, input(today));
    assert.equal(replay.id, posted.id);
    assert.deepEqual(h.state(), before);
    assert.equal(h.commits.length, 1);
    if (!edit) continue;
    const partial = await open(seed);
    const first = await partial.call(add, input(lastMonth));
    const stored = partial.state();
    if (add === 'addSalaryPayment') {
      // Modern allocations are immutable. Exercise the permitted legacy edit path separately.
      await blocked(partial, [edit, first.id, input(today)], /薪資|付款|來源/);
      const row = stored.salaryPayments.find(p => p.id === first.id);
      for (const key of ['paymentAllocationVersion','baseAmount','commissionAmount',
        'commissionSelectionKeys','requestFingerprint']) delete row[key];
    }
    await future(stored, [edit, first.id, input(tomorrow)], tomorrow);
    if (!baseline && ['addRetentionReceipt','addPayablePayment','addSalaryPayment'].includes(add)) {
      const old = structuredClone(stored);
      const row = [...old.retentionReceipts,...old.payments,...old.salaryPayments].find(p=>p.id===first.id);
      delete row.date;
      delete old.bankTransactions.find(t=>t.id===row.bankTransactionId).date;
      await blocked(await open(old), [edit,first.id,request], /日期|流水|扣款|銀行|收款|核對/);
    }
    const current = await open(stored);
    const changed = await current.call(edit, first.id, input(today));
    assert.equal(changed.date, today);
    verify(current, change, today);
  }
}

async function handover(seed) {
  const h = await open(seed);
  const pending = {...custody, date:lastMonth, collectedAt:lastMonth};
  const receipt = await h.call('addReceipt', pending);
  const held = h.state();
  const hand = 'completeEmployeeCashHandover', undo = 'cancelEmployeeCashHandover';
  const request = date => [hand, receipt.id, {bankId:bank, date}];
  verify(h, 0);
  assert.equal(account(h).received, 400);
  for (const date of ['2026-10-25','2026-11-29',tomorrow]) await future(held, request(date), date);
  if (!baseline) {
    await blocked(await open(seed), ['addReceipt', {...pending, collectedAt:tomorrow}]);
    await blocked(await open(seed), ['addReceipt', {...pending, collectedAt:[lastMonth]}]);
    await blocked(h, ['updateReceipt', receipt.id, {...pending, collectedAt:'2026-11-29'}]);
    await blocked(h, [hand, receipt.id, {bankId:bank, handedOverAt:tomorrow}]);
    await blocked(h, [hand, receipt.id, {bankId:bank, date:today, handedOverAt:tomorrow}]);
    const corrected = await open(held);
    await corrected.call('updateReceipt', receipt.id, {date:'2026-12-07'});
    const row = corrected.state().receipts.find(r => r.id === receipt.id);
    assert.deepEqual([row.date, row.collectedAt], ['2026-12-07','2026-12-07']);
    await blocked(corrected, request(lastMonth));
    await corrected.call(hand, receipt.id, {bankId:bank, handedOverAt:today});
    verify(corrected, 400, today);
    for (const date of ['2026-11-31', '', '  ']) await blocked(h, request(date));
    for (const patch of [{date:''}, {collectedAt:'2026-11-31'}, {collectedAt:'2026-11-29'}]) {
      const copy = h.state();
      Object.assign(copy.receipts.find(r => r.id === receipt.id), patch);
      await blocked(await open(copy), request(today));
    }
    const legacy = h.state();
    delete legacy.receipts.find(r => r.id === receipt.id).collectedAt;
    const historical = await open(legacy);
    await blocked(historical, request('2026-11-29'));
    await historical.call(...request(today));
    verify(historical, 400, today);
  }
  // Replay a later snapshot against an earlier clock. Existing dates must survive reads
  // and authorised reversal must still work without changing the original AR settlement.
  const later = await open(held, midnight + 86400000);
  await later.call(...request(tomorrow));
  if (!baseline) {
    await review(later.state(),'conflict',/晚於今天/);
    const early = later.state();
    early.receipts.find(r=>r.id===receipt.id).handedOverAt='2026-11-29';
    early.bankTransactions.find(t=>t.receiptId===receipt.id).date='2026-11-29';
    await review(early,'conflict',/早於代收/);
  }
  const prior = await open(later.state());
  assert.deepEqual(prior.state(), later.state());
  assert.equal(prior.commits.length, 0);
  await prior.call(undo, receipt.id);
  verify(prior, 0);
  assert.equal(account(prior).received, 400);
  const implicit = await open(held);
  await implicit.call(hand, receipt.id, {bankId:bank});
  verify(implicit, 400, today);
  for (const date of [lastMonth, '2026-12-07', today]) {
    const current = await open(held);
    await current.call(...request(date));
    verify(current, 400, date);
    const restored = await open(current.commits.at(-1));
    verify(restored, 400, date);
    assert.equal(account(restored).received, 400);
    await blocked(restored, request(date), /重複|已完成/);
    await restored.call(undo, receipt.id);
    verify(restored, 0);
    assert.equal(account(restored).received, 400);
    await blocked(restored, [undo, receipt.id], /重複|已繳回/);
  }
}

async function cheques(seed) {
  for (const purpose of ['current', 'retention']) {
    const h = await open(seed);
    const snapshot = () => h.call('receivableChequeSnapshot', ar);
    const q = await h.call('saveReceivableCheque', ar, {purpose, number:'SYN-TICKET', amount:400,
      receivedDate:today, dueDate:tomorrow, reminderDays:3, idempotencyKey:'SYN-Q', expectedSnapshot:snapshot()}, '');
    assert.equal(q.status, 'pending');
    assert.equal(q.dueDate, tomorrow);
    await blocked(h, ['clearReceivableCheque', ar, q.id, {date:tomorrow, bankId:bank, fee:0, feePayer:'company',
      confirmed:true, idempotencyKey:'SYN-CLEAR', expectedSnapshot:snapshot()}], /不可晚於今天/);
    verify(h, 0);
    // A pending cheque still clears on its due day, without re-entering the details.
    const due = await open(h.state(), midnight + 86400000);
    await due.call('clearReceivableCheque', ar, q.id, {date:tomorrow, bankId:bank, fee:0, feePayer:'company',
      confirmed:true, idempotencyKey:'SYN-CLEAR', expectedSnapshot:due.call('receivableChequeSnapshot', ar)});
    verify(due, 400, tomorrow);
  }
}

(async () => {
  const fixture = await setup();
  await payments(fixture);
  await handover(fixture.seed);
  await cheques(fixture.seed);
  console.log(baseline ? 'K81.6Y reproduced ' + exposedCount + ' invalid postings' : 'PASS K81.7A',
    blockedCount, 'unchanged rejections, Taipei midnight, retries, edits, handover reversals and pending cheques');
})().catch(error => { console.error(error); process.exitCode = 1; });
