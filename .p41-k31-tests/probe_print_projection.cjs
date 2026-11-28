'use strict';
// Exact-source read-only projection evidence. Not browser/persistence/writer proof.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const child = require('node:child_process');
const assert = require('node:assert/strict');
const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const root = path.resolve(option('--root', path.resolve(__dirname, '..')));
const python = option('--python', process.env.PYTHON || 'python');
const fixtures = JSON.parse(child.execFileSync(python, [path.join(root, '.p41-k31-tests/fixture.py')], {
  encoding: 'utf8', env: {...process.env, PYTHONDONTWRITEBYTECODE: '1'}}));
const files = ['assets/js/erp-store.js', 'assets/js/billing-adjustment-print.js',
  'assets/js/billing-print.js', 'assets/js/billing-bundle-print.js'];
const sources = Object.fromEntries(files.map(name => [name, fs.readFileSync(path.join(root, name), 'utf8')]));
const report = {schema: 'k31-exact-source-readonly-print-projection-v1', browserTest: false,
  persistenceTest: false, writerTest: false, productionDataTouched: false,
  fixtureMethod: 'synthetic immutable events built from actual Store preview; browser suite separately creates events through real durable writers',
  sources: Object.fromEntries(files.map(name => [name, crypto.createHash('sha256').update(sources[name]).digest('hex')])),
  checks: [], cases: [], failures: []};
const copy = value => JSON.parse(JSON.stringify(value));
const KEYS = ['untaxed', 'tax', 'grossTotal', 'retention', 'receivable'];
const amountView = value => ({salesAmount: value.untaxed, taxAmount: value.tax,
  totalAmount: value.grossTotal, retentionAmount: value.retention, receivableAmount: value.receivable});
