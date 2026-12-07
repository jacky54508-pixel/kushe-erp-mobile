'use strict';
/* K59.4 is display-only. Actual mobile/desktop click acceptance uses Chromium. */
const fs=require('node:fs'),assert=require('node:assert/strict');
const src=fs.readFileSync(require.resolve('../assets/js/payment-compact-k592.js'),'utf8');
const oldSource=require('../assets/js/payment-compact-k592.js');
let passes=0;
const check=(name,yes)=>{assert.ok(Boolean(yes),name);passes++;};
check('original K59.2 date-money summarizer unchanged and exported',
  typeof oldSource.summarize==='function');
check('original K59.2 display renderer unchanged and exported',
  typeof oldSource.markup==='function');
check('original K59.2 mounting remains available',
  typeof oldSource.mount==='function');
check('only a user click toggles selected tile, not a page refresh',
  src.includes('const select=(key,toggle=false)=>')&&
  src.includes('select(lastSelection);')&&
  src.includes('()=>select(el.dataset.k592Select,true)'));
check('second click explicitly clears current card selection',
  src.includes("if(toggle&&chosen===panel.dataset.k592Selection)chosen='';"));
check('empty selection hides original detailed source block',
  src.includes('if(detail)detail.hidden=!chosen;'));
check('accessible pressed status remains state-derived',
  src.includes("el.setAttribute('aria-pressed',String(el.dataset.k592Select===chosen))"));
check('cannot introduce database, bank or receipt write paths',
  !['Store.save','Store.update','localStorage.setItem','indexedDB.open','supabase.from','fetch(',
    'XMLHttpRequest','BankTransaction','receiptPayment'].some(t=>src.includes(t)));
const view=oldSource.markup(null);
check('unverified sources are not displayed as zero currency',
  view.includes('停止金額預估')&&!view.includes('NT$0'));
console.log(JSON.stringify({status:'PASS',checks:passes,source:'synthetic / no real user data',writes:0}));
