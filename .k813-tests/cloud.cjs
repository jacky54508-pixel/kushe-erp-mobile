'use strict';

// Public cloud-sync entry points, real Store guards and synthetic in-memory snapshots.
// The VM receives a mock transport only. No config or session is read from the app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const {boot, newSeed, bank, vendor, record} = require('../.k46-tests/store_fixture.cjs');
const source = fs.readFileSync(require.resolve('../assets/js/cloud-sync.js'), 'utf8');
const userId = 'SYN-OWNER';
const code = 'PAYMENT_REVERSAL_HISTORY';
const ledger = 'payableReversals';
const stamp = '2026-11-12T00:00:00Z';

async function harness(previous, {local, oldStore = false} = {}) {
  const trusted = Boolean(local);
  const h = await boot(record(local || previous));
  const api = {
    isEphemeralMode: () => !trusted,
    readCommittedSnapshot: () => h.call('readCommittedSnapshot'),
    loadEphemeralSnapshot: (...args) => h.call('loadEphemeralSnapshot', ...args)
  };
  if (!oldStore) api.assertPaymentReversalHistory = (...args) => h.call('assertPaymentReversalHistory', ...args);
  const trust = {schema:'kushe-device-trust-v1', version:1, mode:'trusted', userId, updatedAt:stamp};
  const memory = new Map();
  if (trusted) memory.set('kushe_erp_device_trust_v1', JSON.stringify(trust));
  const origin = 'https://synthetic.invalid';
  let remote = {data:record(previous), updated_at:stamp, sync_version:2,
    last_writer_mode:'trusted', last_base_sync_version:1};
  const posts = [];
  const response = value => ({status:200, ok:true, json:async () => record(value)});
  const env = {
    Object, JSON, AbortController, URL, TextEncoder, crypto:webcrypto,
    KuSheERPStore:api, navigator:{onLine:true},
    KUSHE_PHASE1_CONFIG:{supabaseUrl:origin, supabasePublishableKey:'SYN-PUBLIC'},
    KusheAuthGate:{requireAuth:async () => true, user:() => ({id:userId}), session:() => ({access_token:'SYN'})},
    localStorage:{getItem:k => memory.get(k) ?? null, setItem:(k,v) => memory.set(k,v), removeItem:k => memory.delete(k)},
    document:{visibilityState:'visible', getElementById:() => null, querySelectorAll:() => [],
      addEventListener() {}, removeEventListener() {}},
    confirm:() => true, setTimeout:() => 1, clearTimeout() {}, addEventListener() {}, removeEventListener() {},
    async fetch(url, options) {
      const {origin:requested, pathname} = new URL(url);
      assert.equal(requested, origin);
      if (options.method === 'GET' && pathname === '/rest/v1/erp_states') return response([remote]);
      assert.equal(options.method, 'POST');
      const body = JSON.parse(options.body);
      posts.push({pathname, body});
      assert.equal(pathname, '/rest/v1/rpc/erp_state_cas_write_v2');
      assert.equal(body.expected_sync_version, remote.sync_version);
      assert.equal(body.writer_mode, trusted ? 'trusted' : 'temporary');
      remote = {data:record(body.new_data), sync_version:remote.sync_version + 1, updated_at:stamp,
        last_writer_mode:body.writer_mode, last_base_sync_version:body.expected_sync_version};
      return response([{status:'APPLIED', ...remote}]);
    }
  };
  env.window = env;
  vm.runInNewContext(source, env, {filename:'assets/js/cloud-sync.js'});
  const cloud = env.KusheCloudSync;
  if (!trusted) assert.equal((await cloud.bootstrapTemporarySession()).code, 'TEMPORARY_CLOUD_ONLY');
  return {cloud, posts, remote:() => record(remote.data), send:next => cloud.commitTemporarySnapshot(next, {userId}),
    check:() => assert.deepEqual(h.prohibited, [])};
}