const zeros = () => Object.fromEntries(KEYS.map(key => [key, 0]));
function check(name, body) {
  try {body(); report.checks.push({name, passed: true});}
  catch (error) {report.checks.push({name, passed: false}); report.failures.push({name, message: error.message, stack: error.stack});}
}
async function scenario(name, body) {
  const failureCount = report.failures.length;
  try {await body(); report.cases.push({name, passed: report.failures.length === failureCount});}
  catch (error) {report.cases.push({name, passed: false}); report.failures.push({name, message: error.message, stack: error.stack});}
}
async function load(data) {
  assert.equal(data.meta.k30Synthetic, true);
  const values = new Map(), writes = [];
  const storage = {getItem: key => values.get(key) ?? null,
    setItem: (key, value) => {writes.push(['set', key]); values.set(key, String(value));},
    removeItem: key => {writes.push(['remove', key]); values.delete(key);},
    get length() {return values.size;}};
  const sandbox = {console, Intl, Date, JSON, Math, Number, Boolean, String, Array, Object, Map, Set, WeakSet,
    Promise, RegExp, Error, TypeError, Blob, TextEncoder, TextDecoder, URL, structuredClone, crypto: crypto.webcrypto,
    setTimeout, clearTimeout, localStorage: storage, sessionStorage: storage, navigator: {},
    location: {hostname: '127.0.0.1', href: 'http://127.0.0.1/fixture.html'},
    dispatchEvent() {}, addEventListener() {}, removeEventListener() {},
    CustomEvent: class {constructor(type, options) {this.type = type; Object.assign(this, options);}},
    KUSHE_PHASE1_CONFIG: {},
    KusheAuthGate: {session: () => ({access_token: 'SYN-K30-LOCAL-ONLY'}), user: () => ({id: 'SYN-K30-OWNER'}),
      companyContext: () => ({userId: 'SYN-K30-OWNER', companyId: 'SYN-K30-COMPANY', role: 'owner', status: 'active', shadowVerified: true})},
    KusheCloudSync: {billingAllowanceWriteReadiness: () => ({ready: true, capability: 'billing-allowances-v2', reason: 'synthetic only'})}};
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);
  for (const name of files) vm.runInContext(sources[name], context, {timeout: 5000, filename: name});
  const store = sandbox.KuSheERPStore;
  await store.loadEphemeralSnapshot(copy(data), {userId: 'SYN-K30-OWNER', syncVersion: 1});
  writes.length = 0;
  return {sandbox, context, store, helper: sandbox.KusheBillingAdjustmentPrint, writes};
}
async function install(env, data) {
  await env.store.loadEphemeralSnapshot(copy(data), {userId: 'SYN-K30-OWNER', syncVersion: 1});
  env.writes.length = 0;
}
function eventFromPreview(env, input, id = 'SYN-K31-ALLOWANCE-A') {
  const preview = copy(env.store.billingAllowancePreview(input));
  assert.equal(preview.allowed, true, JSON.stringify(preview.blockers));
  return {schema: 'kushe.billing.allowances.v1', id, eventType: 'post', reverseOf: '',
    ...Object.fromEntries(['date', 'reason', 'reference', 'scope', 'billingId', 'externalDocumentId',
      'externalDocumentRevision', 'sourceBillingIds', 'approvedGrossReduction', 'allocations',
      'invoiceEvidence'].map(key => [key, preview[key]])),
    idempotencyKey: id + '-KEY', intentFingerprint: 'SYN-K31-READONLY-FIXTURE-INTENT',
    sourceSnapshot: preview.snapshot, companyId: 'SYN-K30-COMPANY', createdBy: 'SYN-K30-OWNER',
    createdAt: '2026-10-20T03:04:05.000Z'};
}
async function addEvent(env, input, id) {
  const event = eventFromPreview(env, input, id), state = copy(env.store.getState());
  (state.meta.billingAllowances ||= []).push(event);
  await install(env, state);
  assert.equal(env.store.billingFinancialState(event.sourceBillingIds[0]).valid, true);
  return event;
}
function createGroup(env) {
  const ids = fixtures.ids.slice(0, 2), ctx = copy(env.store.externalBillingContext(ids));
  const sources = ctx.sources;
  const keys = [...KEYS, 'received', 'outstanding', 'retentionReceived', 'retentionOutstanding', 'pendingCheque', 'availableToCollect'];
  const totals = Object.fromEntries(keys.map(key => [key, sources.reduce((sum, source) => sum + (source.document.anchors[key] ?? source.settlement[key]), 0)]));
  return {schema: 'kushe-external-billing-group-v2', id: 'SYN-K31-SAVED-GROUP', revision: 1,
    status: 'active', sourceIds: ids, targetBillingId: ids[0], customerId: sources[0].document.customerId,
    customerName: sources[0].document.customerName, displayProjectName: sources[0].document.projectName,
    documentDate: '2026-10-20', note: 'SYN-K31 public saved document', history: [],
    sourceSnapshots: sources.map(source => source.document), settlementSnapshots: sources.map(source => source.settlement),
    totals, detailMode: 'unified', unified: {taxMode: '未稅', reason: 'SYN-K31 original work scope',
      lines: sources.flatMap(source => source.document.originalLines.map(line => ({house: line.house, item: line.item,
        unit: line.unit, qty: line.qty, price: line.price, amount: Math.round(line.qty * line.price)}))),
      total: totals.untaxed, target: totals.untaxed}};
}
function snapshot(env) {return JSON.stringify(env.store.getState());}
function verifyReadOnly(env, before, name) {
  check(name + ': actual published Store and storage remain exact', () => {
    assert.equal(snapshot(env), before); assert.deepEqual(env.writes, []);
  });
}
function assertFive(actual, expected) {assert.deepEqual(copy(actual), expected);}

