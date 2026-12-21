'use strict';

// K81.2D. Only the synthetic in-memory Store runs. This small DOM substitute
// exercises the actual filter options, label changes, events and row predicates.
// Native layout and event propagation are covered separately in Chromium.
process.env.PYTHONDONTWRITEBYTECODE = '1';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const {boot, newSeed, bank} = require(path.join(root, '.k46-tests/store_fixture.cjs'));
const read = name => fs.readFileSync(path.join(root, 'assets/js', name + '.js'), 'utf8');

const args = process.argv.slice(2);
assert.ok(args.length === 0 || args.length === 1 && ['--baseline','--candidate'].includes(args[0]),
  'Use --baseline with the K81.2C checkout, or --candidate with the candidate checkout.');
const baselineFile = createHash('sha256').update(read('billing')).digest('hex') ===
  'd985d0939b44836bccc0ab92555b03e5ba0df394ee7fa9b6081af31f0d16488a';
const baseline = args.length ? args[0] === '--baseline' : baselineFile;
if (baseline) assert.ok(baselineFile, 'Baseline requires the K81.2C billing.js');
const date = '2026-10-20', due = '2026-10-23';
const billId = 'SYN-K30-BILL-C', id = billId + '-AR';
const options = [['全部狀態', ''], ['未收', '未收'], ['部分沖銷', '部分收款'], ['本期已沖銷', '本期已收清']];
const views = ['all', 'settled', 'outstanding'];
let checks = 0;
let missed = 0;

class Element {
  constructor(tag = 'div') {
    this.tag = tag;
    this.children = [];
    this.events = {};
    this.dataset = {};
    this.textContent = '';
  }
  append(...children) { this.children.push(...children); }
  addEventListener(name, handler) { this.events[name] = handler; }
  setAttribute(key, value) { this[key] = value; }
  // The native value of an option with no value attribute follows its label.
  get value() { return this._value ?? (this.tag === 'option' ? this.textContent : ''); }
  set value(v) { this._value = v; }
}

function page(h) {
  const controls = {}, desktopOptions = [], mobileSelects = [];
  const document = {
    head:new Element('head'),
    querySelector(s) {
      if (s.startsWith('#receivable') && !s.includes(' ')) return controls[s] ??= new Element(s);
      return null;
    },
    querySelectorAll(s) { return s === '#receivableStatus option' ? desktopOptions : []; },
    createElement(tag) {
      const node = new Element(tag);
      if (tag === 'select') mobileSelects.push(node);
      return node;
    },
    addEventListener() {}
  };
  const store = new Proxy({getState:h.state, CUSTOMER_DEDUCTION_CATEGORIES:undefined}, {
    get(o, k) { return k in o ? o[k] : (...args) => h.call(k, ...args); }
  });
  const env = {
    KuSheERPStore:store, KusheKpi:{register() {}}, document,
    setTimeout() {}, setInterval() {}, addEventListener() {}, dispatchEvent() {}, CustomEvent:class {}
  };
  env.window = env;
  const ctx = vm.createContext(env);
  const scripts = ['display-sort', 'billing-allowance-ui', 'billing-groups', 'receivable-cheques',
    'receivable-list', 'receivable-detail-k342', 'receivable-project-groups-k343',
    'receivable-list-k344', 'receivable-finance-ui-k3444', 'billing'];
  for (const name of scripts) {
    let code = read(name);
    if (name === 'billing') {
      // Expose local read functions in this VM only. Keep every predicate and event handler intact.
      const end = code.lastIndexOf('}());');
      assert(end > 0);
      code = code.slice(0, end) + `
        window.inspect = {receivableRows, receivableView, receivableFilters, receiptDetailMarkup,
          buildMobileReceivablePresentation, buildBillingPresentation, clarifyReceivableSettlementLabels,
          money, init() {
            receivableActive = true;
            renderReceivablesWithRetention();
            renderMobileReceivableFilters(document.createElement('div'), store.getState());
            receivableActive = false;
          }
        };` + code.slice(end);
    }
    vm.runInContext(code, ctx, {filename:name + '.js'});
  }
  const api = env.inspect;
  api.receivableFilters.view = 'all';
  api.init();
  const html = controls['#receivablesApp'].innerHTML.match(/<select id="receivableStatus">([^]*?)<\/select>/)[1];
  for (const [, attr, text] of html.matchAll(/<option([^>]*)>([^<]*)<\/option>/g)) {
    const option = new Element('option');
    option.textContent = text;
    const value = attr.match(/value="([^"]*)"/);
    if (value) option.value = value[1];
    desktopOptions.push(option);
  }
  api.clarifyReceivableSettlementLabels();
  const phone = mobileSelects.find(s => s.children[0]?.textContent === '全部狀態');
  const desktop = controls['#receivableStatus'];
  return {api, finance:env.KusheReceivableFinanceUiK3444, choices:[
    ['desktop', desktop, desktopOptions, desktop.onchange],
    ['mobile', phone, phone.children, phone.events.change]
  ]};
}

