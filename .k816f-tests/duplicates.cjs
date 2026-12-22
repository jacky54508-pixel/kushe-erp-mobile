'use strict';
// Both modes run entirely on the synthetic in-memory Store from the checkout under test.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const {newSeed, boot, bank, vendor, otherVendor, record} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');
const source = fs.readFileSync('assets/js/payables.js', 'utf8');
const seed = newSeed(), project = seed.projects[0].id, otherProject = 'SYN-SECOND-SITE';
seed.projects.push({...seed.projects[0], id: otherProject});
const date = '2026-12-02', item = '合成外包甲棟', amount = 1500;
const manual = {date, item, amount: String(amount), vendorId: vendor, projectId: project, category: '外包／協力廠商'};
const cost = {date, description: item, amount: String(amount), vendor, project, category: '外包', createPayable: true};
const payment = (payableId, n, key, fee = 0) => ({
  date: '2026-12-09', bankId: bank, payableId, amount: String(n), fee: String(fee),
  feePayer: 'company', paymentMethod: '銀行轉帳', idempotencyKey: key
});
const post = (h, ...args) => h.call('addPayablePayment', payment(...args));
function verifyBank(h, expected) {
  const s = h.state(), rows = s.bankTransactions.filter(t => t.sourceType === 'payable_payment');
  assert.equal(rows.length, expected.length);
  assert.equal(s.payments.length, expected.length);
  assert.equal(s.banks.find(b => b.id === bank).balance, 20000 - expected.reduce((n, v) => n + v, 0));
  const ascending = (a, b) => a - b;
  assert.deepEqual(rows.map(t => t.amount).sort(ascending), [...expected].sort(ascending));
  for (const p of s.payments) {
    const matched = rows.filter(t => t.id === p.bankTransactionId && t.sourceId === p.id);
    assert.equal(matched.length, 1);
    assert.equal(matched[0].payableId, p.payableId);
    assert.equal(matched[0].amount, p.actualDebit);
  }
  assert.deepEqual(h.prohibited, []);
}
async function blocked(h, action, message) {
  const before = h.state(), count = h.commits.length;
  await assert.rejects(action, message);
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, count);
}
async function baseline() {
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '27e938ba55707c5636b7602da22774eac3c17e5b281d50bf5a641eb82fcb09d1');
  const h = await boot(seed);
  const a = await h.call('savePayable', manual);
  const b = await h.call('saveProjectCost', cost);
  assert.notEqual(a.id, b.payableId);
  assert.equal(h.state().payables.length, 2);
  await post(h, a.id, 1500, 'SYN-MANUAL');
  await post(h, b.payableId, 1500, 'SYN-COST');
  verifyBank(h, [1500, 1500]);
  console.log('Reproduced K81.6E two independent 1500 payments for one synthetic subcontract, total 3000');
}

let review, checks = 0;
function expect(h, request, expected) {
  const before = h.state(), count = h.commits.length;
  const draft = structuredClone(request), state = h.call('getState');
  const result = record(review(state, draft));
  assert.deepEqual(record(review(state, draft)), result, 'repeated reads must agree');
  assert.deepEqual(draft, request);
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, count);
  assert.deepEqual(h.prohibited, []);
  assert.equal(result.matches.length, expected.length, JSON.stringify({request, matches: result.matches}));
  for (const [id, paid, level = 'same'] of expected) {
    const candidate = result.matches.find(m => m.id === id);
    assert.ok(candidate, 'candidate is missing');
    const row = before.payables.find(p => p.id === id);
    assert.deepEqual([candidate.number, candidate.amount, candidate.paid, candidate.outstanding, candidate.level],
      [row.payableNo, amount, paid, paid === null ? null : amount - paid, level]);
    assert.equal(Boolean(candidate.unverified), paid === null);
  }
  checks++;
}
const manualRequest = (extra = {}) => ({kind: 'manual', values: {...manual, ...extra}});
const costRequest = (extra = {}, costId = '') => ({kind: 'cost', costId, values: {...cost, ...extra}});
const payRequest = (payableId, paymentId = '') => ({
  kind: paymentId ? 'editPayment' : 'payment', payableId, paymentId,
  values: payment(payableId, 600, 'SYN-REVIEW', 15)
});

async function manualFirst() {
  const h = await boot(seed);
  expect(h, manualRequest(), []);
  expect(h, costRequest(), []);
  const a = await h.call('savePayable', manual);
  expect(h, manualRequest(), [[a.id, 0]]);
  expect(h, costRequest(), [[a.id, 0]]);
  expect(h, payRequest(a.id), []); // The current payable is never its own duplicate.
  await post(h, a.id, 1500, 'SYN-SETTLED');
  verifyBank(h, [1500]);
  expect(h, costRequest(), [[a.id, 1500]]);
  expect(h, manualRequest({item: '合成外包乙棟'}), [[a.id, 1500, 'similar']]);
  const b = await h.call('saveProjectCost', cost);
  expect(h, costRequest({}, b.id), [[a.id, 1500]]);
  // A mismatched pointer must not hide either of the candidate bills.
  const broken = h.state();
  broken.projectCosts.find(c => c.id === b.id).payableId = a.id;
  expect(await boot(broken), costRequest({}, b.id), [[a.id, 1500], [b.payableId, 0]]);
  expect(h, payRequest(b.payableId), [[a.id, 1500]]);
  expect(h, manualRequest(), [[a.id, 1500], [b.payableId, 0]]);
  verifyBank(h, [1500]); // All review calls leave the other AP and bank untouched.
}