(async () => {
  await scenario('no-history-legacy-and-quotation-compatibility', async () => {
    const env = await load(fixtures.states['legacy-consumers']), before = snapshot(env);
    for (const id of fixtures.ids) check(id + ': clean original has no adjustment carrier', () => assert.equal(env.helper.forBilling(id), null));
    check('legacy issued source without invoice preserves the exact K30 document-protection refusal', () => {
      assert.equal(env.helper.forBilling('SYN-K30-LEGACY-MISSING-INVOICE-BILL'), null);
      const row = env.store.getState().billings.find(row => row.id === 'SYN-K30-LEGACY-MISSING-INVOICE-BILL');
      const message = fn => {try {fn(); return '';} catch (error) {return error.message;}};
      const current = message(() => env.sandbox.KusheBillingPrint.buildExternalView(row));
      const baseline = child.execFileSync('git', ['show', 'fdc581d5c8ec36b7c41d33263e0f71ed37ba82bf:assets/js/billing-print.js'], {cwd: root, encoding: 'utf8'});
      vm.runInContext(baseline, env.context, {filename: 'published-K30-billing-print.js'});
      const old = message(() => env.sandbox.KusheBillingPrint.buildExternalView(row));
      vm.runInContext(sources['assets/js/billing-print.js'], env.context, {filename: 'candidate-billing-print.js'});
      assert(old); assert.equal(current, old);
    });
    const quote = {id: 'SYN-K31-QUOTE', number: 'SYN-K31-QUOTE-NO', date: '2026-10-20',
      amount: 100, tax: 5, grossTotal: 105, total: 105, taxMode: '未稅', pricingMode: 'lump_sum',
      publicNote: 'SYN-K31-QUOTE-NOTE', lines: [{item: 'SYN-K31-QUOTE-ITEM', note: 'scope note', unit: '式', qty: 1, price: 100, amount: 100}]};
    const oldQuote = copy(env.sandbox.KusheQuotationPrint.buildExternalView(quote));
    await addEvent(env, fixtures.inputs[0]);
    const after = snapshot(env);
    check('billing allowance never changes quotation projection', () => assert.deepEqual(copy(env.sandbox.KusheQuotationPrint.buildExternalView(quote)), oldQuote));
    verifyReadOnly(env, after, 'quotation after unrelated allowance');
    assert(before !== after);
  });
  await scenario('single-current-original-and-private-whitelist', async () => {
    const env = await load(fixtures.states.standard);
    const originalView = copy(env.sandbox.KusheBillingPrint.buildExternalView(env.store.getState().billings.find(row => row.id === fixtures.ids[0])));
    await addEvent(env, fixtures.inputs[0]);
    const before = snapshot(env), result = copy(env.helper.forBilling(fixtures.ids[0]));
    check('single original adjustment and effective use independent five-field oracle', () => {
      assertFive(result.original, fixtures.originals[0]); assertFive(result.adjustment, fixtures.reductions[0]); assertFive(result.effective, fixtures.effective[0]);
      assert.equal(result.eventCount, 1); assert.equal(result.adjustmentDate, '2026-10-20'); assert.equal(result.hasActiveAllowance, true);
    });
    check('settlement retains actual 40000 collected and 50000 outstanding', () => assert.deepEqual(result.settlement,
      {received: 40000, outstanding: 50000, retentionReceived: 0, retentionOutstanding: 4500, pendingChequeReserved: 0, available: 50000}));
    const view = copy(env.sandbox.KusheBillingPrint.buildExternalView(env.store.getState().billings.find(row => row.id === fixtures.ids[0])));
    check('original view money and work rows are unchanged; adjustment is separate', () => {
      const {billingAdjustment, ...plain} = view; assert.deepEqual(plain, originalView); assert.deepEqual(billingAdjustment, result);
    });
    check('current display selects effective; original edition selects original', () => {
      assertFive(env.helper.displayAmounts(view), fixtures.effective[0]);
      const original = env.helper.forBilling(fixtures.ids[0], {edition: 'original'});
      assertFive(env.helper.displayAmounts({...view, billingAdjustment: original}), fixtures.originals[0]);
      assertFive(original.effective, fixtures.effective[0]);
    });
    check('public adjustment excludes raw private evidence and unknown fields', () => {
      const clean = copy(env.helper.validate({...result, reason: 'SYN-PRIVATE', reference: 'SYN-PRIVATE', allocations: ['SYN-PRIVATE']}));
      assert.deepEqual(clean, result); assert(!JSON.stringify(clean).includes('SYN-PRIVATE'));
    });
    for (const mutate of [p => p.effective.grossTotal++, p => p.settlement.outstanding++, p => p.settlement.pendingChequeReserved = 1,
      p => p.adjustment.untaxed = -1, p => p.eventCount = 0, p => p.adjustmentDate = '2026-02-30', p => p.edition = 'unknown']) {
      const bad = copy(result); mutate(bad);
      check('malformed print projection is refused: ' + mutate.toString(), () => assert.throws(() => env.helper.validate(bad)));
    }
    check('projection cannot attach to different original amounts', () => assert.throws(() => env.helper.validate(result, fixtures.originals[1])));
    verifyReadOnly(env, before, 'single projection');
  });
  await scenario('unpaid-retention-and-no-invoice', async () => {
    const env = await load(fixtures.states.standard);
    for (const index of [1, 2]) await addEvent(env, fixtures.inputs[index], 'SYN-K31-EVENT-' + index);
    const before = snapshot(env), b = copy(env.helper.forBilling(fixtures.ids[1])), c = copy(env.helper.forBilling(fixtures.ids[2]));
    check('unpaid principal stays unpaid and collected retention is independent', () => {
      assertFive(b.effective, fixtures.effective[1]); assert.equal(b.settlement.received, 0);
      assert.equal(b.settlement.outstanding, 72000); assert.equal(b.settlement.retentionReceived, 1000); assert.equal(b.settlement.retentionOutstanding, 2600);
    });
    check('no-invoice adjustment never fabricates tax', () => {assertFive(c.effective, fixtures.effective[2]); assert.equal(c.effective.tax, 0);});
    verifyReadOnly(env, before, 'unpaid/no-invoice projection');
  });
  await scenario('reversal-and-double-reversal-fail-closed', async () => {
    const env = await load(fixtures.states.standard), event = await addEvent(env, fixtures.inputs[0]);
    let state = copy(env.store.getState());
    const reverse = {...copy(event), id: 'SYN-K31-REVERSAL', idempotencyKey: 'SYN-K31-REVERSAL-KEY',
      eventType: 'reverse', reverseOf: event.id, date: '2026-10-21'};
    state.meta.billingAllowances.push(reverse); await install(env, state);
    const before = snapshot(env), result = copy(env.helper.forBilling(fixtures.ids[0]));
    check('reversal restores original amount exactly without deleting history', () => {
      assertFive(result.effective, fixtures.originals[0]); assertFive(result.adjustment, zeros());
      assert.equal(result.eventCount, 2); assert.equal(result.adjustmentDate, '2026-10-21'); assert.equal(result.hasActiveAllowance, false);
    });
    state = copy(env.store.getState()); state.meta.billingAllowances.push({...reverse, id: 'SYN-K31-SECOND-REVERSAL', idempotencyKey: 'SYN-K31-SECOND-KEY'});
    const original = env.sandbox.KuSheERPStore;
    env.sandbox.KuSheERPStore = {...original, getState: () => state};
    check('actual Store rejects double reversal; print cannot fall back to original', () => assert.throws(() => env.helper.forBilling(fixtures.ids[0])));
    env.sandbox.KuSheERPStore = original;
    verifyReadOnly(env, before, 'reversal projection');
  });
  await scenario('malformed-ledger-and-source-mismatch-fail-closed', async () => {
    const env = await load(fixtures.states.standard); await addEvent(env, fixtures.inputs[0]);
    const before = snapshot(env), actual = env.sandbox.KuSheERPStore;
    for (const [name, mutate] of [
      ['ledger-shape', state => state.meta.billingAllowances = {}],
      ['receivable-source', state => state.meta.billingAllowances[0].allocations[0].receivableId = 'SYN-WRONG'],
      ['original-alias', state => state.billings.find(row => row.id === fixtures.ids[0]).preTaxAmount++],
      ['duplicate-receivable', state => state.receivables.push({...state.receivables.find(row => row.billingId === fixtures.ids[0]), id: 'SYN-DUPLICATE'})],
    ]) {
      const bad = copy(actual.getState()); mutate(bad);
      // Only supply a malformed immutable input view; arithmetic/validation is
      // still the exact real Store's snapshot reader, never a mock result.
      env.sandbox.KuSheERPStore = {...actual, getState: () => bad};
      check(name + ': current and original editions both refuse unverifiable history', () => {
        assert.throws(() => env.helper.forBilling(fixtures.ids[0]));
        assert.throws(() => env.helper.forBilling(fixtures.ids[0], {edition: 'original'}));
      });
    }
    env.sandbox.KuSheERPStore = actual; verifyReadOnly(env, before, 'malformed-input probes');
  });
  await scenario('ad-hoc-bundle-complete-originals-and-adjusted-sums', async () => {
    const env = await load(fixtures.states.standard); await addEvent(env, fixtures.inputs[0]);
    const before = snapshot(env), rows = fixtures.ids.slice(0, 2).map(id => env.store.getState().billings.find(row => row.id === id));
    const bundle = copy(env.sandbox.KusheBillingBundlePrint.buildCombinedView(rows));
    check('bundle retains both original views and exact original totals', () => {
      assert.equal(bundle.billings.length, 2); assert.equal(bundle.totals.salesAmount, 180000); assert.equal(bundle.totals.totalAmount, 189000);
      assert.equal(bundle.billings[0].lines[0].amount, 100000); assert.equal(bundle.billings[1].lines[0].amount, 80000);
    });
    check('only affected source reduces bundle, no invented aggregate receivable account', () => {
      assertFive(bundle.billingAdjustment.original, {untaxed: 180000, tax: 9000, grossTotal: 189000, retention: 9000, receivable: 180000});
      assertFive(bundle.billingAdjustment.effective, {untaxed: 170000, tax: 8500, grossTotal: 178500, retention: 8500, receivable: 170000});
      assert.equal(bundle.billingAdjustment.settlement, null);
    });
    check('bundle cannot combine current and original editions', () => assert.throws(() => env.helper.combine([
      {...amountView(fixtures.originals[0]), billingAdjustment: env.helper.forBilling(fixtures.ids[0])},
      {...amountView(fixtures.originals[0]), billingAdjustment: env.helper.forBilling(fixtures.ids[0], {edition: 'original'})}])));
    verifyReadOnly(env, before, 'bundle projection');
  });
  await scenario('saved-group-zero-allocation-and-scope-identity', async () => {
    const env = await load(fixtures.states.standard), doc = createGroup(env), state = copy(env.store.getState());
    state.meta.externalBillingDocuments = [doc]; await install(env, state);
    assert.equal(env.store.externalBillingDocumentIndex().documents[0].canGroup, true);
    const input = {...copy(fixtures.inputs[0]), scope: 'external-document', billingId: '', externalDocumentId: doc.id,
      allocations: [{billingId: fixtures.ids[0], reductions: fixtures.reductions[0]}, {billingId: fixtures.ids[1], reductions: zeros()}]};
    await addEvent(env, input, 'SYN-K31-GROUP-ALLOWANCE');
    const before = snapshot(env), result = copy(env.helper.forGroup(doc.id));
    check('saved group counts same shared event once and preserves zero-allocation source', () => {
      assert.equal(result.eventCount, 1); assertFive(result.original, {untaxed: 180000, tax: 9000, grossTotal: 189000, retention: 9000, receivable: 180000});
      assertFive(result.effective, {untaxed: 170000, tax: 8500, grossTotal: 178500, retention: 8500, receivable: 170000});
      assert.equal(result.settlement.received, 40000); assert.equal(result.settlement.outstanding, 130000);
      assert.equal(result.settlement.retentionReceived, 1000); assert.equal(result.settlement.retentionOutstanding, 7500);
    });
    check('zero allocation retains legitimate active group history', () => {
      const b = env.helper.forBilling(fixtures.ids[1]); assertFive(b.adjustment, zeros()); assertFive(b.effective, fixtures.originals[1]);
      assert.equal(b.hasActiveAllowance, true);
    });
    verifyReadOnly(env, before, 'saved group projection');
    const changed = copy(env.store.getState()); changed.meta.externalBillingDocuments[0].sourceSnapshots[0].originalLines[0].item += '-SCOPE-DRIFT';
    await install(env, changed);
    const unchanged = snapshot(env);
    check('saved work-scope identity drift cannot use current effective totals', () => assert.throws(() => env.helper.forGroup(doc.id)));
    verifyReadOnly(env, unchanged, 'saved-group scope refusal');
  });
  await scenario('fractional-original-lines-round-total-not-each-row', async () => {
    const env = await load(fixtures.states.fractional); await addEvent(env, fixtures.inputs[0]);
    const before = snapshot(env), row = env.store.getState().billings.find(row => row.id === fixtures.ids[0]);
    const view = copy(env.sandbox.KusheBillingPrint.buildExternalView(row));
    check('valid decimal line total rounds once to original 100000', () => {
      assert.deepEqual(view.lines.map(line => line.amount), [49999.6, 50000.3]);
      assert.equal(Math.round(view.lines.reduce((sum, line) => sum + line.amount, 0)), 100000);
      assert.equal(view.salesAmount, 100000); assertFive(view.billingAdjustment.effective, fixtures.effective[0]);
    });
    verifyReadOnly(env, before, 'fractional adjusted projection');
    const changed = copy(env.store.getState());
    const first = changed.billings.find(row => row.id === fixtures.ids[0]).lines[0];
    first.amount += 3; first.subtotal += 3;
    await install(env, changed);
    const badBefore = snapshot(env);
    check('producer preserves mismatched original values for the actual renderer refusal gate', () => {
      const changedView = copy(env.sandbox.KusheBillingPrint.buildExternalView(env.store.getState().billings.find(row => row.id === fixtures.ids[0])));
      assert.equal(Math.round(changedView.lines.reduce((sum, line) => sum + line.amount, 0)), 100003);
      assert.equal(changedView.salesAmount, 100000);
      assertFive(changedView.billingAdjustment.original, fixtures.originals[0]);
      // This is not a claim that the view is printable. browser_print.py sends
      // a mismatched view through the real HTML and requires disabled+0 print.
    });
    verifyReadOnly(env, badBefore, 'fractional mismatched source preservation');
  });
  report.passed = report.failures.length === 0;
  report.status = report.passed ? 'PASS' : 'FAIL';
  report.passCount = report.checks.filter(row => row.passed).length;
  report.failCount = report.failures.length;
  const destination = option('--output', '');
  if (destination) {fs.mkdirSync(path.dirname(destination), {recursive: true}); fs.writeFileSync(destination, JSON.stringify(report, null, 2) + '\n');}
  console.log(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
})().catch(error => {console.error(error); process.exitCode = 1;});
