#!/usr/bin/env node
'use strict';
// K67-01C: original ERP billing functions on fabricated, in-memory records.
// No production browser, credentials, backup, network or Supabase connection.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../assets/js/erp-store.js'),'utf8');
const slice=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,'Original function boundary missing: '+a);return source.slice(i,j)};
const core=[
  slice('  function calculateBilling(values = {}) {','  function cloneBillingRef('),
  slice('  function cloneBillingRef(','  function sourceMatches('),
  slice('  function sourceMatches(','  function availableSourceCopies('),
  slice('  function availableSourceCopies(','  function syncLogBillingState('),
  slice('  function syncLogBillingState(','  function billingInvoiceStatus('),
  slice('  function validateBillingCollection(','  async function createBilling('),
  slice('  async function createBilling(','  function billingReceivable(')
].join('\n');
const factory=new Function('initial',[
  "const state=JSON.parse(JSON.stringify(initial));let id=0,writes=0;",
  "const num=v=>{const x=Number(v);return Number.isFinite(x)?x:0};",
  "const monthOf=v=>String(v||'').slice(0,7),uid=()=>('SYN-K67-'+(++id));",
  "const hasOwn=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);",
  "const businessDate=()=>'2026-12-15',requireStoreTransactionDraft=()=>{};",
  "const collectionPaymentText=v=>String(v||''),collectionDate=()=>{};",
  "const nextBillingNumber=()=>'SYN-BILL-'+(++id),retentionState=()=>'待收回';",
  "const syncBillingInvoiceRecord=()=>{throw Error('Forbidden invoice I/O')};",
  "const contractSourceByKey=()=>{throw Error('Not in test')},billedContractAmount=()=>{throw Error('Not in test')};",
  "const persist=()=>{writes++};",core,
  "return {state,createBilling,writes:()=>writes}"
].join('\n'));
const item=id=>({workItemId:id,house:'3E',item:'虛構美容',qty:1,price:1000,unit:'面',subtotal:1000,billable:true,billingStatus:'未請款',billingId:''});
const log=(group,id,date,emp='SYN-E1')=>({id:'L-'+group+'-'+emp,groupId:group,date,project:'P',customer:'C',employee:emp,billable:true,billingStatus:'未請款',items:[item(id)]});
const ref=(group,id,index=0)=>({sourceGroupKey:group,sourceItemIndex:index,workItemId:id});
const cases=[
  ['valid', [log('G1','W1','2026-11-12')],[ref('G1','W1')],1,true],
  ['stale-id-same-position',[log('G1','NEW','2026-11-12')],[ref('G1','OLD')],1,false],
  ['exact-duplicate',[log('G1','W1','2026-11-12')],[ref('G1','W1'),ref('G1','W1')],2,false],
  ['across-months',[log('GS','WS','2026-09-12'),log('GO','WO','2026-10-12')],[ref('GS','WS'),ref('GO','WO')],2,true],
  ['two-employee-copies',[log('G1','W1','2026-11-12','SYN-E1'),log('G1','W1','2026-11-12','SYN-E2')],[ref('G1','W1')],1,true],
  ['same-source-alias',[log('G1','W1','2026-11-12')],[ref('G1','W1'),{sourceGroupKey:'G1',workItemId:'W1'}],2,false],
  ['already-billed',[log('G1','W1','2026-11-12')],[ref('G1','W1')],1,false],
  ['legacy-index-no-id',[log('G1','W1','2026-11-12')],[{sourceGroupKey:'G1',sourceItemIndex:0}],1,true],
  ['inconsistent-employee-copies',[log('G1','W1','2026-11-12','SYN-E1'),log('G1','W2','2026-11-12','SYN-E2')],[ref('G1','W1')],1,false],
  ['moved-index',[log('G1','W1','2026-11-12')],[ref('G1','W1',2)],1,false],
  ['unique-work-id-only',[log('G1','W1','2026-11-12')],[{workItemId:'W1'}],1,true],
  ['ambiguous-work-id-only',[log('G1','W1','2026-11-12'),log('G2','W1','2026-10-12')],[{workItemId:'W1'}],1,false]
];
cases[6][1][0].items[0].billingStatus='已請款';cases[6][1][0].items[0].billingId='OLD';
(async()=>{
 for(const [name,logs,refs,qty,allow] of cases){
   const h=factory({settings:{defaultTax:5},dailyLogs:logs,billings:[],receivables:[],invoices:[]});
   const before=JSON.stringify(h.state);
   let billing=null,error=null;
   try{billing=await h.createBilling({date:'2026-12-15',number:'SYN-K67-BILL',customer:'C',project:'P',invoiceStatus:'no_invoice',retentionMode:'none',taxMode:'未稅',lines:[{item:'虛構美容',qty,price:1000,sourceRefs:refs}],sourceItemRefs:refs,sourceContractRefs:[]})}catch(e){error=e}
   if(allow){
     assert.equal(error,null,name+': accepted source unexpectedly blocked '+String(error));
     assert.equal(h.writes(),1,name+': single persist');
     assert.equal(h.state.billings.length,1,name+': one billing');
     assert.equal(h.state.receivables.length,1,name+': one receivable');
     assert.equal(billing.amount,1000*qty,name+': source amount');
     assert.equal(h.state.receivables[0].amount,billing.amount,name+': receivable amount');
     assert.equal(h.state.receivables[0].billingId,billing.id,name+': referential integrity');
     assert.ok(h.state.dailyLogs.every(x=>x.items.every(y=>y.billingId===billing.id&&y.billingStatus==='已請款')),name+': all source mirrors billed');
   }else{
     assert.ok(error,name+': unsafe source not blocked');
     assert.equal(h.writes(),0,name+': forbidden persist');
     assert.equal(JSON.stringify(h.state),before,name+': rejected action changed source data');
   }
   console.log('PASS K67-01C '+name);
 }
 console.log('PASS K67-01C '+cases.length+'/12 synthetic core regression cases');
})().catch(e=>{console.error('K67-01C FAIL',e);process.exitCode=1});
