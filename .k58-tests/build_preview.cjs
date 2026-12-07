'use strict';
/* K58 preview artifact: synthetic only, no network, no actual ERP database. */
const fs=require('node:fs');
const path=require('node:path');
const cal=require('../assets/js/payment-calendar-k50.js');
const k57=require('../assets/js/payment-reality-k57.js');
const k58=require('./payment_day_planner.cjs');
const index=process.argv.indexOf('--output');
if(index<0||!process.argv[index+1])throw Error('Provide --output for an isolated preview directory');
const out=path.resolve(process.argv[index+1]);
fs.mkdirSync(out,{recursive:true});
const terms=cal.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',
  monthOffset:1,weekend:'none',reminderDays:3,note:'SYN K58 ONLY'});
const data={
  customers:[{id:'SYN-C58-A',name:'測試建設公司（虛構）',paymentCalendar:terms}],
  projects:[
    {id:'SYN-P58-A',name:'預覽 A 區（虛構）',customer:'SYN-C58-A',status:'進行中',paymentCalendarMode:'inherit'},
    {id:'SYN-P58-B',name:'預覽 B 區（虛構）',customer:'SYN-C58-A',status:'進行中',paymentCalendarMode:'inherit'}
  ],billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[]
};
function add(no,ar,date,due,amount,received,retention,project='SYN-P58-A'){
  const billId='SYN-BILL-'+no;
  data.billings.push({id:billId,receivableId:ar,number:no,project,customer:'SYN-C58-A',
    date,retentionAmount:retention,...(due?{dueDate:due}:{})});
  data.receivables.push({id:ar,billingId:billId,sourceNo:no,project,customer:'SYN-C58-A',
    date,amount,received,retention,retentionReceived:0});
  if(received){
    const receiptId='SYN-REC-'+ar,transactionId='SYN-BANK-'+ar;
    data.receipts.push({id:receiptId,receivableId:ar,amount:received,netAmount:received,
      fee:0,bankTransactionId:transactionId});
    data.bankTransactions.push({id:transactionId,sourceType:'receipt',sourceId:receiptId,
      receiptId,direction:'in',amount:received});
  }
}
add('SYN-10-25','SYN-AR-1','2026-10-25','2026-12-30',50000,10000,5000);
add('SYN-11-05','SYN-AR-2','2026-11-05','2026-12-30',100000,20000,0);
add('SYN-11-25','SYN-AR-3','2026-11-25','',30000,0,0);
add('SYN-NO-CYCLE','SYN-AR-4','2026-11-18','',15000,0,0);
add('SYN-CLEARED','SYN-AR-5','2026-11-05','2026-12-30',5000,5000,0);
add('SYN-OTHER-P','SYN-AR-6','2026-11-05','2026-12-30',20000,0,0,'SYN-P58-B');
const original=JSON.stringify(data);
const rows=k57.project(data,cal);
const summary=k58.summarize(rows);
if(summary.groups.length!==3||summary.review.length!==1||summary.settled.length!==1)
  throw Error('Unexpected synthetic overview counts');
if(summary.groups.find(g=>g.projectId==='SYN-P58-A'&&g.confirmed)?.remaining!==120000)
  throw Error('Confirmed grouped balance must remain 120000');
