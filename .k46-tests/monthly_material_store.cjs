'use strict';
// Run the unmodified Store and its transaction coordinator against an in-memory
// transport. Only synthetic data is available to this process.
const assert = require('node:assert/strict');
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
let checks = 0;
function eq(actual, expected, why) { assert.deepEqual(actual, expected, why); checks++; }

function newSeed() {
  const seed = synthetic.states.standard;
  seed.settings.defaultTax = 8;  // Monthly vendor agreement fixes its own 5% rate.
  for (const id of [vendor, otherVendor]) {
    seed.vendors.push({id, name: '模擬同名廠商'});
    seed.materials.push({id: 'material-' + id, vendor: id, name: id, unit: '包',
      unitPrice: 10, stock: 0, openingStock: 0, inventoryInitializedAt: '2026-09-01T01:00:00Z'});
  }
  seed.banks.push({id: bank, name: '合成銀行', openingBalance: 20000, balance: 20000, income: 0, expense: 0});
  return seed;
}

async function boot(seed) {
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
  vm.runInContext(source, context, {filename: storeFile});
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

async function reject(c, method, args, pattern) {
  const before = c.state(), count = c.commits.length;
  await assert.rejects(async () => c.call(method, ...args), pattern);
  checks++;
  eq(c.state(), before, method + ' rejected without mutating state');
  eq(c.commits.length, count, method + ' rejected without committing');
}

async function main() {
  const c = await boot(newSeed());
  function receive(id, material, date, price, settlementMode = 'monthly-tax') {
    return {material, date, quantity: 1, unitPrice: price, idempotencyKey: id, settlementMode};
  }
  const mid = 'material-' + vendor, other = 'material-' + otherVendor;
  const normal = receive('legacy', mid, '2026-10-01', 589);
  delete normal.settlementMode;
  const legacy = await c.call('addInventoryReceipt', normal);
  const legacyPid = legacy.payableId;
  const get = (collection, id) => c.state()[collection].find(row => row.id === id);
  const historical = {ap: get('payables', legacyPid), receipt: get('inventoryReceipts', legacy.id)};
  eq(historical.ap.sourceType, 'inventory-receipt', 'unchanged legacy call');
  eq(historical.ap.amount, 589, 'unchanged legacy net amount');
  const created = {name: '合成月結材料', vendor, unit: '包', unitPrice: 4000, purchaseQuantity: 1, inventoryMode: 'purchase',
    purchaseDate: '2026-10-03', settlementMode: 'monthly-tax', idempotencyKey: 'create-and-buy'};
  const material = await c.call('saveMaterial', created);
  const first = c.state().inventoryReceipts.find(r => r.material === material.id);
  const pid = first.payableId;
  const preview = (id = pid) => record(c.call('materialMonthlySettlementPreview', id));
  const firstView = preview();
  const invoiceRows = () => record(c.call('invoiceRows')).filter(r => r.sourceId === pid);
  eq(invoiceRows().length,0,'open statement has no provisional input invoice');
  eq([firstView.status, firstView.month, firstView.netAmount, firstView.taxAmount, firstView.grossAmount],
    ['open', '2026-10', 4000, 200, 4200], 'first purchase opens the statement');
  const second = receive('second-purchase', mid, '2026-10-20', 6000);
  const secondReceipt = await c.call('addInventoryReceipt', second);
  eq(secondReceipt.payableId, pid, 'different dates/materials same vendor and month');
  const totals = preview();
  eq(totals.receipts.map(r=>r.id).sort(), [first.id, secondReceipt.id].sort(), 'both original receipts retained');
  eq([get('payables',pid).amount,totals.netAmount,totals.taxAmount,totals.grossAmount], [10000,10000,500,10500], 'monthly basis');
  const bankBefore = get('banks',bank), txBefore = c.state().bankTransactions;
  function payment(amount,key,fee=0) {
    return {payableId:pid, bankId:bank, date:'2026-11-05', amount, fee, feePayer:'company', idempotencyKey:key};
  }
  const invoice = {sourceId:pid, invoiceType:'input', status:'issued', invoiceNumber:'ZZ00000001',
    invoiceDate:'2026-10-31', taxMode:'未稅', amount:10000};
  await reject(c,'closeMaterialMonthlySettlement',[pid, firstView.snapshot]);
  await reject(c,'addPayablePayment',[payment(400,'before-close')]);
  await reject(c,'saveInvoice',[invoice]);
  await reject(c,'deletePayable',[pid]);
  await reject(c,'addInventoryReceipt',[{...second,unitPrice:7000}]);
  const otherReceipt = await c.call('addInventoryReceipt', receive('another-vendor',other,'2026-10-20',800));
  const round1 = await c.call('addInventoryReceipt', receive('another-month',mid,'2026-11-02',10));
  const round2 = await c.call('addInventoryReceipt', receive('rounding',mid,'2026-11-03',10));
  eq(round1.payableId,round2.payableId,'same month groups small receipts');
  eq(new Set([pid,otherReceipt.payableId,round1.payableId]).size,3,'groups by vendor ID and month');
  const rounded = preview(round1.payableId);
  eq([rounded.netAmount,rounded.taxAmount,rounded.grossAmount], [20,1,21], 'half-dollar per line is rounded only after monthly sum');
  c.fail(true);
  await reject(c,'closeMaterialMonthlySettlement',[pid, totals.snapshot]);
  c.fail(false);
  await c.call('closeMaterialMonthlySettlement',pid,totals.snapshot);
  const closed = preview();
  eq([closed.status,get('payables',pid).amount], ['closed',10500], 'tax becomes payable only at close');
  eq([get('banks',bank),c.state().bankTransactions],[bankBefore,txBefore],'closing has no bank impact');
  eq(preview(otherReceipt.payableId).status,'open','other vendor stays open');
  eq(preview(round1.payableId).status,'open','other month stays open');
  const afterClose = c.state();
  await c.call('closeMaterialMonthlySettlement',pid,totals.snapshot);
  await c.call('saveMaterial',created);
  await c.call('addInventoryReceipt',second);
  eq(c.state(), afterClose, 'retries of close, new material and existing receipt do not duplicate business state');
  await reject(c,'addInventoryReceipt',[receive('late',mid,'2026-10-29',100)]);
  await reject(c,'addPayablePayment',[payment(10501,'over')]);
  const [pending] = invoiceRows();
  eq([pending.virtual,pending.netAmount,pending.taxAmount,pending.grossAmount],[true,10000,500,10500],
    'closed statement has a correctly priced virtual invoice');
  await reject(c,'saveInvoice',[{...invoice,amount:10500}]);
  const issued = await c.call('saveInvoice',invoice);
  await reject(c,'saveInvoice',[{...invoice,invoiceNumber:'ZZ00000002'}]);
  await reject(c,'saveInvoice',[{...invoice,sourceId:legacyPid},issued.id]);
  eq([issued.netAmount,issued.taxAmount,issued.grossAmount],[10000,500,10500],'input invoice uses same basis');
  await c.call('saveInvoice',{...invoice,taxMode:'含稅',amount:10500},issued.id);
  eq(invoiceRows().map(r=>[r.id,r.netAmount,r.taxAmount,r.grossAmount]),[[issued.id,10000,500,10500]],'stored monthly invoice remains linked and has no extra pending row');
  const audit = record(await c.call('financialIntegrityAudit'));
  eq(audit.issues.filter(i=>i.id===pid && ['MATERIAL_LINK_MISMATCH','PAYABLE_INVOICE_MISMATCH'].includes(i.code)),[], 'audit recognizes shared receipts and the monthly tax');
  eq(get('payables',pid).amount,10500,'editing linked invoice cannot add tax again');
  eq(c.state().invoices.filter(i=>i.sourceId===pid).length,1,'one invoice remains');
  const part = payment(4000,'first-payment',15);
  const payment1 = await c.call('addPayablePayment',part);
  eq([payment1.actualDebit,get('payables',pid).paid,get('banks',bank).balance],[4015,4000,15985], 'partial payment separates transfer fee');
  await c.call('addPayablePayment',part);
  const final = payment(6500,'final-payment');
  await c.call('addPayablePayment',final);
  await c.call('addPayablePayment',final);
  eq([get('payables',pid).amount,get('payables',pid).paid,get('payables',pid).status,get('banks',bank).balance],
    [10500,10500,'已付清',9485], 'bank and final principal reconcile');
  eq(c.state().bankTransactions.filter(t=>t.payableId===pid).map(t=>t.amount).sort((a,b)=>a-b),[4015,6500],'exactly two bank movements');
  eq(c.state().payments.filter(t=>t.payableId===pid).length,2,'replayed payments are not duplicated');
  eq({ap:get('payables',legacyPid),receipt:get('inventoryReceipts',legacy.id)},historical,'historical rows preserved');
  eq([get('materials',mid).stock,get('materials',material.id).stock,get('materials',other).stock],[4,1,1],'stock counts only genuine receipts');
  eq(c.commits.at(-1), c.state(), 'confirmed transport state equals public state');
  const reloaded = await boot(c.state());
  eq(record(reloaded.call('materialMonthlySettlementPreview',pid)),preview(),'closed statement reopens from saved state');
  eq(c.prohibited.length+reloaded.prohibited.length,0,'no live network or local storage');
  console.log(JSON.stringify({status:'PASS',checks,sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),
    net:10000,tax:500,gross:10500,fee:15,bankExpense:10515},null,2));
}

main().catch(error => {console.error(error);process.exitCode=1;});
