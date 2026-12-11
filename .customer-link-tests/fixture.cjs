'use strict';
// Only synthetic records, an in-memory transport, and exact production sources.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const copy = value => JSON.parse(JSON.stringify(value));
const fixtures = JSON.parse(execFileSync(process.env.PYTHON || 'python3',
  [path.join(root, '.p41-k31-tests/fixture.py')], {encoding: 'utf8'}));
const CUSTOMER = 'SYN-K30-CUSTOMER';
const OLD = '虛構舊名營造';
const NEW = '虛構新名營造股份有限公司';

function seed() {
  const data = copy(fixtures.states.standard);
  data.customers.find(row => row.id === CUSTOMER).name = OLD;
  for (const collection of ['projects', 'billings', 'receivables']) {
    data[collection].filter(row => row.customer === CUSTOMER).forEach(row => row.customerName = OLD);
  }
  data.invoices.filter(row => row.customer === CUSTOMER || row.customerId === CUSTOMER).forEach(row => row.party = OLD);
  for (const collection of ['receipts', 'retentionReceipts', 'bankTransactions']) {
    data[collection].filter(row => fixtures.ids.includes(row.billingId)).forEach(row => row.customerName = OLD);
  }
  data.quotations.push({id: 'SYN-CUSTOMER-LINK-QUOTE', number: 'SYN-CUSTOMER-LINK-QUOTE-NO',
    customer: CUSTOMER, customerName: OLD, project: 'SYN-K30-PROJECT-C', projectName: 'SYN-K30-PROJECT-C',
    date: '2026-10-13', status: '已確認', pricingMode: 'lump_sum', taxMode: '未稅',
    amount: 3000, lumpSumTotal: 3000, tax: 150, grossTotal: 3150, total: 3150,
    publicNote: 'SYNTHETIC: public name-link test',
    lines: [{id: 'SYN-QUOTE-LINE', house: 'A1', item: 'SYNTHETIC-WORK', unit: '式',
      qty: 1, price: 3000, amount: 3000, lumpSumAmount: 3000, note: 'SYNTHETIC-NOTE'}]});
  return data;
}

async function boot(data = seed()) {
  const commits = [], prohibited = [];
  function forbid(name) { prohibited.push(name); throw new Error('Forbidden synthetic-test access: ' + name); }
  const storage = {getItem: () => null, setItem: () => forbid('Storage.setItem'),
    removeItem: () => forbid('Storage.removeItem'), length: 0};
  const env = {console, Blob, TextEncoder, TextDecoder, URL, structuredClone, crypto: crypto.webcrypto,
    setTimeout, clearTimeout, AbortController, localStorage: storage, sessionStorage: storage,
    navigator: {}, location: {hostname: '127.0.0.1', href: 'http://127.0.0.1/fixture.html'},
    dispatchEvent() {}, addEventListener() {}, removeEventListener() {},
    CustomEvent: class { constructor(type, args) { this.type = type; Object.assign(this, args); } },
    KUSHE_PHASE1_CONFIG: {}, fetch: () => forbid('network'),
    KusheAuthGate: {session: () => ({access_token: 'SYN-K30-LOCAL-ONLY'}),
      user: () => ({id: 'SYN-K30-OWNER'}), companyContext: () => ({userId: 'SYN-K30-OWNER',
        companyId: 'SYN-K30-COMPANY', role: 'owner', status: 'active', shadowVerified: true})},
    KusheCloudSync: {
      billingAllowanceWriteReadiness: () => ({ready: true, capability: 'billing-allowances-v2'}),
      async commitTemporarySnapshot(value) {commits.push(copy(value)); return {data: copy(value),
        syncVersion: commits.length + 1, updatedAt: '2026-12-11T04:00:00Z', fingerprint: 'SYN-CUSTOMER-LINK'};}
    }};
  env.window = env;
  const context = vm.createContext(env);
  function load(file) { vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file}); }
  load('assets/js/erp-store.js');
  const store = env.KuSheERPStore;
  function call(method, ...args) {
    env.__testArgs = JSON.stringify(args);
    const local = vm.runInContext('JSON.parse(__testArgs)', context);
    delete env.__testArgs;
    return store[method](...local);
  }
  await call('loadEphemeralSnapshot', data, {userId: 'SYN-K30-OWNER', syncVersion: 1});
  function printers() {
    for (const file of ['billing-adjustment-print.js', 'billing-print.js', 'billing-bundle-print.js'])
      load('assets/js/' + file);
  }
  return {env, context, store, call, load, printers, commits, prohibited, state: () => copy(store.getState())};
}

async function group(env) {
  const ids = fixtures.ids.slice(0, 2), context = copy(env.call('externalBillingContext', ids));
  return copy(await env.call('saveExternalBillingDocument', {sourceIds: ids, targetBillingId: ids[0],
    documentDate: '2026-10-20', status: 'active', confirmed: true, detailMode: 'unified',
    unified: {taxMode: '未稅', reason: 'SYNTHETIC merged display',
      lines: context.sources.flatMap(row => row.document.originalLines.map(({house,item,unit,qty,price}) =>
        ({house,item,unit,qty,price})))}, note: 'SYNTHETIC group', expectedSnapshot: context.snapshot,
    idempotencyKey: 'SYN-CUSTOMER-LINK-GROUP'}));
}

async function rename(env, name = NEW) {
  const original = env.state().customers.find(row => row.id === CUSTOMER);
  return env.call('saveCustomer', {...original, name}, CUSTOMER);
}

async function allowance(env, groupId = '') {
  const values = copy(fixtures.inputs[0]);
  values.idempotencyKey = 'SYN-CUSTOMER-LINK-ALLOWANCE';
  if (groupId) {
    values.scope = 'external-document';
    values.externalDocumentId = groupId;
    delete values.billingId;
    values.allocations.push(...copy(fixtures.inputs[1].allocations));
    values.approvedGrossReduction += fixtures.inputs[1].approvedGrossReduction;
  }
  const preview = copy(env.call('billingAllowancePreview', values));
  if (!preview.allowed) throw new Error('Synthetic allowance rejected: ' + JSON.stringify(preview));
  return env.call('postBillingAllowance', {...values, expectedSnapshot: preview.snapshot});
}

module.exports = {root, copy, fixtures, CUSTOMER, OLD, NEW, seed, boot, group, rename, allowance};