function probe(h, label) {
  const before = h.state(), commits = h.commits.length;
  const {api, finance, choices} = page(h);
  const ar = before.receivables.find(r => r.id === id);
  const bill = before.billings.find(r => r.id === billId);
  const row = api.receivableView(ar, before);
  const mobile = api.buildMobileReceivablePresentation(row, before);
  const facts = finance.factsFor(mobile, {money:api.money});
  const desktop = api.receiptDetailMarkup(id, before);
  const summary = Object.fromEntries(Array.from(
    desktop.matchAll(/data-summary="([^"]+)".*?<td class="num">([^<]*)/g),
    m => [m[1], Number(m[2].replace(/[^0-9]/g, ''))]));
  const capacity = h.call('receivableChequeCapacity', id, 'retention');
  assert.equal(summary['未收'], 18000 - ar.received);
  assert.equal(summary['未收保留款'], 2000 - ar.retentionReceived);
  assert.equal(summary['已收保留款'], ar.retentionReceived);
  assert.equal(summary['已沖銷'], ar.received);
  assert.equal(mobile.outstanding, summary['未收']);
  assert.equal(mobile.retentionOutstanding, summary['未收保留款']);
  assert.equal(capacity.outstanding, mobile.retentionOutstanding);
  assert.equal(mobile.retentions.length, before.retentionReceipts.filter(r => r.receivableId === id).length);
  const presentation = api.buildBillingPresentation(bill, before);
  assert.equal(presentation.retentionOutstanding, mobile.retentionOutstanding);
  assert.equal(presentation.receipt.unreceived, mobile.outstanding);
  const period = ar.received === 0 ? '未收' : ar.received === 18000 ? '本期已收清' : '部分收款';
  const closed = ar.received === 18000 && ar.retentionReceived === 2000;
  const failures = [];
  for (const [device, select, items, handler] of choices) {
    assert.equal(typeof handler, 'function');
    assert.deepEqual(items.map(o => o.textContent), options.map(([text]) => text));
    for (const [text, key] of options) {
      select.value = items.find(o => o.textContent === text).value;
      handler({target:select});
      const submitted = api.receivableFilters.status;
      if (!baseline) assert.equal(submitted, key);
      for (const view of views) {
        api.receivableFilters.view = view;
        const visible = api.receivableRows().some(r => r.id === id);
        const inView = view === 'all' || (view === 'settled' ? closed : !closed);
        const expected = inView && (!key || key === period);
        const message = [label, device, view, text, submitted, row.status].join(' / ');
        if (baseline) {
          assert.equal(visible, inView && (!submitted || submitted === row.status), message);
          if (visible !== expected) { failures.push(message); missed++; }
        } else {
          assert.equal(visible, expected, message);
        }
        checks++;
      }
    }
  }
  assert.deepEqual(h.state(), before);
  assert.equal(h.commits.length, commits);
  assert.deepEqual(h.prohibited, []);
  const data = {projection:row.status, billingBadge:presentation.receipt.status,
    primary:facts.primary, retention:facts.retentionText, summary:facts.summary,
    history:[mobile.payments.length, mobile.retentions.length], reserved:capacity.reserved,
    available:capacity.available, bank:before.banks.find(r => r.id === bank).balance};
  console.log(label, JSON.stringify(data), failures.length ? failures.join(' | ') : '');
  return data;
}

async function main() {
  const final = [];
  for (const order of ['AR-first', 'retention-first']) {
    const h = await boot(newSeed());
    const step = label => probe(h, order + '-' + label);
    const snapshot = () => h.call('receivableChequeSnapshot', id);
    const ordinary = (amount, key) => h.call('addReceipt', {
      date, receivableId:id, amount, cashAmount:amount, bankId:bank, bankAccountId:bank,
      paymentMethod:'銀行轉帳', collectionType:'bank', fee:0, feePayer:'company', idempotencyKey:key
    });
    const arPayments = async () => {
      await ordinary(4000, 'ar-1');
      step('partial');
      await ordinary(14000, 'ar-2');
      step('period-cleared');
    };
    const retention = async () => {
      const ticket = await h.call('saveReceivableCheque', id, {
        number:'00012', purpose:'retention', amount:400, receivedDate:date, dueDate:due,
        reminderDays:3, idempotencyKey:'save-cheque', expectedSnapshot:snapshot()
      });
      const pending = step('pending');
      assert.equal(pending.reserved, 400);
      assert.equal(pending.available, 1600);
      await h.call('addRetentionReceipt', {
        date, receivableId:id, amount:1600, bankId:bank, paymentMethod:'銀行轉帳',
        fee:0, feePayer:'company', idempotencyKey:'ret-1'
      });
      const reserved = step('pending-only');
      assert.equal(reserved.reserved, 400);
      assert.equal(reserved.available, 0);
      await h.call('clearReceivableCheque', id, ticket.id, {
        date:due, bankId:bank, fee:15, feePayer:'company', confirmed:true,
        idempotencyKey:'clear-' + ticket.id, expectedSnapshot:snapshot()
      });
      step('retention-cleared');
    };
    step('initial');
    if (order === 'AR-first') { await arPayments(); await retention(); }
    else { await retention(); await arPayments(); }
    const result = probe(await boot(h.state()), order + '-reloaded');
    assert.equal(result.bank, 39985);
    assert.deepEqual(result.history, [2, 2]);
    final.push(result);
  }
  assert.deepEqual(final[0], final[1]);
  assert.equal(checks, 336);
  if (baseline) assert.equal(missed, 26);
  console.log(baseline ? 'K81.2C reproduction' : 'K81.2D candidate', checks, 'filter checks,', missed, 'misses');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
