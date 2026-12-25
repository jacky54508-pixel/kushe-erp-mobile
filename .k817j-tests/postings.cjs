'use strict';
// Exercise the bank reader in isolation against generated records only.
process.env.PYTHONDONTWRITEBYTECODE='1';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const baseline=process.argv.includes('--baseline');
const window={KuSheERPStore:{num:n=>Number(n)||0,businessDate:()=> '2026-12-25'},
  KusheKpi:{register(){}},addEventListener(){}};
vm.runInNewContext(fs.readFileSync('assets/js/banks.js','utf8'),{window},{timeout:3000});
const banks=[{id:'A',name:'合成銀行'},{id:'B',name:'合成銀行'}];
const original={id:'SYN-510',sourceNo:'SYN-REF',sourceType:'manual',direction:'in',
  date:'2026-11-20',bankId:'A',amount:510};
let checked=0;
function read(rows,accounts={banks}){
  const data=Object.freeze({...accounts,bankTransactions:Object.freeze(rows.map(Object.freeze))});
  const before=JSON.stringify(data);
  const review=window.KusheBanks.receiptReview(data);
  assert.equal(JSON.stringify(data),before);
  checked++;
  if(baseline){
    assert.equal(review.postingIssues,undefined);
    assert.equal(review.issues.length,0);
    return;
  }
  assert.ok(Array.isArray(review.postingIssues));
  const repeated=window.KusheBanks.receiptReview(data);
  assert.deepEqual(review.postingIssues,repeated.postingIssues);
  assert.equal(JSON.stringify(data),before);
  return JSON.parse(JSON.stringify(review.postingIssues));
}
function check(patch,month,pattern,accounts){
  const row={...original,...patch};
  const results=read([row],accounts);
  if(baseline)return;
  assert.equal(results.length,1,JSON.stringify(row));
  const [issue]=results;
  assert.equal(issue.index,0);
  assert.equal(issue.invalidDate,pattern.test('日期'));
  assert.equal(issue.month,month);
  assert.equal(issue.id,row.id);
  assert.equal(issue.sourceNo,row.sourceNo);
  assert.match(issue.reason,pattern);
}
for(const date of ['',undefined,null,'bad','2026-00-01','2026-13-01'])check({date},'',/日期/);
for(const date of ['2026-11-31','2026-11-xx','2026-11','2026-11-00','2026-11-15extra'])
  check({date},'2026-11',/日期/);
check({date:'2026-02-29'},'2026-02',/日期/);
for(const patch of [{bankId:'MISSING'},{bankId:''},{bankId:undefined},{bankAccountId:'B'},
  {bankId:'A',bankAccountId:' A '},{bankId:' ',bankAccountId:''}])
  check(patch,'2026-11',/銀行帳戶/);
check({},'2026-11',/銀行帳戶/,{banks:[]});
check({},'2026-11',/銀行帳戶/,{banks:[{id:' A '}]});
check({},'2026-11',/銀行帳戶/,{banks:[...banks,{id:'A'}]});
if(!baseline){
  const valid=[original,{...original,id:'SYN-2',bankAccountId:'A',bankId:'',date:'2024-02-29'},
    {...original,id:'SYN-3',bankAccountId:'A',date:'2026-12-01'},
    {...original,id:'SYN-4',bankAccountId:'',bankId:'B',direction:'out'}];
  assert.deepEqual(read(valid),[]);
  assert.deepEqual(read([original],{}),[]);
  assert.deepEqual(read([]),[]);
  const mixed=read([...valid,{...original,date:'',bankId:'Z'},{...original,date:'2026-11-31'}]);
  assert.equal(mixed.length,2);
  assert.deepEqual(mixed.map(i=>[i.index,i.invalidDate]),[[4,true],[5,true]]);
  assert.match(mixed[0].reason,/日期/);
  assert.match(mixed[0].reason,/銀行帳戶/);
  assert.equal(mixed[0].month,'');
  assert.equal(mixed[1].month,'2026-11');
}
console.log(baseline?'BASELINE no dedicated posting alerts':'PASS posting dates, ledger identity, legacy aliases and unchanged input',checked);
