'use strict';

// Replay only synthetic K80 snapshots through the candidate's public Store.
const assert = require('node:assert/strict');
const {boot, bank} = require('../.k46-tests/store_fixture.cjs');
const {historicalFixture} = require('./progress.cjs');

function unchanged(h, snapshot) {
  assert.deepEqual(h.state(), snapshot);
  assert.equal(h.commits.length, 0);
  assert.deepEqual(h.prohibited, []);
}

async function blocked(h, snapshot, action, reason) {
  await assert.rejects(action(), reason);
  unchanged(h, snapshot);
}

function rows(h, employee) {
  const matches = x => x.month === '2026-11' && x.employeeId === employee;
  const groups = h.call('monthlyPayrollGroups').filter(matches);
  const pool = h.call('commissionReleasePool').filter(matches);
  assert.equal(groups.length, 1);
  assert.equal(pool.length, 1);
  assert.equal(groups[0].total, 52500);
  assert.equal(pool[0].amount, 52500);
  return {group:groups[0], row:pool[0]};
}

async function main() {
  const {snapshot, employees, project, batch, unbilledSnapshot, draft, oldSource} =
    await historicalFixture(process.argv[2]);

  // Before billing, changing just the note was allowed and recalculated the batch.
  // A billing lock must not mask the history guard.
  function edit(h) {
    const change = {...draft, note:'SYN-CHANGED'};
    return h.call('saveDailyBatch', change, batch, {
      strictRows:true, draftRowKeys:change.lines.map((_, i) => 'SYN-ROW-' + i),
      expectedDailyDraftSnapshot:h.call('dailyDraftSnapshot', change, batch, h.state()),
      expectedDraftPrincipal:'SYN-OWNER'
    });
  }
  const editable = await boot(unbilledSnapshot, oldSource);
  await edit(editable);
  assert.equal(editable.commits.length, 1);
  assert.deepEqual(editable.prohibited, []);
  const unbilled = await boot(unbilledSnapshot);
  unchanged(unbilled, unbilledSnapshot);
  await blocked(unbilled, unbilledSnapshot, () => edit(unbilled), /總價進度/);

  // A quantity edit on the actual line can also recalculate the mixed group.
  function changeQuantity(h) {
    const preview = h.call('dailyUnbilledEditPreview', batch);
    assert.equal(preview.safe, true);
    const group = preview.groups[0];
    const row = group.rows.find(r => r.editable && r.item.pricingType === 'actual');
    assert.equal(Number(row.item.qty), 1);
    return h.call('saveDailyUnbilledItems', batch, {
      expectedFingerprint:preview.fingerprint, additions:[],
      changes:[{groupId:group.groupId, workItemId:row.workItemId, qty:2}]
    });
  }
  const resizable = await boot(unbilledSnapshot, oldSource);
  await changeQuantity(resizable);
  assert.equal(resizable.commits.length, 1);
  assert.deepEqual(resizable.prohibited, []);
  await blocked(unbilled, unbilledSnapshot, () => changeQuantity(unbilled), /總價進度/);
  console.log('PASS K81.1 K80 unbilled actual quantity change rejected without writes');

  const old = await boot(snapshot, oldSource);
  const unpaid = await boot(snapshot);
  unchanged(unpaid, snapshot);
  const {group} = rows(old, employees[0]);
  function switchBasis(h) {
    return h.call('updatePayrollAdjustments', group.key, {
      projectCommissionBases:{[project]:'taxIncluded'},
      expectedAdjustmentSnapshot:h.call('payrollAdjustmentSnapshot', group.key)
    });
  }
  const adjustable = await boot(snapshot, oldSource);
  await switchBasis(adjustable);
  assert.equal(adjustable.commits.length, 1);
  assert.deepEqual(adjustable.prohibited, []);
  await blocked(unpaid, snapshot, () => switchBasis(unpaid), /總價進度/);
  console.log('PASS K81.1 K80 batch edit and payroll basis change rejected without writes');

  // Replay the exact allocation keys K80 could pay. Use both K80 payment
  // routes to construct genuine paid history, without editing any row by hand.
  for (const [i, employeeId] of employees.entries()) {
    const {group, row} = rows(unpaid, employeeId);
    const original = rows(old, employeeId);
    assert.equal(original.row.unlocked, true);
    assert.equal(row.allocationKey, original.row.allocationKey);
    assert.equal(group.paid, 0);
    assert.equal(row.settled, false);
    assert.equal(row.unlocked, false);
    assert.match(row.releaseStatus, /總價進度/);
    const keys = [row.allocationKey];
    const plan = unpaid.call('salaryPaymentPlan', group.key, keys);
    assert.equal(plan.currentPayable, 0);
    assert.equal(plan.available.length, 0);
    assert.equal(plan.allowed, false);
    assert.equal(unpaid.call('projectCommissionSettlementPreview', employeeId, project, keys).allowed, false);
    const payment = {date:'2026-11-05', bankId:bank, fee:0, feePayer:'company',
      paymentMethod:'銀行轉帳', idempotencyKey:'SYN-HIST-' + i};
    const salary = h => h.call('addSalaryPayment', {...payment, payrollId:group.primaryPayrollId,
      amount:52500, commissionSelectionKeys:keys});
    const settlement = h => h.call('addProjectCommissionSettlement', {...payment,
      employeeId, projectId:project, selectionKeys:keys});
    await blocked(unpaid, snapshot, () => salary(unpaid), /尚未收清|總價進度/);
    await blocked(unpaid, snapshot, () => settlement(unpaid), /總價進度/);
    const paid = await (i === 0 ? salary(old) : settlement(old));
    assert.equal(paid.amount, 52500);
    assert.ok(paid.bankTransactionId);
  }
  assert.deepEqual(old.prohibited, []);
  assert.equal(old.commits.length, 2);
  console.log('PASS K81.1 unpaid K80 commissions locked for both salary and project settlement');

  const paidSnapshot = old.state();
  const reopened = await boot(paidSnapshot);
  unchanged(reopened, paidSnapshot);
  for (const employee of employees) {
    const {group, row} = rows(reopened, employee);
    assert.equal(row.settled, true);
    assert.equal(group.paid, 52500);
    assert.equal(reopened.call('salaryPaymentPlan', group.key).currentPayable, 0);
    assert.equal(reopened.call('projectCommissionSettlementPreview', employee, project, [row.allocationKey]).allowed, false);
  }
  unchanged(reopened, paidSnapshot);
  console.log('PASS K81.1 paid K80 records and bank transactions preserved without repeat payment');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
