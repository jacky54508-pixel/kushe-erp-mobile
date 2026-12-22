'use strict';
// Exercise the actual Store in its isolated in-memory transport. The parent
// comparison intentionally loads all Store code and fixtures from the cwd.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {boot, newSeed, bank, source, record} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');

const day = '2026-12-03', tomorrow = '2026-12-04', month = day.slice(0, 7);
const A = 'SYN-SITE-A', B = 'SYN-SITE-B', E = 'SYN-WORKER-1', F = 'SYN-WORKER-2';
const seed = newSeed();
for (const [id, dailyRate] of [[E, 2400], [F, 1600]]) {
  seed.employees.push({...seed.employees[0], id, name: id, dailyRate, hourlyRate: dailyRate / 8});
}
for (const id of [A, B]) seed.projects.push({...seed.projects[0], id, name: id});
const byEmployee = (h, id = E) => h.call('monthlyPayrollGroups').find(g => g.employeeId === id && g.month === month);
const totalFor = (list, id, date) => list.filter(a => a.employee === id && a.date === date)
  .reduce((sum, row) => sum + row.amount, 0);

function draft({sites = [A], staff = [E], date = day, qty = 0.5, mode = 'daily', commission = false} = {}) {
  const lines = sites.map(project => ({
    project, house: 'SYN-1', item: 'SYN-WORK', itemName: 'SYN-WORK', unit: '式', qty: '1',
    inputPrice: 10000, unitPrice: 10000, taxMode: '未稅', billable: true, sourceType: 'manual',
    pricingType: 'actual', workItemId: ''
  }));
  const workRates = Object.fromEntries(staff.map(id => [id, String((id === E ? 2400 : 1600) / (mode === 'hourly' ? 8 : 1))]));
  return {
    date, employeeIds: staff, lines, workRates, workMode: mode, workQty: qty, workOnly: !sites.length,
    commissionEnabled: commission, note: 'Synthetic wage test',
    ...(commission && {commissionRateRule: 'agreed-percent-v1', commissionRates: {[E]: '10'}})
  };
}
function edited(h, batch, patch) {
  const values = draft(patch);
  for (const line of values.lines) {
    const log = h.state().dailyLogs.find(l => l.batchId === batch && l.project === line.project);
    line.workItemId = log.items[0].workItemId;
  }
  return values;
}
function save(h, d, batch = '', snapshot = h.call('dailyDraftSnapshot', d, batch)) {
  return h.call('saveDailyBatch', d, batch, {
    strictRows: true, draftRowKeys: d.lines.map((_, i) => 'SYN-ROW-' + i),
    expectedDailyDraftSnapshot: snapshot, expectedDraftPrincipal: 'SYN-OWNER'
  });
}
async function unchanged(h, action, reason) {
  const before = h.state(), commits = h.commits.length;
  await assert.rejects(async () => action(), reason);
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, commits);
  assert.deepEqual(h.prohibited, []);
}
async function baseline() {
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'd0789dc4be92ac37fd1bcb38df341606f5df6c793ea6775dedc0291cf316b261');
  const h = await boot(seed);
  await save(h, draft());
  await save(h, draft({sites: [B]}));
  assert.equal(byEmployee(h).baseSalary, 1200);
  const b = h.state().dailyLogs.find(l => l.project === B);
  assert.deepEqual([b.workMode, b.workQty, b.workRate, b.isPrimaryWork], ['none', 0, 0, false]);
  assert.deepEqual(h.prohibited, []);
  console.log('Reproduced K81.6C two half-day entries with only 1200 in wages');
}

