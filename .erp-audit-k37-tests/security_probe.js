#!/usr/bin/env node
'use strict';
// Read-only audit: evaluate the exact deployed source in isolated VMs. All
// identities, responses and data are synthetic; no fetch/network implementation
// or production credentials are exposed to the VM. This is a characterization
// probe, not a replacement for application acceptance tests.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '..');
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
const results = [];

async function employeeRace() {
  const relative = 'assets/js/employee-shell.js';
  const source = fs.readFileSync(path.join(repo, relative), 'utf8');
  const host = {hidden: true, innerHTML: '', querySelector() {return {addEventListener() {}};}, querySelectorAll() {return [];}};
  const document = {querySelector(selector) {return selector === '#employeeShellView' ? host : null;}};
  let principal = 'SYN-A';
  const pending = [];
  const window = {
    KUSHE_PHASE1_CONFIG: {supabaseUrl: 'https://synthetic.invalid', supabasePublishableKey: 'SYN-NOT-A-KEY'},
    KusheAuthGate: {session() {return {access_token: principal + '-TOKEN'};}, companyContext() {return {companyName: principal + '-COMPANY'};}},
    dispatchEvent() {}
  };
  const fetch = (url, request) => new Promise(resolve => pending.push({url, token: request.headers.Authorization, resolve}));
  vm.runInNewContext(source, {window, document, fetch, Event: class Event {}}, {filename: relative});
  const shell = window.KusheEmployeeShell;
  const data = id => ({
    schema: 'kushe-employee-read-projection-v1', companyId: id + '-COMPANY', employeeId: id,
    role: 'employee', employee: {id, name: id + '-PERSON'},
    projects: [{id: id + '-PROJECT', name: id + '-PRIVATE-PROJECT', address: 'SYNTHETIC-ADDRESS'}],
    attendance: [], dailyLogs: [], materialUsages: [], cashCollections: []
  });
  const reply = (index, id) => pending[index].resolve({ok: true, status: 200, async json() {return data(id);}});
  const callA = shell.start({companyId: 'SYN-A-COMPANY', employeeId: 'SYN-A'});
  assert.equal(pending.length, 1);
  shell.clear();
  assert.equal(shell.snapshot(), null);
  assert.equal(host.hidden, true);
  principal = 'SYN-B';
  const callB = shell.start({companyId: 'SYN-B-COMPANY', employeeId: 'SYN-B'});
  assert.equal(pending.length, 2);
  reply(1, 'SYN-B');
  await callB;
  assert.equal(shell.snapshot().employeeId, 'SYN-B');
  assert.equal(host.hidden, false);
  assert.ok(host.innerHTML.includes('SYN-B-PRIVATE-PROJECT'));
  reply(0, 'SYN-A');
  await callA;
  const staleReplacedNewIdentity = shell.snapshot()?.employeeId === 'SYN-A'
    && !host.hidden && host.innerHTML.includes('SYN-A-PRIVATE-PROJECT')
    && !host.innerHTML.includes('SYN-B-PRIVATE-PROJECT');
  assert.equal(staleReplacedNewIdentity, true, 'Characterize exact current source; change indicates remediation or fixture drift.');
  // A separate clear without a subsequent login should retain zero projection.
  const callAfterClear = shell.start({companyId: 'SYN-B-COMPANY', employeeId: 'SYN-B'});
  shell.clear();
  reply(2, 'SYN-B');
  await callAfterClear;
  const repopulatesAfterClear = shell.snapshot()?.employeeId === 'SYN-B' && host.hidden;
  assert.equal(repopulatesAfterClear, true);
  results.push({
    id: 'employee-shell-stale-response', classification: 'confirmed-component-race', source: relative, sha256: sha256(source),
    evidence: {requests: pending.map(p => ({url: p.url, token: p.token})), staleReplacedNewIdentity, repopulatesAfterClear,
      sequence: ['start A, delay response', 'clear', 'start B', 'B response resolves', 'A response resolves', 'A replaces B projection and visible HTML']},
    limitation: 'Uses actual module with minimal DOM and synthetic fetch. Full app logout/switch reachability is not established by this component probe; no real employee, auth session, or database was accessed.'
  });
}

async function csvFormula() {
  const relative = 'assets/js/commission-history-audit.js';
  const source = fs.readFileSync(path.join(repo, relative), 'utf8');
  const elements = [];
  function element(tag) {
    const selectors = new Map();
    const node = {tag, className: '', innerHTML: '', value: 'all', children: [],
      appendChild(child) {this.children.push(child);}, remove() {}, click() {this.clicked = true;}, focus() {},
      querySelector(selector) {if (!selectors.has(selector)) selectors.set(selector, element('synthetic-' + selector)); return selectors.get(selector);}
    };
    elements.push(node);
    return node;
  }
  const document = {body: element('body'), createElement: element, getElementById() {return null;}, addEventListener() {}, removeEventListener() {}};
  let blob;
  const window = {};
  vm.runInNewContext(source, {window, document, Blob, URL: {createObjectURL(value) {blob = value; return 'blob:synthetic-only';}, revokeObjectURL() {}}, setTimeout() {}}, {filename: relative});
  const state = {
    projects: [{id: 'SYN-P', name: '=1+1'}], employees: [{id: 'SYN-E', name: 'SYN-EMPLOYEE'}],
    dailyLogs: [{id: 'SYN-L', batchId: 'SYN-BATCH', groupId: 'SYN-GROUP', project: 'SYN-P', employee: 'SYN-E', employeeName: 'SYN-EMPLOYEE',
      date: '2026-11-01', groupTotal: 100, items: [{qty: 1, price: 100, untaxedSubtotal: 100}], rate: 50,
      commission: 50, commissionEnabled: true, untaxedPerformance: 100}],
    commissions: [], billings: [], receivables: [], payroll: []
  };
  const before = JSON.stringify(state);
  const store = {getState() {return state;}, monthlyPayrollGroups() {return [];}, payrollHistoryLock() {return {locked: false};}, dailyLogCommissionSettlementLock() {return {locked: false};}};
  window.KuSheCommissionHistoryAudit.open(store);
  const controls = elements.find(e => e.className === 'commission-audit-controls');
  assert.ok(controls);
  controls.querySelector('[data-audit-csv]').onclick();
  assert.ok(blob);
  const output = await blob.text();
  assert.equal(JSON.stringify(state), before, 'CSV export remains read-only.');
  const formulaCellUnneutralized = output.includes('"=1+1"');
  assert.equal(formulaCellUnneutralized, true, 'Characterize exact current exporter.');
  results.push({
    id: 'history-audit-csv-formula', classification: 'confirmed-unneutralized-csv-cell', source: relative, sha256: sha256(source),
    evidence: {syntheticProjectName: '=1+1', formulaCellUnneutralized, exportedCsv: output, sourceUnchanged: JSON.stringify(state) === before},
    limitation: 'Invokes the actual registered CSV click handler with synthetic data. No spreadsheet application was launched; exploitability additionally requires opening this CSV in a formula-evaluating spreadsheet.'
  });
}

(async () => {
  await employeeRace();
  await csvFormula();
  const report = {kind: 'read-only-synthetic-security-characterization', networkAccess: false, productionDataAccess: false, sourceModified: false, results};
  const outputIndex = process.argv.indexOf('--output');
  if (outputIndex !== -1) {
    const target = path.resolve(process.argv[outputIndex + 1]);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, JSON.stringify(report, null, 2) + '\n');
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
})().catch(error => {process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1;});
