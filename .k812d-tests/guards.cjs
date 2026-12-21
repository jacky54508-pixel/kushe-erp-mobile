'use strict';

// Public cloud-sync entry points, real Store guards and synthetic in-memory snapshots.
// The VM receives a mock transport only. No config or session is read from the app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const {boot, newSeed, bank, record} = require('../.k46-tests/store_fixture.cjs');
const source = fs.readFileSync(require.resolve('../assets/js/cloud-sync.js'), 'utf8');
const userId = 'SYN-OWNER';
const code = 'RECEIPT_REVERSAL_HISTORY';
const ledger = 'receiptReversals';
const stamp = '2026-11-12T00:00:00Z';

async function harness(previous, {local, oldStore = false} = {}) {
  const trusted = Boolean(local);
  const h = await boot(record(local || previous));
  const api = {
    isEphemeralMode: () => !trusted,
    readCommittedSnapshot: () => h.call('readCommittedSnapshot'),
    loadEphemeralSnapshot: (...args) => h.call('loadEphemeralSnapshot', ...args)
  };
  if (!oldStore) api.assertRetentionReversalHistory = (...args) => h.call('assertRetentionReversalHistory', ...args);
  if (!oldStore) api.assertReceiptReversalHistory = (...args) => h.call('assertReceiptReversalHistory', ...args);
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

const billing = 'SYN-K30-BILL-C', ar = billing + '-AR', date = '2026-10-20';
const input = {receivableId:ar, amount:600, date, bankId:bank, paymentMethod:'銀行轉帳',
  fee:15, feePayer:'company', idempotencyKey:'SYN-SHARED'};
const funds = h => h.state().banks.find(b => b.id === bank).balance;

async function blocked(h, call, error) {
  const before = h.state(), n = h.commits.length;
  await assert.rejects(async () => call(), error);
  assert.equal(h.commits.length, n);
  assert.deepEqual(h.state(), before);
  assert.deepEqual(h.prohibited, []);
}

async function settlement() {
  const h = await boot(newSeed());
  const original = h.state();
  const add = changes => h.call('addReceipt', {...input, ...changes});
  const [a, b] = await Promise.all([add(), add()]);
  assert.equal(a.id,b.id);
  assert.equal(funds(h),20585);
  assert.equal(h.commits.length,1);
  await blocked(h, () => add({amount:610}),{code:'IDEMPOTENCY_CONFLICT'});
  const reverse = () => h.call('deleteReceipt', a.id);
  h.fail(true);
  await blocked(h, reverse, /Simulated storage failure/);
  h.fail(false);
  const active = h.state();
  assert.equal((await add()).id,a.id);
  const results = await Promise.allSettled([reverse(),add()]);
  assert.equal(results[0].status,'fulfilled');
  assert.equal(results[1].reason.code,'RECEIPT_REVERSED');
  assert.equal(funds(h),20000);
  const first = h.state();
  assert.equal(first.meta[ledger].length,1);
  assert.equal(first.meta.retentionReceiptReversals,undefined);
  for(const change of [{},{date:'2026-10-21'},{amount:700},{receivableId:'SYN-K30-BILL-A-AR'},
    {idempotencyKey:' SYN-SHARED '}]){
    await blocked(h, () => add(change),{code:'RECEIPT_REVERSED'});
  }
  const fresh = await add({idempotencyKey:'SYN-NEW'});
  assert.notEqual(a.id,fresh.id);
  assert.equal(funds(h),20585);
  await h.call('deleteReceipt',fresh.id);
  // The two payment types use different identity namespaces.
  const other = await h.call('addRetentionReceipt',input);
  await h.call('deleteRetentionReceipt',other.id);
  const second = h.state();
  assert.equal(second.meta[ledger].length,2);
  assert.equal(second.meta.retentionReceiptReversals.length,1);
  assert.equal(funds(h),20000);
  const restored = await boot(second);
  for(const next of [active,original,first]) {
    await blocked(restored, () => restored.call('loadEphemeralSnapshot',next,{userId}),{code:'RETENTION_REVERSAL_HISTORY'});
  }
  const mixed = record(second);
  mixed.meta[ledger].pop();
  await blocked(restored, () => restored.call('loadEphemeralSnapshot',mixed,{userId}),{code});
  const invalid = record(second);
  invalid.receipts.push(record(a));
  await assert.rejects(boot(invalid),{code});
  const old = await harness(first,{oldStore:true});
  await assert.rejects(old.send(first),{code});
  assert.equal(old.posts.length,0);
  const temp = await harness(second);
  for(const edit of [rows=>rows.pop(),rows=>rows.reverse(),rows=>rows[0].idempotencyKey='x',
    rows=>rows.push(rows[0]),rows=>rows[0].note='private']) {
    const bad = record(second);
    edit(bad.meta[ledger]);
    await assert.rejects(temp.send(bad),{code});
    assert.equal(temp.posts.length,0);
  }
  const previous = await harness(first);
  await assert.rejects(previous.send(original),{code});
  assert.equal(previous.posts.length,0);
  assert.equal((await previous.send(second)).syncVersion,3);
  assert.deepEqual(previous.remote(),second);
  const local = record(original), remote = record(first);
  local.meta.updatedAt='2026-11-13T00:00:00Z';
  remote.meta.updatedAt=stamp;
  const manual=await harness(remote,{local});
  assert.equal((await manual.cloud.inspect()).code,'LOCAL_NEWER');
  assert.equal((await manual.cloud.uploadLocal()).code,code);
  assert.equal(manual.posts.length,0);
  for(const t of [old,previous,temp,manual])t.check();
}

async function bulk() {
  const data = newSeed(), bill = data.billings.find(r => r.id === billing);
  const groupId = 'SYN-GROUP', workItemId = 'SYN-WORK', logId = 'SYN-ENTRY';
  const link = {project:bill.project, billingId:billing, billingNo:bill.number, billingStatus:'已請款'};
  bill.sourceType = 'daily-work';
  bill.sourceItemRefs = [{workItemId, sourceGroupKey:groupId, sourceItemIndex:0, dailyLogIds:[logId]}];
  data.dailyLogs.push({...link, id:logId, groupId, customer:bill.customer, date:bill.date,
    items:[{...bill.lines[0], ...link, workItemId, billable:true}]});
  const h = await boot(data);
  for(const method of ['addReceipt','addRetentionReceipt'])await h.call(method,input);
  assert.equal(funds(h),21170);
  h.fail(true);
  await blocked(h,()=>h.call('deleteReceivableAccounting',ar),/Simulated storage failure/);
  h.fail(false);
  const n=h.commits.length;
  await h.call('deleteReceivableAccounting',ar);
  assert.equal(h.commits.length,n+1);
  const r=await boot(h.commits.at(-1));
  assert.equal(funds(r),20000);
  for(const [method,expected] of [['addReceipt','RECEIPT_REVERSED'],['addRetentionReceipt','RETENTION_RECEIPT_REVERSED']]){
    await blocked(r,()=>r.call(method,{...input,receivableId:'SYN-K30-BILL-A-AR'}),{code:expected});
  }
}

async function adjusted(retentionFirst) {
  const h=await boot(newSeed());
  const reductions={untaxed:2000,tax:0,grossTotal:2000,retention:200,receivable:1800};
  const proposal={scope:'billing',date,reason:'SYN',reference:'SYN',approvedGrossReduction:2000,
    allocations:[{billingId:billing,reductions}],billingId:billing,confirmed:true,idempotencyKey:'SYN-REDUCE'};
  const preview=h.call('billingAllowancePreview',proposal);
  assert.ok(preview.allowed);
  await h.call('postBillingAllowance',{...proposal,expectedSnapshot:preview.snapshot});
  const steps=[['addReceipt',16200],['addRetentionReceipt',1800]];
  if(retentionFirst)steps.reverse();
  for(const [method,amount] of steps) await h.call(method,{...input,amount});
  const r=await boot(h.commits.at(-1));
  const f=r.call('billingFinancialState',billing);
  assert.equal(f.settlement.outstanding,0);
  assert.equal(f.settlement.retentionOutstanding,0);
  assert.equal(r.state().billings.find(b=>b.id===billing).status,'全部收清');
  assert.equal(funds(r),37970);
  assert.deepEqual(r.prohibited,[]);
}
(async()=>{
  await settlement();
  await bulk();
  await adjusted(false);
  await adjusted(true);
  console.log('PASS: ordinary and retention replays, rollbacks, bulk, cloud guards and adjusted settlement');
})().catch(error=>{console.error(error);process.exitCode=1});