if(JSON.stringify(data)!==original)throw Error('K57/K58 mutated a synthetic fixture');
const total=summary.groups.reduce((a,g)=>a+g.remaining,0);
const confirmed=summary.groups.filter(g=>g.confirmed).reduce((a,g)=>a+g.remaining,0);
const estimated=summary.groups.filter(g=>!g.confirmed).reduce((a,g)=>a+g.remaining,0);
const fmt=v=>'NT$'+new Intl.NumberFormat('zh-TW',{maximumFractionDigits:0}).format(v);
const css=[
  ':root{font-family:system-ui,-apple-system,"Microsoft JhengHei",sans-serif;color:#1d324b;background:#f4f7fb;color-scheme:light}',
  '*{box-sizing:border-box}body{margin:0;padding:0;overflow-x:hidden}',
  '.shell{width:min(1120px,100%);margin:auto;padding:24px 18px 60px}',
  '.top{background:#132c4a;color:white;border-radius:15px;padding:24px 26px}',
  '.top h1{font-size:1.45rem;margin:0 0 10px}.top p{font-size:.9rem;line-height:1.6;color:#dce9f7;margin:0}',
  '.tag{display:inline-block;background:#e9f2fb;color:#30567b;border-radius:5px;padding:4px 9px;font-size:.8rem;font-weight:650;margin-bottom:12px}',
  '.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:18px 0}',
  '.stat{background:white;border:1px solid #dae4ef;border-radius:11px;padding:15px;min-width:0}',
  '.stat small{color:#64798c;display:block;font-size:.84rem}.stat strong{display:block;margin-top:9px;font-size:1.3rem;overflow-wrap:anywhere}',
  '.stat:first-child strong{color:#15569c}.stat:nth-child(2) strong{color:#7d6025}',
  '.k58-preview{background:#fff;border-radius:14px;padding:23px;border:1px solid #dbe4ef;min-width:0}',
  '.k58-preview h2{font-size:1.12rem;margin:0 0 8px}',
  '.k58-preview>p{color:#5a6e85;font-size:.88rem;line-height:1.7;overflow-wrap:anywhere}',
  '.k58-group{margin:12px 0;border:1px solid #d9e5ef;border-radius:10px;overflow:hidden;min-width:0}',
  '.k58-group summary{cursor:pointer;background:#f0f5fb;padding:15px 16px;line-height:1.8;font-size:.9rem;overflow-wrap:anywhere}',
  '.k58-group summary strong{color:#183e67}',
  '.k58-group[open] summary{border-bottom:1px solid #d9e5ef}',
  '.k58-group>p{padding:0 16px;color:#61758c;line-height:1.6;font-size:.86rem}',
  '.k58-group ul{margin:8px 16px 17px;padding-left:20px}',
  '.k58-group li{padding:7px 0;overflow-wrap:anywhere;line-height:1.7;font-size:.87rem}',
  '.k58-review{color:#925915!important;background:#fff5e5;border:1px solid #f0d4a7;border-radius:8px;padding:12px}',
  '.footer{font-size:.82rem;margin-top:18px;color:#607289;line-height:1.7}',
  '@media(max-width:640px){.shell{padding:12px 10px 40px}.top{padding:18px}.top h1{font-size:1.18rem}',
  '.stats{grid-template-columns:1fr;gap:8px}.stat{padding:11px 13px}.stat strong{font-size:1.13rem;margin-top:3px}',
  '.k58-preview{padding:12px}.k58-group summary{padding:11px;font-size:.84rem}.k58-group>p{padding:0 11px}}'
].join('\n');
const page='<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">'+
  '<meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>K58 虛構資料｜同日預計放款隔離預覽</title><style>'+css+'</style></head><body>'+
  '<main class="shell"><header class="top"><div class="tag">隔離預覽・100% 虛構資料・非正式 ERP</div>'+
  '<h1>K58｜同日預計放款彙總</h1><p>僅展示不同月份原始請款單的同日彙總；'+
  '約定日期與建商週期預估分開，金額不含保留款，銀行實收不會再次當成預計收入。</p></header>'+
  '<section class="stats" aria-label="合成預覽統計">'+
  '<div class="stat"><small>預計待收合計（含預估）</small><strong>'+fmt(total)+'</strong></div>'+
  '<div class="stat"><small>原單約定日期待收</small><strong>'+fmt(confirmed)+'</strong></div>'+
  '<div class="stat"><small>建商週期預估待收</small><strong>'+fmt(estimated)+'</strong></div>'+
  '</section>'+k58.markup(summary)+
  '<p class="footer">本檔案由 K58 測試流程以虛構資料離線產生；沒有登入、資料庫、'+
  'Supabase、網路請求、資料寫入或自動沖銷功能。按各區標題可展開原單。</p></main></body></html>';
const htmlPath=path.join(out,'K58_SYNTHETIC_READONLY_PREVIEW.html');
fs.writeFileSync(htmlPath,page,'utf8');
fs.writeFileSync(path.join(out,'K58_PREVIEW_META.json'),JSON.stringify({
  status:'PREVIEW_ONLY',source:'SYNTHETIC',groups:summary.groups.length,
  review:summary.review.length,settled:summary.settled.length,
  totalExpected:total,confirmedExpected:confirmed,estimatedExpected:estimated,
  productionDataTouched:false,networkRequests:0,sourceRows:rows.length},null,2)+'\n','utf8');
console.log(JSON.stringify({status:'PASS',preview:htmlPath,groups:summary.groups.length,
  expected:total,confirmed,estimated,review:summary.review.length,settled:summary.settled.length}));
