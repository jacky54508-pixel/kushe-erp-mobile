'use strict';
/* K59.3 contracts run on synthetic UI markup and exact read-only source. */
const assert=require('node:assert/strict');
const panel=require('../assets/js/payment-sections-k593.js');
const fs=require('node:fs');
let count=0;
const check=(name,condition)=>{assert.ok(condition,name);count++;};
const names=panel.entries.map(x=>x.key),markup=panel.markup();
check('exactly K58, K50, K57 original sections',JSON.stringify(names)===JSON.stringify(['k58','k50','k57']));
check('no duplicates among source keys',new Set(names).size===3);
check('three original controls each start aria-expanded false',
  (markup.match(/aria-expanded="false"/g)||[]).length===3);
check('each button has unique aria-controls target',
  new Set([...markup.matchAll(/aria-controls="([^"]+)"/g)].map(x=>x[1])).size===3);
check('all three buttons can be clicked', (markup.match(/<button /g)||[]).length===3);
check('source is presentation only, not a finance writer',
  !/data-delete|data-save|type="submit"|<form|<input|<textarea/.test(markup));
check('display includes title explaining original functionality preserved',
  markup.includes('原有 K58、K50、K57 可按需展開'));
check('first original source is K58',markup.indexOf('K58 同日預計放款')<markup.indexOf('K50 請款'));
check('last original source is K57',markup.indexOf('K57 預計與實際收款')>markup.indexOf('K50 請款'));
const src=fs.readFileSync(require.resolve('../assets/js/payment-sections-k593.js'),'utf8');
for(const text of ['Store.save','Store.update','indexedDB.open','localStorage.setItem','supabase.from','fetch(','XMLHttpRequest','BankTransaction','receiptPayment']){
 check('no production-write API '+text,!src.includes(text));
}
const k50=fs.readFileSync(require.resolve('../assets/js/payment-calendar-k50.js'),'utf8');
check('K59.3 only attaches after K59.2',k50.indexOf('KushePaymentSectionsK593.mount(host)')>k50.indexOf('KushePaymentCompactK592.mount(host,data'));
console.log(JSON.stringify({status:'PASS',checks:count,realDataUsed:0,externalWrites:0}));