async function main() {
  const h = await boot(newSeed());
  const snapshot = async () => record((await h.call('readCommittedSnapshot')).data);
  const {payableId} = await h.call('addInventoryReceipt', {material:'material-'+vendor,date:'2026-10-01',
    quantity:10,unitPrice:100,idempotencyKey:'stock-1'});
  const original = await snapshot();
  async function reverse(key) {
    const payment = await h.call('addPayablePayment', {payableId, amount:400,
      date:'2026-10-20', bankId:bank, paymentMethod:'銀行轉帳', idempotencyKey:key});
    await h.call('deletePayablePayment', payment.id);
    return snapshot();
  }
  const first = await reverse('SYN-REV-1'), second = await reverse('SYN-REV-2');
  assert.equal(first.meta[ledger].length, 1);
  assert.equal(second.meta[ledger].length, 2);
  assert.deepEqual(h.prohibited, []);

  // Keep legacy no-history uploads working. A missing guard must block either
  // side with history, including the first upload that would introduce it.
  const old = await harness(original, {oldStore:true});
  assert.equal((await old.send(original)).syncVersion, 3);
  assert.equal(old.posts.length, 1);
  old.check();
  for (const [previous, next] of [[original, first], [first, original], [first, second]]) {
    const stale = await harness(previous, {oldStore:true});
    await assert.rejects(stale.send(next), {code});
    assert.equal(stale.posts.length, 0);
    stale.check();
  }

  const fresh = await harness(original);
  for (const data of [first, second]) {
    const uploaded = await fresh.send(data);
    assert.deepEqual(uploaded.data, data);
    assert.deepEqual(fresh.remote(), data);
    assert.deepEqual(fresh.posts.at(-1).body.new_data, data);
  }
  assert.equal(fresh.posts.length, 2);
  fresh.check();

  const invalid = await harness(second);
  for (const mutate of [
    meta => {delete meta[ledger];},
    meta => {meta[ledger] = null;},
    meta => {meta[ledger].pop();},
    meta => {meta[ledger].reverse();},
    meta => {meta[ledger][0].idempotencyKey = 'SYN-OTHER';},
    meta => {meta[ledger].push({...meta[ledger][0]});}
  ]) {
    const next = record(second);
    mutate(next.meta);
    const before = record(next);
    await assert.rejects(invalid.send(next), {code});
    assert.deepEqual(next, before);
    assert.deepEqual(invalid.remote(), second);
    assert.equal(invalid.posts.length, 0);
  }
  for (const [collection,key,target] of [['payments',ledger,'payableId'],['salaryPayments','salaryReversals','payrollId'],
    ['commissionSettlements','commissionReversals','projectId']]){
    const prior = record(original);
    const row = {paymentId:'SYN-OLD',idempotencyKey:'SYN-USED',[target]:'SYN-PARENT',reversedAt:new Date(stamp).toISOString()};
    prior.meta[key]=[row];
    const guard=await harness(prior);
    const revived=record(prior);
    revived[collection].push({id:'SYN-NEW',idempotencyKey:row.idempotencyKey,[target]:'SYN-PARENT'});
    for (const bad of [original,revived]){
      await assert.rejects(guard.send(bad),{code});
      assert.equal(guard.posts.length,0);
      assert.deepEqual(guard.remote(),prior);
    }
    guard.check();
  }
  const reordered = record(second);
  reordered.meta[ledger] = reordered.meta[ledger].map(row => Object.fromEntries(Object.entries(row).reverse()));
  assert.equal((await invalid.send(reordered)).syncVersion, 3);
  assert.equal(invalid.posts.length, 1);
  invalid.check();

  // A newer local timestamp and explicit upload confirmation cannot override
  // a reversal that exists only on the server.
  const local = record(original), remote = record(first);
  local.meta.updatedAt = '2026-11-13T00:00:00Z';
  remote.meta.updatedAt = stamp;
  const manual = await harness(remote, {local});
  assert.equal((await manual.cloud.inspect()).code, 'LOCAL_NEWER');
  assert.equal((await manual.cloud.uploadLocal()).code, code);
  assert.equal(manual.posts.length, 0);
  assert.deepEqual(manual.remote(), remote);
  manual.check();

  // The two remaining writers (trusted override and automatic) must provide
  // the second-read snapshot to the same guard as temporary and manual uploads.
  const calls = [...source.matchAll(/await\s+casWrite\s*\(([^;]+?)\)\s*;/g)];
  assert.equal(calls.length, 4);
  for (const [, args] of calls) assert.match(args, /previousData\s*:\s*raceRow\??\.data/);
  console.log('K81.3 PASS: payment reversal, offline cloud upload guards, history preservation, append and legacy compatibility');
}

main().catch(error => {console.error(error); process.exitCode = 1;});
