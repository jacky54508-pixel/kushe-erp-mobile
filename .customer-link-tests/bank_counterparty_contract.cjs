'use strict';
// Execute exact private presentation functions without adding a production test API.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {boot,root,copy}=require('./fixture.cjs');
const source=fs.readFileSync(path.join(root,'assets/js/banks.js'),'utf8');
function section(start,end) {
  const first=source.indexOf(start),last=source.indexOf(end,first);
  assert(first>=0&&last>first,'exact production presentation function boundaries');
  return source.slice(first,last);
}
const OLD='虛構舊名營造',NEW='虛構新名營造股份有限公司';
function data(){return {
  customers:[{id:'SYN-C1',name:NEW},{id:'SYN-C2',name:'虛構另一客戶'}],
  projects:[{id:'SYN-P1',customer:'SYN-C1'}],
  billings:[{id:'SYN-B1',customer:'SYN-C1',receivableId:'SYN-A1'}],
  receivables:[{id:'SYN-A1',customer:'SYN-C1',billingId:'SYN-B1'}],
  receipts:[{id:'SYN-R1',receivableId:'SYN-A1',billingId:'SYN-B1',bankTransactionId:'SYN-T1'},
    {id:'SYN-R2',receivableId:'SYN-A1',billingId:'SYN-B1',bankTransactionId:'SYN-T2'}],
  retentionReceipts:[{id:'SYN-RR1',receivableId:'SYN-A1',billingId:'SYN-B1',bankTransactionId:'SYN-TR1'}]
};}
(async()=>{
  const env=await boot();
  const functions=[
    section('  function transactionDirection(', '\n  function compareTransactions('),
    section('  function collection(', '\n  function transactionAmount(')
  ].join('\n');
  vm.runInContext('const store=window.KuSheERPStore;\n'+functions+'\nwindow.__customerCounterparty=customerCounterparty;',env.context,{filename:'exact-banks-presentation-functions.js'});
  const checks=[];
  const run=(label,row,expected=NEW,mutate=()=>{},sourceRow=null,kind='')=>{
    const state=data();mutate(state);const before=JSON.stringify(state),input=JSON.stringify(row);
    assert.equal(env.env.__customerCounterparty(row,OLD,state,sourceRow,kind),expected,label);
    assert.equal(JSON.stringify(state),before,label+': source immutable');
    assert.equal(JSON.stringify(row),input,label+': transaction immutable');
    checks.push(label);
  };
  run('direct customer ID',{customer:'SYN-C1'});
  run('explicit receipt source',{id:'SYN-T1',sourceType:'receivable_receipt',sourceId:'SYN-R1'});
  run('explicit retention source',{id:'SYN-TR1',sourceType:'retention_receipt',sourceId:'SYN-RR1'});
  run('legacy receivable source ID',{sourceType:'receivable',sourceId:'SYN-A1'});
  run('employee-held customer cash without bank transaction',null,NEW,()=>{},data().receipts[0],'receipt');
  run('transaction and receipt disagree on customer',{id:'SYN-T1',customer:'SYN-C2',sourceType:'receipt',sourceId:'SYN-R1'},OLD);
  run('receipt aliases disagree',{id:'SYN-T1',sourceType:'receipt',sourceId:'SYN-R1',receiptId:'SYN-R2'},OLD);
  run('duplicate receipt ID',{id:'SYN-T1',sourceType:'receipt',sourceId:'SYN-R1'},OLD,s=>s.receipts.push(copy(s.receipts[0])));
  run('missing referenced receipt',{id:'SYN-T1',sourceType:'receipt',sourceId:'SYN-MISSING'},OLD);
  run('receipt points to different bank transaction',{id:'SYN-WRONG',sourceType:'receipt',sourceId:'SYN-R1'},OLD);
  run('vendor payable is never renamed as customer',{customer:'SYN-C1',sourceType:'payable',direction:'out'},OLD);
  run('employee salary is never renamed as customer',{customer:'SYN-C1',employeeId:'SYN-E1',sourceType:'salary_payment'},OLD);
  run('duplicate master customer ID',{customer:'SYN-C1'},OLD,s=>s.customers.push(copy(s.customers[0])));
  run('missing explicit billing ID',{customer:'SYN-C1',billingId:'SYN-MISSING'},OLD);
  run('free text and project are not bank identity',{id:'SYN-UNLINKED',customerName:OLD,description:'SYN-BILLING-NUMBER',project:'SYN-P1'},OLD);
  run('receipt and retention identities must not coexist',{sourceType:'receipt',sourceId:'SYN-R1',retentionReceiptId:'SYN-RR1'},OLD);
  assert.deepEqual(env.prohibited,[]);
  assert.equal(env.commits.length,0);
  const result={status:'PASS',scope:'exact bank presentation source plus actual central Store resolver',
    sourceSha256:crypto.createHash('sha256').update(source).digest('hex'),checkCount:checks.length,
    checks,sourceImmutable:true,productionDataTouched:false,externalWrites:0};
  const at=process.argv.indexOf('--output');
  if(at>=0){const target=path.resolve(process.argv[at+1]);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify(result,null,2)+'\n');}
  console.log(JSON.stringify(result,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});
