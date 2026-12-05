'use strict';
// Run the unmodified Store and its transaction coordinator against an in-memory
// transport. Only synthetic data is available to this process.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const storeFile = 'assets/js/erp-store.js';
const source = fs.readFileSync(path.join(root, storeFile), 'utf8');
const fixtureScript = path.join(root, '.p41-k31-tests/fixture.py');
const synthetic = JSON.parse(execFileSync(process.env.PYTHON || 'python3', [fixtureScript], {encoding: 'utf8'}));
const vendor = 'SYN-K46-VENDOR', otherVendor = 'SYN-K46-OTHER', bank = 'SYN-K46-BANK';
const record = v => JSON.parse(JSON.stringify(v));

function newSeed() {
  const seed = record(synthetic.states.standard);
  seed.settings.defaultTax = 8;  // Monthly vendor agreement fixes its own 5% rate.
  for (const id of [vendor, otherVendor]) {
    seed.vendors.push({id, name: '模擬同名廠商'});
    seed.materials.push({id: 'material-' + id, vendor: id, name: id, unit: '包',
      unitPrice: 10, stock: 0, openingStock: 0, inventoryInitializedAt: '2026-09-01T01:00:00Z'});
  }
  seed.banks.push({id: bank, name: '合成銀行', openingBalance: 20000, balance: 20000, income: 0, expense: 0});
  return seed;
}

async function boot(seed, storeSource = source) {
  const commits = [], prohibited = [];
  let fail = false;
  function forbidden(kind) {
    prohibited.push(kind);
    throw new Error('Unexpected access: ' + kind);
  }
  const storage = {getItem: () => null, setItem: () => forbidden('storage write'),
    removeItem: () => forbidden('storage removal'), length: 0};
  const env = {console, Blob, TextEncoder, TextDecoder, URL, structuredClone, crypto: crypto.webcrypto,
    setTimeout, clearTimeout, AbortController, localStorage: storage, sessionStorage: storage, navigator: {},
    location: {hostname: '127.0.0.1'}, dispatchEvent() {}, addEventListener() {}, removeEventListener() {},
    CustomEvent: class { constructor(type, args) { this.type = type; Object.assign(this, args); } },
    KUSHE_PHASE1_CONFIG: {}, fetch: () => forbidden('network'),
    KusheAuthGate: {session: () => ({access_token: 'SYN-K46'}), user: () => ({id: 'SYN-OWNER'}),
      companyContext: () => ({userId: 'SYN-OWNER', companyId: 'SYN-CO', role: 'owner', status: 'active', shadowVerified: true})},
    KusheCloudSync: {billingAllowanceWriteReadiness: () => ({ready: true, capability: 'billing-allowances-v2'}),
      async commitTemporarySnapshot(data) {
        if (fail) throw new Error('Simulated storage failure');
        commits.push(record(data));
        return {data: record(data), syncVersion: commits.length + 1, updatedAt: '2026-12-01T12:00:00Z', fingerprint: 'SYN-K46'};
      }}};
  env.window = env;
  const context = vm.createContext(env);
  vm.runInContext(storeSource, context, {filename: storeFile});
  const store = env.KuSheERPStore;
  // JSON arguments have the same realm and prototypes as the Store's callers.
  function call(method, ...args) {
    env.__jsonArgs = JSON.stringify(args);
    const local = vm.runInContext('JSON.parse(__jsonArgs)', context);
    delete env.__jsonArgs;
    return store[method](...local);
  }
  await call('loadEphemeralSnapshot', seed, {userId: 'SYN-OWNER', syncVersion: 1});
  return {call, state: () => record(store.getState()), commits, prohibited, fail: v => {fail=v;}};
}

module.exports = {boot, newSeed, record, vendor, otherVendor, bank, source};