async function linkedFirst() {
  const h = await boot(seed);
  const c = await h.call('saveProjectCost', cost);
  expect(h, costRequest({}, c.id), []);
  const edited = await h.call('saveProjectCost', {...cost, note: 'SYN-NOTE'}, c.id);
  assert.equal(edited.payableId, c.payableId);
  assert.equal(h.state().payables.length, 1);
  expect(h, costRequest(), [[c.payableId, 0]]);
  const p = await post(h, c.payableId, 600, 'SYN-PARTIAL', 15);
  verifyBank(h, [615]);
  expect(h, manualRequest(), [[c.payableId, 600]]);
  // A paid header without supporting payment records cannot establish a balance.
  const incomplete = h.state();
  incomplete.payments = [];
  expect(await boot(incomplete), manualRequest(), [[c.payableId, null]]);
  const missingDebit = h.state();
  missingDebit.bankTransactions = [];
  expect(await boot(missingDebit), manualRequest(), [[c.payableId, null]]);
  expect(h, payRequest(c.payableId, p.id), []);
  const m = await h.call('savePayable', manual);
  // Other APs equal to the proposed instalment or bank debit must not match.
  for (const n of [600, 615, 900]) await h.call('savePayable', {...manual, amount: String(n)});
  expect(h, payRequest(m.id), [[c.payableId, 600]]);
  expect(h, payRequest(c.payableId, p.id), [[m.id, 0]]);
  await blocked(h, () => post(h, m.id, 600, 'SYN-PARTIAL', 15), /識別碼/);
  await h.call('updatePayablePayment', p.id, {date: '2026-12-10', bankId: bank, amount: 700, fee: 10});
  verifyBank(h, [710]);
  expect(h, payRequest(m.id), [[c.payableId, 700]]);
  await h.call('deletePayablePayment', p.id);
  verifyBank(h, []);
  expect(h, payRequest(m.id), [[c.payableId, 0]]);
  await blocked(h, () => post(h, c.payableId, 600, 'SYN-PARTIAL', 15), /沖回/);
}

async function distinctRows() {
  const h = await boot(seed);
  const a = await h.call('savePayable', manual);
  const name = seed.vendors.find(v => v.id === vendor).name;
  assert.equal(seed.vendors.find(v => v.id === otherVendor).name, name);
  expect(h, manualRequest({vendorId: '', payeeName: name}), [[a.id, 0, 'similar']]);
  expect(h, manualRequest({vendorId: '', payeeName: '合成另一廠商'}), []);
  expect(h, manualRequest({projectId: ''}), [[a.id, 0, 'similar']]);
  for (const patch of [
    {vendor: otherVendor}, {project: otherProject}, {category: '運費'},
    {amount: '1600'}, {date: '2026-12-03'}, {createPayable: false}
  ]) expect(h, costRequest(patch), []);
  for (const patch of [
    {vendorId: otherVendor}, {projectId: otherProject}, {category: '材料採購'}
  ]) expect(h, manualRequest(patch), []);
  expect(h, costRequest({description: '合成外包另一項目'}), [[a.id, 0, 'similar']]);
  const other = await h.call('savePayable', {...manual, category: '材料採購'});
  expect(h, payRequest(other.id), []);
  expect(h, payRequest(a.id), []);
  const standalone = await h.call('saveProjectCost', {...cost, createPayable: false});
  expect(h, costRequest({}, standalone.id), [[a.id, 0]]);
  verifyBank(h, []);
}

async function equalInstalments() {
  const h = await boot(seed), m = await h.call('savePayable', manual);
  const p = await post(h, m.id, 750, 'SYN-FIRST');
  const replay = await post(h, m.id, 750, 'SYN-FIRST');
  assert.equal(p.id, replay.id);
  verifyBank(h, [750]);
  expect(h, payRequest(m.id, p.id), []);
  expect(h, {...payRequest(m.id), values: payment(m.id, 750, 'SYN-SECOND')}, []);
  const second = await post(h, m.id, 750, 'SYN-SECOND');
  assert.notEqual(second.id, p.id);
  await blocked(h, () => post(h, m.id, 1, 'SYN-OVER'), /未付金額/);
  verifyBank(h, [750, 750]);
  expect(h, costRequest(), [[m.id, 1500]]);
}

async function run() {
  if (process.argv.includes('--baseline')) return baseline();
  const window = {KuSheERPStore: {num: n => Number(n) || 0}, KusheKpi: {register() {}}, addEventListener() {}};
  vm.runInNewContext(source, {window, document: {addEventListener() {}}}, {filename: 'payables.js', timeout: 2000});
  review = window.KusheSubcontract.review;
  await manualFirst();
  await linkedFirst();
  await distinctRows();
  await equalInstalments();
  console.log('PASS', checks, 'read-only subcontract reviews, two entry paths, settled/partial, edits, IDs, fees, replays and reversals');
}
run().catch(error => {console.error(error.stack); process.exitCode = 1;});