let previews = 0, comparisons = 0;
function read(h, d, batch = '') {
  const before = h.state(), commits = h.commits.length;
  const result = record(h.call('dailyWagePreview', d, batch));
  assert.deepEqual(record(h.call('dailyWagePreview', d, batch)), result);
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, commits);
  assert.deepEqual(h.prohibited, []);
  previews++;
  return result;
}
// Expectations are independent of the preview and are checked again against
// the persisted synthetic attendance. Existing pay excludes fuel and commission.
async function compare(h, d, expected, batch = '') {
  const p = read(h, d, batch);
  const actual = p.rows.map(r => [r.employeeId, r.existing, r.replaced, r.requested, r.credited, r.after]);
  assert.deepEqual(actual, expected);
  assert.equal(p.editing, Boolean(batch));
  assert.equal(p.blocked, false);
  assert.equal(p.requested, expected.reduce((n, r) => n + r[3], 0));
  assert.equal(p.credited, expected.reduce((n, r) => n + r[4], 0));
  assert.equal(p.needsConfirmation, expected.some(r => r[3] > r[4]));
  for (const r of p.rows) {
    assert.equal(r.name, r.employeeId);
    assert.equal(r.suppressed, r.requested > r.credited);
    assert.equal(r.existing, totalFor(h.state().attendance, r.employeeId, d.date));
  }
  const saved = await save(h, d, batch);
  const state = h.state();
  const ids = new Set(state.dailyLogs.filter(l => l.batchId === saved).map(l => l.id));
  const committed = state.attendance.filter(a => a.sourceType === 'daily-log' && ids.has(a.sourceId));
  for (const row of p.rows) {
    assert.equal(totalFor(committed, row.employeeId, d.date), row.credited);
    assert.equal(totalFor(state.attendance, row.employeeId, d.date), row.after);
  }
  assert.deepEqual(h.prohibited, []);
  comparisons++;
  return saved;
}

