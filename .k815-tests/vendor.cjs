'use strict';
// Run from the checkout under test. Only the VM exposes private presentation functions.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {boot, newSeed, bank, vendor, record} = require(process.cwd() + '/.k46-tests/store_fixture.cjs');
const baseline = process.argv.includes('--baseline');
const source = fs.readFileSync('assets/js/payables.js', 'utf8').replace('window.KushePayables = {',
  'window.KushePayables = {filters,filteredRows,buildPayablePresentation,buildVendorGroups,vendorGroupMarkup,monthlyPaidPrincipal,');

function view(state, paymentMonth = '', query = '') {
  const before = record(state);
  let kpi;
  const window = {KuSheERPStore:{num:n => Number(n) || 0, getState:() => state},
    KusheKpi:{register:(_, provider) => { kpi = provider; }}, addEventListener() {}};
  vm.runInNewContext(source, {window, document:{addEventListener() {}}});
  const ap = window.KushePayables;
  Object.assign(ap.filters, {paymentMonth, query});
  const models = ap.filteredRows().map(row => ap.buildPayablePresentation(row, state));
  const groups = ap.buildVendorGroups(models, state);
  const html = groups.map(ap.vendorGroupMarkup).join('');
  if (paymentMonth && !query) {
    const total = ap.monthlyPaidPrincipal(state, paymentMonth);
    const rows = kpi.read('paid', {month:paymentMonth}).rows;
    assert.equal(rows.reduce((sum, row) => sum + Number(row.cells[4].replace(/\D/g, '')), 0), total);
    if (!baseline) assert.equal(groups.reduce((sum, group) => sum + group.selectedPaid, 0), total);
  }
  assert.deepEqual(state, before, 'read-only projections');
  return {groups, html};
}

(async () => {
  const h = await boot(newSeed());
  const {payableId} = await h.call('addInventoryReceipt', {material:'material-' + vendor, quantity:10,
    unitPrice:100, date:'2026-11-01', settlementMode:'monthly-tax', idempotencyKey:'stock'});
  const preview = h.call('materialMonthlySettlementPreview', payableId);
  assert.equal(preview.grossAmount, 1050);
  await h.call('closeMaterialMonthlySettlement', payableId, preview.snapshot);
  const pay = {payableId, bankId:bank, date:'2026-11-30', amount:400, fee:15, feePayer:'company', idempotencyKey:'a'};
  const first = await h.call('addPayablePayment', pay);
  assert.equal(view(h.state(), '2026-11').groups[0].outstanding, 650);
  const crossed = h.state();
  crossed.bankTransactions.find(t=>t.id===first.bankTransactionId).date='2026-12-01';
  if (!baseline) assert.deepEqual(record(view(crossed,'2026-11').groups[0].models[0].paymentMonths), ['2026-11']);
  await h.call('addPayablePayment', {...pay, date:'2026-12-02', amount:650, feePayer:'recipient', idempotencyKey:'b'});
  const manual = await h.call('savePayable', {date:'2026-11-19', item:'紅磚 <100> 塊',
    amount:900, category:'材料採購', vendorId:vendor});
  const state = h.state();
  for (const [month, amount] of [['2026-11', 400], ['2026-12', 650]]) {
    const {groups, html} = view(state, month);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].amount, 1050);
    assert.equal(groups[0].paid, 1050);
    assert.equal(groups[0].models[0].source.kind, 'material');
    assert.equal(html.includes('累計已付 $1,050'), !baseline);
    assert.equal(html.includes(month + ' 付款本金 $' + amount), !baseline);
    assert.match(html, /data-mobile-payable-expand/);
  }
  assert.equal(view(state, '2026-10').groups.length, 0);
  const all = view(state).html;
  assert.match(all, />已付 \$1,050</);
  assert.doesNotMatch(all, /累計已付|付款本金/);
  assert.equal((all.match(/紅磚 &lt;100&gt; 塊/g) || []).length, baseline ? 0 : 2, 'title and details');
  assert.ok(all.includes('data-pay="' + manual.id + '"'));
  assert.ok(all.includes('data-payable-more="' + manual.id + '"'));

  // Same vendor, two additional installments. Searching for the manual item limits the subtotal.
  for (const amount of [60, 90]) await h.call('addPayablePayment',
    {...pay, payableId:manual.id, amount, idempotencyKey:'manual-' + amount});
  const multi = h.state();
  const combined = view(multi, '2026-11');
  const selected = view(multi, '2026-11', '紅磚');
  if (!baseline) {
    assert.equal(combined.groups[0].selectedPaid, 550);
    assert.equal(selected.groups[0].selectedPaid, 150);
  }
  // Duplicate evidence must not amplify the selected month's principal.
  const payment = state.payments.find(p => p.id === first.id);
  state.payments.push({...payment, id:'other-payment', payableId:manual.id});
  assert.equal(view(state, '2026-11').groups[0].models.length, baseline ? 2 : 1);
  assert.deepEqual(h.prohibited, []);
  console.log('Vendor payment months, manual item and shared bank transaction passed. Baseline =', baseline);
})().catch(error => {console.error(error); process.exitCode = 1;});
