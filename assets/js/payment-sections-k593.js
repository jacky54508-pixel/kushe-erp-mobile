/* K59.3: presentation-only accordion for existing K58, K50 and K57 dashboard.
   All original source projections, payment amounts and bank data remain intact. */
(function(root,factory){
 const api=factory(root);
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.KushePaymentSectionsK593=api;
})(typeof window!=='undefined'?window:null,function(root){
'use strict';
const entries=Object.freeze([
 Object.freeze({key:'k58',selector:':scope > .k58-panel',title:'K58 同日預計放款彙總',description:'按建商、案場與預計日期展開原單',id:'k593-k58-source'}),
 Object.freeze({key:'k50',selector:':scope > .k50-calendar-panel',title:'K50 請款／放款行事曆',description:'查看建商請款截止與放款週期',id:'k593-k50-source'}),
 Object.freeze({key:'k57',selector:':scope > .k57-panel',title:'K57 預計與實際收款對照',description:'核對原始單據、收款及銀行入帳',id:'k593-k57-source'})
]);
const safe=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function markup(){
 return '<section class="k593-panel commission-panel" aria-label="其他收款核對工具" data-k593-ui>'+
  '<header><h2>其他收款核對工具</h2>'+
  '<p>首頁預設精簡顯示，原有 K58、K50、K57 可按需展開；不影響上方 K59.2 收款卡片與原帳。</p></header>'+
  '<div class="k593-buttons">'+entries.map(e=>
   '<button type="button" class="k593-button" data-k593-target="'+safe(e.key)+'"'+
   ' aria-expanded="false" aria-controls="'+safe(e.id)+'">'+
   '<strong>'+safe(e.title)+'</strong><small>'+safe(e.description)+'</small>'+
   '<span class="k593-state">展開</span></button>').join('')+'</div>'+
  '</section>';
}
function mount(host){
 if(!host||!host.querySelector||!host.ownerDocument)return;
 const original=host.querySelector(':scope > .k593-panel');
 const open=original ? new Set([...original.querySelectorAll('[data-k593-target][aria-expanded="true"]')]
   .map(el=>el.getAttribute('data-k593-target'))):new Set();
 const targets=new Map();
 for(const e of entries){
   const node=host.querySelector(e.selector);
   if(!node)return; // No partially hidden panel if an original section is missing.
   targets.set(e.key,node);
 }
 const tmp=host.ownerDocument.createElement('div');
 tmp.innerHTML=markup();
 const panel=tmp.firstElementChild;
 if(!panel)return;
 original?.remove();
 const previous=host.querySelector(':scope > .k592-panel');
 const source=host.querySelector(':scope > .k59-coverage-panel');
 if(previous)previous.insertAdjacentElement('afterend',panel);
 else if(source)source.insertAdjacentElement('beforebegin',panel);
 else host.insertBefore(panel,host.firstChild);
 const render=(key,expanded)=>{
   const target=targets.get(key),entry=entries.find(e=>e.key===key);
   if(!target||!entry)return;
   target.id=entry.id;
   target.hidden=!expanded;
   const button=panel.querySelector('[data-k593-target="'+key+'"]');
   if(!button)return;
   button.setAttribute('aria-expanded',String(expanded));
   const state=button.querySelector('.k593-state');
   if(state)state.textContent=expanded?'收合':'展開';
 };
 for(const e of entries)render(e.key,open.has(e.key));
 panel.querySelectorAll('[data-k593-target]').forEach(button=>{
   button.addEventListener('click',()=>{
     const key=button.getAttribute('data-k593-target');
     render(key,button.getAttribute('aria-expanded')!=='true');
   });
 });
}
return Object.freeze({entries,markup,mount});
});