async function employeesAndDates() {
  for (const site of [A, B]) {
    const h = await boot(seed);
    await compare(h, draft(), [[E, 0, 0, 1200, 1200, 1200]]);
    await compare(h, draft({sites: [site]}), [[E, 1200, 0, 1200, 0, 1200]]);
    assert.equal(byEmployee(h).baseSalary, 1200);
    await compare(h, draft({sites: [B], staff: [E, F]}),
      [[E, 1200, 0, 1200, 0, 1200], [F, 0, 0, 800, 800, 800]]);
    await compare(h, draft({date: tomorrow, sites: [B, A], qty: 1}),
      [[E, 0, 0, 2400, 2400, 2400]]);
    assert.equal(byEmployee(h).baseSalary, 3600);
    assert.equal(byEmployee(h, F).baseSalary, 800);
    assert.equal(h.state().attendance.filter(a => a.employee === E && a.date === tomorrow).length, 1);
  }
  const h = await boot(seed);
  await compare(h, draft({sites: [A], mode: 'hourly', qty: 4}), [[E, 0, 0, 1200, 1200, 1200]]);
  await compare(h, draft({sites: [B], mode: 'hourly', qty: 4}), [[E, 1200, 0, 1200, 1200, 2400]]);
  await compare(h, draft(), [[E, 2400, 0, 1200, 1200, 3600]]);
  const off = draft({mode: 'none', qty: 0});
  const p = read(h, off);
  assert.equal(p.needsConfirmation, false);
  assert.equal(p.credited, 0);
  await save(h, off);
  assert.equal(byEmployee(h).baseSalary, 3600);
  const missing = draft();
  delete missing.workQty;
  const incomplete = read(h, missing);
  assert.equal(incomplete.credited, 0);
  assert.equal(incomplete.blocked, true);
  assert.equal(incomplete.rows[0].invalid, true);
  assert.equal(incomplete.needsConfirmation, false);
  await unchanged(h, () => save(h, missing), /有效的點工/);
  const rounding = draft({date: tomorrow, staff: [E, F]});
  rounding.workRates = {[E]: '2401', [F]: '1601'};
  await compare(h, rounding, [[E, 0, 0, 1201, 1201, 1201], [F, 0, 0, 801, 801, 801]]);
  const master = draft({date: tomorrow, staff: [E, F], mode: 'hourly', qty: 2.5});
  delete master.workRates;
  await compare(h, master, [[E, 1201, 0, 750, 750, 1951], [F, 801, 0, 500, 500, 1301]]);
  master.workRate = '400';
  await compare(h, master, [[E, 1951, 0, 1000, 1000, 2951], [F, 1301, 0, 1000, 1000, 2301]]);
}
async function edits() {
  const h = await boot(seed);
  const first = await save(h, draft());
  const second = await save(h, draft({sites: [B], date: tomorrow}));
  await compare(h, edited(h, first, {qty: 1}), [[E, 1200, 1200, 2400, 2400, 2400]], first);
  await compare(h, edited(h, second, {sites: [B], date: day}), [[E, 2400, 0, 1200, 0, 2400]], second);
  assert.equal(totalFor(h.state().attendance, E, tomorrow), 0);
  await compare(h, edited(h, first, {date: tomorrow}), [[E, 0, 0, 1200, 1200, 1200]], first);
  assert.equal(totalFor(h.state().attendance, E, day), 0);
  // Returning to a day with only a non-primary log must not suppress pay.
  await compare(h, edited(h, first, {}), [[E, 0, 0, 1200, 1200, 1200]], first);
}
async function workOnlyAndStale() {
  const h = await boot(seed), repair = draft({sites: []});
  const future = draft({sites: [B]});
  const old = h.call('dailyDraftSnapshot', future, '');
  await compare(h, repair, [[E, 0, 0, 1200, 1200, 1200]]);
  await unchanged(h, () => save(h, future, '', old), /薪資來源已更新/);
  await compare(h, future, [[E, 1200, 0, 1200, 0, 1200]]);
  const p = read(h, repair);
  assert.equal(p.blocked, true);
  assert.equal(p.rows[0].suppressed, true);
  assert.equal(p.needsConfirmation, false);
  assert.equal(p.credited, 0);
  await unchanged(h, () => save(h, repair), /已有日薪/);
  const mixed = draft({sites: [], staff: [F, E]});
  const review = read(h, mixed);
  assert.equal(review.blocked, true);
  assert.equal(review.needsConfirmation, false);
  assert.deepEqual(review.rows.map(r => r.suppressed), [false, true]);
  await unchanged(h, () => save(h, mixed), /已有日薪/);
  await compare(h, draft({sites: [], mode: 'hourly', qty: 2}), [[E, 1200, 0, 600, 600, 1800]]);
}
async function paymentEvidence() {
  const first = await boot(seed);
  const batch = await save(first, draft({commission: true}));
  await first.call('updatePayrollAdjustments', byEmployee(first).key, {manualFuel: 300});
  const copy = first.state();
  copy.attendance.find(a => a.employee === E).fuel = 120;
  const employeePayroll = copy.payroll.find(r => r.employee === E);
  employeePayroll.fuel += 120;
  employeePayroll.total += 120;
  const h = await boot(copy);
  const g = byEmployee(h);
  assert.deepEqual([g.baseSalary, g.fuel, g.commission, g.total], [1200, 420, 1000, 2620]);
  const future = draft({sites: [B]});
  assert.equal(read(h, future).rows[0].existing, 1200);
  const changes = edited(h, batch, {commission: true, qty: 1});
  const stale = h.call('dailyDraftSnapshot', future, '');
  await h.call('addSalaryPayment', {date: tomorrow, payrollId: g.primaryPayrollId, amount: 1620,
    fee: 15, feePayer: 'company', bankId: bank, idempotencyKey: 'SYN-WAGE-PAYMENT'});
  const before = h.state();
  assert.equal(before.banks.find(b => b.id === bank).balance, 18365);
  read(h, changes, batch);
  await unchanged(h, () => save(h, changes, batch), /薪資付款/);
  await unchanged(h, () => save(h, future, '', stale), /薪資來源已更新/);
  assert.deepEqual(h.state(), before);
}

async function run() {
  if (process.argv.includes('--baseline')) return baseline();
  await employeesAndDates();
  await edits();
  await workOnlyAndStale();
  await paymentEvidence();
  console.log('PASS', previews, 'read-only wage previews and', comparisons, 'synthetic save comparisons');
}
run().catch(error => {console.error(error.stack); process.exitCode = 1;});
