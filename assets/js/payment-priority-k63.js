/* K63: read-only collection follow-up priorities, using ONLY K62 verified queue.
   No contact log exists in production: never assert that a call happened, did not
   happen, was promised, or that an unconfirmed builder estimate is a legal overdue. */
(function(root,factory){
 const api=factory(root);
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.KushePaymentPriorityK63=api;
})(typeof window!=='undefined'?window:null,function(root){
 'use strict';
 const id=v=>String(v==null?'':v).trim();
 const safe=v=>id(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=cents=>'NT$'+new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2}).format(cents/100);
 const isDate=value=>{
   const s=id(value);if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
   const d=new Date(s+'T12:00:00Z');
   return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;
 };
 const days=(from,to)=>Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000);
 const add=(a,b)=>{
   if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||
      a<0||b<0||!Number.isSafeInteger(a+b))throw Error('K63 money sum is unsafe');
   return a+b;
 };
 const categories=Object.freeze([
  {key:'confirmedPast',title:'原單到期日已過',badge:'核對原約定',
    note:'優先核實入帳與原約定日期；尚不能單憑卡片判定違約'},
  {key:'estimatedPast',title:'週期預估日已過',badge:'核對建商批次',
    note:'僅依建商週期推估，未核定放款日；不視為確定逾期'},
  {key:'soon',title:'七日內待確認',badge:'事先核對',
    note:'優先確認付款方式、建商批次及銀行入帳安排'},
  {key:'missing',title:'放款日期待補',badge:'確認付款條件',
    note:'詢問建商實際付款規範；不自動寫入原始請款日'},
  {key:'review',title:'來源需要釐清',badge:'先核對原單',
    note:'原單或金額來源不可靠；不納入本卡片的金額合計'}
 ]);
 const keys=categories.map(c=>c.key);
 function summarize(source){
   if(!source||!isDate(source.today)||!source.lists||!source.totals)
     throw Error('K63 requires a verified K62 summary and Taipei date');
   const ret={today:source.today,groups:{},totals:{},counts:{},totalKnown:0,
     callsVerified:false,contactLog:'無獨立催款聯繫紀錄來源；不代表未曾聯絡'};
   const ids=new Set();
   const until=new Date(source.today+'T12:00:00Z');
   until.setUTCDate(until.getUTCDate()+7);
   const end=until.toISOString().slice(0,10);
   for(const entry of categories){
     const key=entry.key,arr=source.lists[key];
     if(!Array.isArray(arr))throw Error('K63 K62 group missing '+key);
     let sum=0;
     ret.groups[key]=[];
     for(const origin of arr){
       if(!origin||typeof origin!=='object')throw Error('K63 invalid original source');
       const raw=id(origin.id),sourceNo=id(origin.sourceNo);
       if(!sourceNo)throw Error('K63 source number absent');
       if(raw){
         if(ids.has(raw))throw Error('K63 one receivable appears in multiple groups');
         ids.add(raw);
       }
       const confirmed=origin.confirmed===true;
       const due=id(origin.dueDate);
       const r={id:raw,sourceNo,customerName:id(origin.customerName)||'建商待核對',
         projectName:id(origin.projectName)||'案場待核對',
         billingDate:id(origin.billingDate),dueDate:due,
         confirmed,daysPast:null,amountCents:null,
         cycleCutoffDate:id(origin.cycleCutoffDate),cycleNote:id(origin.cycleNote),
         cycleProvisional:origin.cycleProvisional===true,reason:id(origin.reason),
         reasons:Array.isArray(origin.reasons)?origin.reasons.map(id):[]};
       if(r.billingDate&&!isDate(r.billingDate))throw Error('K63 invalid original billing date');
       if(key==='review'){
         if(!Array.isArray(origin.reasons))throw Error('K63 source review reasons missing');
         // K59 review records have no verified bank balance. Never include amount.
       }else{
         if(!raw||!Number.isSafeInteger(origin.amountCents)||origin.amountCents<=0)
           throw Error('K63 unverified outstanding source');
         if(key==='missing'&&due)throw Error('K63 undated source contains due date');
         if(key!=='missing'){
           if(!isDate(due))throw Error('K63 dated source is invalid');
           if(key==='confirmedPast'&&(!confirmed||due>=source.today))
             throw Error('K63 contract due bucket inaccurate');
           if(key==='estimatedPast'&&(confirmed||due>=source.today))
             throw Error('K63 estimated due bucket inaccurate');
           if(key==='soon'&&(due<source.today||due>end))
             throw Error('K63 seven-day window inaccurate');
           r.daysPast=due<source.today?days(due,source.today):0;
         }
         r.amountCents=origin.amountCents;
         sum=add(sum,r.amountCents);
       }
       ret.groups[key].push(r);
     }
     if(key!=='review'){
       if(source.totals[key]!==sum)throw Error('K63 K62 monetary totals disagree');
       ret.totals[key]=sum;
       ret.totalKnown=add(ret.totalKnown,sum);
     }else ret.totals[key]=null;
     ret.counts[key]=ret.groups[key].length;
     // One original at a time: never merge namesake customer/project identifiers.
     ret.groups[key].sort((a,b)=>{
       if(key==='confirmedPast'||key==='estimatedPast')
         return (b.daysPast-a.daysPast)||(b.amountCents-a.amountCents)||
           a.sourceNo.localeCompare(b.sourceNo,'zh-Hant');
       if(key==='soon')return a.dueDate.localeCompare(b.dueDate)||
          b.amountCents-a.amountCents;
       if(key==='missing')return b.amountCents-a.amountCents;
       return a.sourceNo.localeCompare(b.sourceNo,'zh-Hant');
     });
   }
   return ret;
 }
 function markup(s){
   if(!s)return '<section class="k63-panel commission-panel" aria-label="K63 工程款追蹤優先順序">'+
     '<header><h2>工程款追蹤優先順序</h2>'+
     '<p role="note">唯讀來源尚未通過驗證，已停止推算追蹤金額；請核對原始應收。</p></header>'+
     '<button type="button" data-k63-ar>前往應收帳款</button></section>';
   const buttons=categories.map(c=>{
     const n=s.counts[c.key],amount=s.totals[c.key];
     return '<button type="button" class="k63-tile" data-k63-category="'+safe(c.key)+
       '" aria-pressed="false"><small>'+safe(c.badge)+'</small>'+
       '<span>'+safe(c.title)+'</span><strong>'+(amount===null?
         safe(n+' 張待核對'):safe(money(amount)))+'</strong>'+
       '<small>'+n+' 張原單</small></button>';
   }).join('');
   const panels=categories.map(c=>{
     const rows=s.groups[c.key].map((r,i)=>{
       const identifier=JSON.stringify([c.key,r.id||r.sourceNo,i]);
       return '<details class="k63-row" data-k63-original="'+safe(identifier)+'">'+
         '<summary><span><strong>'+safe(r.customerName)+'｜'+safe(r.projectName)+'</strong>'+
         '<small>請款單 '+safe(r.sourceNo)+'</small></span>'+
         '<span>'+(r.amountCents===null?'來源待核對':safe(money(r.amountCents)))+
         (r.daysPast?'｜已過 '+r.daysPast+' 天':'')+'</span></summary>'+
         '<div class="k63-evidence">'+
         (r.billingDate?'<p>原請款日：'+safe(r.billingDate)+'</p>':'')+
         (r.dueDate?'<p>'+(r.confirmed?'原單日期：':'週期預估日期：')+safe(r.dueDate)+'</p>':'')+
         (r.cycleCutoffDate?'<p>建議請款批次：'+safe(r.cycleCutoffDate)+'</p>':'')+
         (r.cycleProvisional?'<p>案場沿用建商週期尚待確認</p>':'')+
         (r.reason||r.cycleNote||r.reasons.length?
           '<p role="note">'+safe(r.reason||r.cycleNote||r.reasons.join('；'))+'</p>':'')+
         '<p>催款聯繫狀態：無可驗證的專用紀錄，不能確認是否曾聯絡。</p>'+
         '<p>建議確認：建商對口、實際請款批次、約定放款日、付款方式及銀行實際入帳。</p>'+
         '</div></details>';
     }).join('');
     return '<section class="k63-view" data-k63-view="'+safe(c.key)+'" hidden>'+
       '<h3>'+safe(c.title)+'｜'+s.counts[c.key]+' 張</h3>'+
       '<p class="k63-note">'+safe(c.note)+'</p>'+
       (rows||'<p class="k63-empty">此分類目前沒有待核對的原單。</p>')+
       '</section>';
   }).join('');
   return '<section class="k63-panel commission-panel" aria-label="K63 工程款追蹤優先順序">'+
     '<header><h2>工程款追蹤優先順序</h2>'+
     '<p>按照原單及核對性質分流，未確認建商違約或實際收款。催款紀錄尚無獨立資料來源，不顯示虛構聯繫。</p></header>'+
     '<div class="k63-grid">'+buttons+'</div>'+
     '<div class="k63-detail" data-k63-detail hidden>'+panels+'</div>'+
     '<footer><span>唯讀追蹤｜不更改請款、應收、銀行、薪資、抽成、PDF 或建商主檔。</span>'+
     '<button type="button" data-k63-ar>前往應收帳款</button></footer></section>';
 }
 function mount(host,k62Summary){
   if(!host||!host.ownerDocument||!host.querySelector)return;
   const old=host.querySelector(':scope > .k63-panel');
   const prior=id(old?.dataset.k63Selection);
   const open=new Set(old?[...old.querySelectorAll('details.k63-row[open]')]
     .map(x=>x.getAttribute('data-k63-original')):[]);
   let result=null;
   try{result=summarize(k62Summary);}catch(_){result=null;}
   const holder=host.ownerDocument.createElement('div');
   holder.innerHTML=markup(result);
   const panel=holder.firstElementChild;
   if(!panel)return;
   old?.remove();
   const review=host.querySelector(':scope > .k62-panel');
   if(review)review.insertAdjacentElement('afterend',panel);
   else host.insertBefore(panel,host.firstChild);
   const select=(category,toggle=false)=>{
     let next=result&&keys.includes(category)?category:'';
     if(toggle&&next===panel.dataset.k63Selection)next='';
     panel.dataset.k63Selection=next;
     const box=panel.querySelector('[data-k63-detail]');
     if(box)box.hidden=!next;
     panel.querySelectorAll('[data-k63-view]').forEach(x=>
       x.hidden=x.dataset.k63View!==next);
     panel.querySelectorAll('[data-k63-category]').forEach(x=>
       x.setAttribute('aria-pressed',String(x.dataset.k63Category===next)));
   };
   select(prior);
   panel.querySelectorAll('[data-k63-category]').forEach(button=>
     button.addEventListener('click',()=>select(button.dataset.k63Category,true)));
   panel.querySelectorAll('details.k63-row').forEach(x=>{
     if(open.has(x.getAttribute('data-k63-original')))x.open=true;
   });
   panel.querySelector('[data-k63-ar]')?.addEventListener('click',()=>{
     root?.KushePhase1?.navigate?.('receivables');
   });
 }
 return Object.freeze({summarize,markup,mount});
});